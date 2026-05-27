/**
 * Circuit Breaker Implementation
 * Prevents cascading failures by stopping requests to a failing external service
 *
 * States:
 *   CLOSED  → Normal operation, failures are counted
 *   OPEN    → Service is failing, requests are immediately rejected
 *   HALF_OPEN → Testing if service has recovered, limited requests allowed
 */
const logger = require('../utils/logger');
const config = require('../config');
const { GatewayUnavailableError } = require('../utils/errors');

const CircuitState = Object.freeze({
  CLOSED: 'CLOSED',
  OPEN: 'OPEN',
  HALF_OPEN: 'HALF_OPEN',
});

class CircuitBreaker {
  /**
   * @param {Object} options
   * @param {number} options.failureThreshold - Number of failures before opening circuit
   * @param {number} options.timeoutMs - How long to wait before trying half-open
   * @param {number} options.halfOpenRequests - Number of test requests in half-open state
   * @param {string} options.name - Name identifier for this circuit breaker
   */
  constructor(options = {}) {
    this.name = options.name || 'default';
    this.failureThreshold = options.failureThreshold || config.circuitBreaker.failureThreshold;
    this.timeoutMs = options.timeoutMs || config.circuitBreaker.timeoutMs;
    this.maxHalfOpenRequests = options.halfOpenRequests || config.circuitBreaker.halfOpenRequests;

    // State
    this.state = CircuitState.CLOSED;
    this.failureCount = 0;
    this.successCount = 0;
    this.halfOpenRequests = 0;
    this.lastFailureTime = null;
    this.nextAttemptTime = null;

    // Metrics
    this.totalRequests = 0;
    this.totalFailures = 0;
    this.totalSuccesses = 0;
    this.totalRejections = 0;
    this.stateChanges = [];

    logger.info(`Circuit breaker [${this.name}] initialized`, {
      failureThreshold: this.failureThreshold,
      timeoutMs: this.timeoutMs,
      maxHalfOpenRequests: this.maxHalfOpenRequests,
    });
  }

  /**
   * Execute a function through the circuit breaker
   * @param {Function} fn - Async function to execute
   * @returns {Promise<*>} Result of the function
   * @throws {GatewayUnavailableError} If circuit is open
   */
  async execute(fn) {
    this.totalRequests++;

    // Check if circuit should transition from OPEN to HALF_OPEN
    if (this.state === CircuitState.OPEN) {
      if (Date.now() >= this.nextAttemptTime) {
        this._transitionTo(CircuitState.HALF_OPEN);
      } else {
        this.totalRejections++;
        logger.warn(`Circuit breaker [${this.name}] OPEN - rejecting request`, {
          nextAttemptTime: new Date(this.nextAttemptTime).toISOString(),
          failureCount: this.failureCount,
        });
        throw new GatewayUnavailableError();
      }
    }

    // In HALF_OPEN state, limit the number of test requests
    if (this.state === CircuitState.HALF_OPEN) {
      if (this.halfOpenRequests >= this.maxHalfOpenRequests) {
        this.totalRejections++;
        logger.warn(`Circuit breaker [${this.name}] HALF_OPEN - max test requests reached`);
        throw new GatewayUnavailableError();
      }
      this.halfOpenRequests++;
    }

    try {
      const result = await fn();
      this._onSuccess();
      return result;
    } catch (error) {
      this._onFailure(error);
      throw error;
    }
  }

  /**
   * Records a successful execution
   * @private
   */
  _onSuccess() {
    this.totalSuccesses++;
    this.successCount++;

    if (this.state === CircuitState.HALF_OPEN) {
      // In half-open, require consecutive successes to close
      if (this.successCount >= this.maxHalfOpenRequests) {
        this._transitionTo(CircuitState.CLOSED);
      }
    } else if (this.state === CircuitState.CLOSED) {
      // Reset failure count on success in closed state
      this.failureCount = 0;
    }

    logger.debug(`Circuit breaker [${this.name}] success recorded`, {
      state: this.state,
      successCount: this.successCount,
    });
  }

  /**
   * Records a failed execution
   * @private
   * @param {Error} error
   */
  _onFailure(error) {
    this.totalFailures++;
    this.failureCount++;
    this.lastFailureTime = Date.now();
    this.successCount = 0;

    logger.warn(`Circuit breaker [${this.name}] failure recorded`, {
      state: this.state,
      failureCount: this.failureCount,
      threshold: this.failureThreshold,
      error: error.message,
    });

    if (this.state === CircuitState.HALF_OPEN) {
      // Any failure in half-open immediately opens the circuit
      this._transitionTo(CircuitState.OPEN);
    } else if (this.state === CircuitState.CLOSED && this.failureCount >= this.failureThreshold) {
      // Threshold exceeded in closed state
      this._transitionTo(CircuitState.OPEN);
    }
  }

  /**
   * Transitions the circuit to a new state
   * @private
   * @param {string} newState
   */
  _transitionTo(newState) {
    const previousState = this.state;
    this.state = newState;

    const change = {
      from: previousState,
      to: newState,
      timestamp: new Date().toISOString(),
    };
    this.stateChanges.push(change);

    logger.info(`Circuit breaker [${this.name}] state transition: ${previousState} → ${newState}`, {
      failureCount: this.failureCount,
      totalRequests: this.totalRequests,
    });

    // Reset counters based on new state
    switch (newState) {
      case CircuitState.CLOSED:
        this.failureCount = 0;
        this.successCount = 0;
        this.halfOpenRequests = 0;
        break;
      case CircuitState.OPEN:
        this.nextAttemptTime = Date.now() + this.timeoutMs;
        this.halfOpenRequests = 0;
        this.successCount = 0;
        break;
      case CircuitState.HALF_OPEN:
        this.halfOpenRequests = 0;
        this.successCount = 0;
        break;
    }
  }

  /**
   * Returns current circuit breaker metrics
   * @returns {Object}
   */
  getMetrics() {
    return {
      name: this.name,
      state: this.state,
      failureCount: this.failureCount,
      failureThreshold: this.failureThreshold,
      totalRequests: this.totalRequests,
      totalSuccesses: this.totalSuccesses,
      totalFailures: this.totalFailures,
      totalRejections: this.totalRejections,
      lastFailureTime: this.lastFailureTime
        ? new Date(this.lastFailureTime).toISOString()
        : null,
      nextAttemptTime: this.nextAttemptTime
        ? new Date(this.nextAttemptTime).toISOString()
        : null,
      recentStateChanges: this.stateChanges.slice(-10),
    };
  }

  /**
   * Manually reset the circuit breaker (for admin/debugging)
   */
  reset() {
    logger.info(`Circuit breaker [${this.name}] manually reset`);
    this._transitionTo(CircuitState.CLOSED);
    this.totalRequests = 0;
    this.totalSuccesses = 0;
    this.totalFailures = 0;
    this.totalRejections = 0;
    this.stateChanges = [];
  }
}

module.exports = { CircuitBreaker, CircuitState };
