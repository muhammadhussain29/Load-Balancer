import { config } from "../config/servers.js";

/**
 * Retry budget (as in Finagle / Envoy): retries may not exceed `ratio` of the requests
 * seen in a sliding window, plus a small floor so a quiet system can still retry. When
 * a whole cluster struggles, per-request retry limits alone would multiply load by
 * (1 + maxRetries); the budget caps the multiplier at (1 + ratio).
 *
 * The window is approximated with two fixed buckets (current and previous, weighted by
 * the elapsed share of the current one), which is O(1) per request.
 */
export class RetryBudget {
  constructor({ ratio, minRetries, windowMs, now = () => Date.now() } = {}) {
    this.ratio = ratio;
    this.minRetries = minRetries;
    this.windowMs = windowMs;
    this.now = now;
    this.bucketStart = this.now();
    this.current = { requests: 0, retries: 0 };
    this.previous = { requests: 0, retries: 0 };
    this.denied = 0;
  }

  rotate() {
    const t = this.now();
    const elapsed = t - this.bucketStart;
    if (elapsed < this.windowMs) return elapsed / this.windowMs;
    this.previous = elapsed < 2 * this.windowMs ? this.current : { requests: 0, retries: 0 };
    this.current = { requests: 0, retries: 0 };
    this.bucketStart = t - (elapsed % this.windowMs);
    return (t - this.bucketStart) / this.windowMs;
  }

  windowed() {
    const share = this.rotate();
    const w = 1 - share;
    return {
      requests: this.current.requests + this.previous.requests * w,
      retries: this.current.retries + this.previous.retries * w
    };
  }

  recordRequest() {
    this.rotate();
    this.current.requests += 1;
  }

  /** @returns {boolean} true (and the retry is counted) when the budget allows one more */
  tryAcquire() {
    const { requests, retries } = this.windowed();
    if (retries + 1 > Math.max(this.minRetries, requests * this.ratio)) {
      this.denied += 1;
      return false;
    }
    this.current.retries += 1;
    return true;
  }

  status() {
    const { requests, retries } = this.windowed();
    return {
      ratio: this.ratio,
      min_retries: this.minRetries,
      window_ms: this.windowMs,
      window_requests: Math.round(requests),
      window_retries: Math.round(retries),
      denied_total: this.denied
    };
  }
}

export const retryBudget = new RetryBudget({
  ratio: config.retry.budgetRatio,
  minRetries: config.retry.budgetMinRetries,
  windowMs: config.retry.budgetWindowMs
});

/** Jittered linear backoff before retry number `attempt` (1-based): base·attempt·[0.5, 1.5). */
export function retryDelayMs(attempt, baseMs = config.retry.backoffBaseMs, random = Math.random) {
  if (!baseMs) return 0;
  return Math.floor(baseMs * attempt * (0.5 + random()));
}
