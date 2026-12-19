/**
 * Request body that can be sent to more than one upstream attempt.
 *
 * Chunks are forwarded to the current attempt as they arrive (no up-front buffering,
 * with backpressure) and are also retained up to `bufferLimit` bytes. As long as the
 * whole body fits in that buffer it can be replayed in full on a retry; once it
 * overflows, the body is only streamed and `replayable` becomes false, so the proxy
 * never retries with a truncated body.
 */
export class ReplayableBody {
  /**
   * @param {import('node:http').IncomingMessage} req
   * @param {Object} options
   * @param {number} options.bufferLimit
   * @param {number} [options.maxBytes=Infinity] hard cap; exceeding it calls onTooLarge
   * @param {() => void} [options.onTooLarge]
   */
  constructor(req, { bufferLimit, maxBytes = Infinity, onTooLarge = () => {} }) {
    this.req = req;
    this.bufferLimit = bufferLimit;
    this.maxBytes = maxBytes;
    this.chunks = [];
    this.bytes = 0;
    this.overflowed = false;
    this.ended = false;
    this.target = null;
    this.tooLarge = false;

    req.on("data", (chunk) => {
      this.bytes += chunk.length;
      if (this.bytes > this.maxBytes) {
        if (!this.tooLarge) {
          this.tooLarge = true;
          this.chunks = [];
          onTooLarge();
        }
        return;
      }
      if (!this.overflowed) {
        if (this.bytes <= this.bufferLimit) {
          this.chunks.push(chunk);
        } else {
          this.overflowed = true;
          this.chunks = []; // release memory; replay is no longer possible
        }
      }
      if (this.target && !this.target.destroyed) {
        if (!this.target.write(chunk)) {
          req.pause();
          this.target.once("drain", () => req.resume());
        }
      }
    });

    req.on("end", () => {
      this.ended = true;
      if (this.target && !this.target.destroyed) this.target.end();
    });
  }

  /** True if the full body is (or will be, if still arriving) available for another attempt. */
  get replayable() {
    return !this.overflowed && !this.tooLarge;
  }

  /** Whether any body bytes have already been forwarded to an upstream request. */
  get started() {
    return this.bytes > 0;
  }

  /**
   * Sends the body to a new upstream request: replays the buffered chunks, then keeps
   * forwarding live chunks until the client finishes. Detaches any previous attempt.
   * @param {import('node:http').ClientRequest} proxyReq
   */
  pipeTo(proxyReq) {
    if (this.target && this.target !== proxyReq) this.target.removeAllListeners("drain");
    this.target = proxyReq;
    for (const chunk of this.chunks) proxyReq.write(chunk);
    if (this.ended) {
      proxyReq.end();
    } else if (this.req.isPaused()) {
      this.req.resume();
    }
  }

  /** Stops forwarding to the current attempt (it failed or was abandoned). */
  detach(proxyReq) {
    if (this.target === proxyReq) this.target = null;
  }
}
