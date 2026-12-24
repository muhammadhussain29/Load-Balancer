/** Form validation shared by dashboard pages (kept pure so it can be unit-tested). */

export interface SimulationDraft {
  delay: number;
  failureRate: number;
  failureStatus: number;
}

/** @returns an error message for invalid simulation inputs, or null. */
export function simulationDraftError({ delay, failureRate, failureStatus }: SimulationDraft): string | null {
  if (!Number.isInteger(delay) || delay < 0 || delay > 30000) return "Latency must be a whole number between 0 and 30000 ms";
  if (!Number.isFinite(failureRate) || failureRate < 0 || failureRate > 100) return "Failure rate must be between 0 and 100 %";
  if (!Number.isInteger(failureStatus) || failureStatus < 400 || failureStatus > 599) {
    return "Failure status must be an HTTP status from 400 to 599";
  }
  return null;
}

export const USERNAME_PATTERN = /^[a-z0-9_.-]{3,40}$/;

/** Mirrors the load balancer's account rules; @returns an error message or null. */
export function newUserError(username: string, password: string, confirm: string): string | null {
  if (!USERNAME_PATTERN.test(username)) return "Username: 3-40 characters of a-z, 0-9, '.', '_' or '-'";
  return passwordError(password, confirm);
}

export function passwordError(password: string, confirm: string): string | null {
  if (password.length < 10) return "Password must be at least 10 characters";
  if (password.length > 200) return "Password must be at most 200 characters";
  if (password !== confirm) return "Passwords do not match";
  return null;
}
