import { config } from "../config/servers.js";

export const CircuitState = Object.freeze({
  CLOSED: "CLOSED",
  OPEN: "OPEN",
  HALF_OPEN: "HALF_OPEN"
});

/**
 * CircuitBreaker implements the 3-state Circuit Breaker pattern
 * (CLOSED, OPEN, HALF_OPEN) for individual backend server instances.
 * Protects downstream systems from cascading failures.
 */
export class CircuitBreaker {
  /**
   * @param {Object} [options={}]
   * @param {number} [options.failureThreshold] Consecutive failures to trip circuit (default 5)
   * @param {number} [options.openDurationMs] Cool-off duration in ms before half-open probe (default 10000)
   * @param {number} [options.halfOpenProbeLimit] Max concurrent probe requests in half-open state (default 1)
   * @param {number} [options.recoverySuccessThreshold] Consecutive successes in half-open to close (default 2)
   */
  constructor(options = {}) {
    const cbConfig = config.circuitBreaker || {};
    this.failureThreshold = options.failureThreshold || cbConfig.failureThreshold || 5;
    this.openDurationMs = options.openDurationMs || cbConfig.openDurationMs || 10000;
    this.halfOpenProbeLimit = options.halfOpenProbeLimit || cbConfig.halfOpenProbeLimit || 1;
    this.recoverySuccessThreshold =
      options.recoverySuccessThreshold || cbConfig.recoverySuccessThreshold || 2;

    this.state = CircuitState.CLOSED;
    this.consecutiveFailures = 0;
    this.consecutiveSuccesses = 0;
    this.activeHalfOpenProbes = 0;
    this.lastStateChange = new Date().toISOString();
    this.lastFailureTime = null;
    this.lastSuccessTime = null;
    this.totalTrips = 0;
    /** Optional (from, to) => void callback, used to publish cluster events */
    this.onStateChange = typeof options.onStateChange === "function" ? options.onStateChange : null;
  }

  /**
   * Read-only availability check with NO side effects.
   * Used for eligibility filtering (dashboards, routing-group filtering, retry checks)
   * so that merely *looking* at a server never consumes a HALF_OPEN probe slot.
   * @returns {boolean}
   */
  isAvailable() {
    if (this.state === CircuitState.CLOSED) return true;
    if (this.state === CircuitState.OPEN) {
      const elapsed = Date.now() - new Date(this.lastStateChange).getTime();
      return elapsed >= this.openDurationMs;
    }
    if (this.state === CircuitState.HALF_OPEN) {
      return this.activeHalfOpenProbes < this.halfOpenProbeLimit;
    }
    return false;
  }

  /**
   * Releases a HALF_OPEN probe slot that was acquired via allowRequest() but whose
   * request never produced an outcome (e.g. client aborted before upstream responded).
   */
  releaseProbe() {
    if (this.state === CircuitState.HALF_OPEN) {
      this.activeHalfOpenProbes = Math.max(0, this.activeHalfOpenProbes - 1);
    }
  }

  /**
   * Acquires permission to dispatch a request to the backend (HAS side effects).
   * Call exactly once per real upstream dispatch, then report recordSuccess()/recordFailure().
   * Handles automatic transition from OPEN to HALF_OPEN when openDurationMs expires.
   * @returns {boolean}
   */
  allowRequest() {
    const now = Date.now();

    if (this.state === CircuitState.CLOSED) {
      return true;
    }

    if (this.state === CircuitState.OPEN) {
      const elapsedSinceTrip = now - new Date(this.lastStateChange).getTime();
      if (elapsedSinceTrip >= this.openDurationMs) {
        // Cool-off period has passed -> Enter HALF_OPEN for probing
        this._transitionTo(CircuitState.HALF_OPEN);
        this.activeHalfOpenProbes = 1;
        return true;
      }
      return false; // Circuit is open, fast-fail
    }

    if (this.state === CircuitState.HALF_OPEN) {
      if (this.activeHalfOpenProbes < this.halfOpenProbeLimit) {
        this.activeHalfOpenProbes++;
        return true;
      }
      return false; // Probe quota reached for this window
    }

    return false;
  }

  /**
   * Records a successful proxy transaction to this backend.
   */
  recordSuccess() {
    this.lastSuccessTime = new Date().toISOString();

    if (this.state === CircuitState.HALF_OPEN) {
      this.consecutiveSuccesses++;
      this.activeHalfOpenProbes = Math.max(0, this.activeHalfOpenProbes - 1);

      if (this.consecutiveSuccesses >= this.recoverySuccessThreshold) {
        // Sufficient successful probes -> Heal and transition to CLOSED
        this._transitionTo(CircuitState.CLOSED);
      }
    } else if (this.state === CircuitState.CLOSED) {
      this.consecutiveFailures = 0;
    }
  }

  /**
   * Records a failed proxy transaction to this backend (e.g. ECONNREFUSED, timeout, 502/503).
   */
  recordFailure() {
    this.lastFailureTime = new Date().toISOString();

    if (this.state === CircuitState.HALF_OPEN) {
      this.activeHalfOpenProbes = Math.max(0, this.activeHalfOpenProbes - 1);
      // Any failure during probing immediately re-trips back to OPEN
      this._transitionTo(CircuitState.OPEN);
    } else if (this.state === CircuitState.CLOSED) {
      this.consecutiveFailures++;
      if (this.consecutiveFailures >= this.failureThreshold) {
        this._transitionTo(CircuitState.OPEN);
      }
    }
  }

  /**
   * Internal transition handler.
   * @private
   */
  _transitionTo(newState) {
    const previousState = this.state;
    this.state = newState;
    this.lastStateChange = new Date().toISOString();

    if (newState === CircuitState.OPEN) {
      this.totalTrips++;
      this.consecutiveSuccesses = 0;
    } else if (newState === CircuitState.CLOSED) {
      this.consecutiveFailures = 0;
      this.consecutiveSuccesses = 0;
      this.activeHalfOpenProbes = 0;
    } else if (newState === CircuitState.HALF_OPEN) {
      this.consecutiveSuccesses = 0;
    }

    if (previousState !== newState) {
      console.log(
        `[CircuitBreaker] Circuit state transitioned: ${previousState} -> ${newState}`
      );
      if (this.onStateChange) {
        try {
          this.onStateChange(previousState, newState);
        } catch {
          /* observers must never break the breaker */
        }
      }
    }
  }

  /**
   * Manually trips the circuit to OPEN (for admin controls or testing).
   */
  trip() {
    this._transitionTo(CircuitState.OPEN);
  }

  /**
   * Manually resets the circuit to CLOSED.
   */
  reset() {
    this._transitionTo(CircuitState.CLOSED);
  }

  /**
   * Current circuit state.
   * @returns {"CLOSED"|"OPEN"|"HALF_OPEN"}
   */
  getState() {
    // If state is OPEN, check if it should now report as HALF_OPEN due to elapsed time
    if (this.state === CircuitState.OPEN) {
      const elapsed = Date.now() - new Date(this.lastStateChange).getTime();
      if (elapsed >= this.openDurationMs) {
        return CircuitState.HALF_OPEN;
      }
    }
    return this.state;
  }

  /**
   * Detailed telemetry snapshot for monitoring and APIs.
   * @returns {Object}
   */
  getStatus() {
    const currentState = this.getState();
    return {
      state: currentState,
      consecutiveFailures: this.consecutiveFailures,
      consecutiveSuccesses: this.consecutiveSuccesses,
      failureThreshold: this.failureThreshold,
      openDurationMs: this.openDurationMs,
      recoverySuccessThreshold: this.recoverySuccessThreshold,
      lastStateChange: this.lastStateChange,
      lastFailureTime: this.lastFailureTime,
      lastSuccessTime: this.lastSuccessTime,
      totalTrips: this.totalTrips
    };
  }
}
