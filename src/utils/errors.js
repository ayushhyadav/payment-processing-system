/**
 * Custom Error Classes
 * Provides a structured error hierarchy for the payment system
 */

/**
 * Base application error
 */
class AppError extends Error {
  /**
   * @param {string} message - Error message
   * @param {number} statusCode - HTTP status code
   * @param {string} code - Application error code
   * @param {boolean} isOperational - Whether this is an expected/operational error
   */
  constructor(message, statusCode = 500, code = 'INTERNAL_ERROR', isOperational = true) {
    super(message);
    this.name = this.constructor.name;
    this.statusCode = statusCode;
    this.code = code;
    this.isOperational = isOperational;
    Error.captureStackTrace(this, this.constructor);
  }
}

/**
 * Payment-specific errors
 */
class PaymentError extends AppError {
  constructor(message, statusCode = 400, code = 'PAYMENT_ERROR') {
    super(message, statusCode, code);
  }
}

class PaymentNotFoundError extends PaymentError {
  constructor(paymentId) {
    super(`Payment not found: ${paymentId}`, 404, 'PAYMENT_NOT_FOUND');
    this.paymentId = paymentId;
  }
}

class PaymentAlreadyProcessedError extends PaymentError {
  constructor(paymentId, currentStatus) {
    super(
      `Payment ${paymentId} is already in terminal state: ${currentStatus}`,
      409,
      'PAYMENT_ALREADY_PROCESSED'
    );
    this.paymentId = paymentId;
    this.currentStatus = currentStatus;
  }
}

class DuplicatePaymentError extends PaymentError {
  constructor(idempotencyKey) {
    super(
      `Duplicate payment request with idempotency key: ${idempotencyKey}`,
      409,
      'DUPLICATE_PAYMENT'
    );
    this.idempotencyKey = idempotencyKey;
  }
}

class InvalidStateTransitionError extends PaymentError {
  constructor(paymentId, fromStatus, toStatus) {
    super(
      `Invalid state transition for payment ${paymentId}: ${fromStatus} → ${toStatus}`,
      409,
      'INVALID_STATE_TRANSITION'
    );
    this.paymentId = paymentId;
    this.fromStatus = fromStatus;
    this.toStatus = toStatus;
  }
}

/**
 * Gateway-specific errors
 */
class GatewayError extends AppError {
  constructor(message, code = 'GATEWAY_ERROR') {
    super(message, 502, code);
  }
}

class GatewayTimeoutError extends GatewayError {
  constructor() {
    super('Payment gateway timed out', 'GATEWAY_TIMEOUT');
  }
}

class GatewayUnavailableError extends GatewayError {
  constructor() {
    super('Payment gateway is currently unavailable (circuit open)', 'GATEWAY_UNAVAILABLE');
  }
}

/**
 * Concurrency errors
 */
class ConcurrencyError extends AppError {
  constructor(paymentId) {
    super(
      `Payment ${paymentId} is currently being processed by another worker`,
      423,
      'CONCURRENCY_LOCK_FAILED'
    );
    this.paymentId = paymentId;
  }
}

/**
 * Validation errors
 */
class ValidationError extends AppError {
  constructor(message, details = []) {
    super(message, 400, 'VALIDATION_ERROR');
    this.details = details;
  }
}

/**
 * Rate limiting error
 */
class RateLimitError extends AppError {
  constructor() {
    super('Too many requests. Please try again later.', 429, 'RATE_LIMIT_EXCEEDED');
  }
}

/**
 * Idempotency errors
 */
class IdempotencyKeyMissingError extends AppError {
  constructor() {
    super(
      'Idempotency-Key header is required for this request',
      400,
      'IDEMPOTENCY_KEY_MISSING'
    );
  }
}

module.exports = {
  AppError,
  PaymentError,
  PaymentNotFoundError,
  PaymentAlreadyProcessedError,
  DuplicatePaymentError,
  InvalidStateTransitionError,
  GatewayError,
  GatewayTimeoutError,
  GatewayUnavailableError,
  ConcurrencyError,
  ValidationError,
  RateLimitError,
  IdempotencyKeyMissingError,
};
