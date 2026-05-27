/**
 * Error Classes Unit Tests
 * Tests custom error hierarchy
 */
const {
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
} = require('../../src/utils/errors');

describe('Custom Error Classes', () => {
  describe('AppError', () => {
    it('should create error with default values', () => {
      const error = new AppError('test error');
      expect(error.message).toBe('test error');
      expect(error.statusCode).toBe(500);
      expect(error.code).toBe('INTERNAL_ERROR');
      expect(error.isOperational).toBe(true);
      expect(error.name).toBe('AppError');
      expect(error.stack).toBeDefined();
    });

    it('should accept custom status code and error code', () => {
      const error = new AppError('not found', 404, 'NOT_FOUND');
      expect(error.statusCode).toBe(404);
      expect(error.code).toBe('NOT_FOUND');
    });

    it('should be instance of Error', () => {
      const error = new AppError('test');
      expect(error).toBeInstanceOf(Error);
      expect(error).toBeInstanceOf(AppError);
    });
  });

  describe('PaymentNotFoundError', () => {
    it('should have correct properties', () => {
      const error = new PaymentNotFoundError('pay-123');
      expect(error.statusCode).toBe(404);
      expect(error.code).toBe('PAYMENT_NOT_FOUND');
      expect(error.paymentId).toBe('pay-123');
      expect(error.message).toContain('pay-123');
    });

    it('should be instance of PaymentError and AppError', () => {
      const error = new PaymentNotFoundError('id');
      expect(error).toBeInstanceOf(PaymentError);
      expect(error).toBeInstanceOf(AppError);
    });
  });

  describe('PaymentAlreadyProcessedError', () => {
    it('should include current status', () => {
      const error = new PaymentAlreadyProcessedError('pay-123', 'SUCCESS');
      expect(error.statusCode).toBe(409);
      expect(error.currentStatus).toBe('SUCCESS');
      expect(error.message).toContain('SUCCESS');
    });
  });

  describe('InvalidStateTransitionError', () => {
    it('should include from and to states', () => {
      const error = new InvalidStateTransitionError('pay-123', 'SUCCESS', 'PENDING');
      expect(error.statusCode).toBe(409);
      expect(error.fromStatus).toBe('SUCCESS');
      expect(error.toStatus).toBe('PENDING');
      expect(error.message).toContain('SUCCESS');
      expect(error.message).toContain('PENDING');
    });
  });

  describe('GatewayTimeoutError', () => {
    it('should have 502 status code', () => {
      const error = new GatewayTimeoutError();
      expect(error.statusCode).toBe(502);
      expect(error.code).toBe('GATEWAY_TIMEOUT');
    });
  });

  describe('GatewayUnavailableError', () => {
    it('should indicate circuit is open', () => {
      const error = new GatewayUnavailableError();
      expect(error.statusCode).toBe(502);
      expect(error.code).toBe('GATEWAY_UNAVAILABLE');
      expect(error.message).toContain('circuit open');
    });
  });

  describe('ConcurrencyError', () => {
    it('should have 423 (Locked) status code', () => {
      const error = new ConcurrencyError('pay-123');
      expect(error.statusCode).toBe(423);
      expect(error.code).toBe('CONCURRENCY_LOCK_FAILED');
    });
  });

  describe('ValidationError', () => {
    it('should include validation details', () => {
      const details = [
        { field: 'amount', message: 'Amount is required' },
      ];
      const error = new ValidationError('Validation failed', details);
      expect(error.statusCode).toBe(400);
      expect(error.details).toEqual(details);
    });
  });

  describe('RateLimitError', () => {
    it('should have 429 status code', () => {
      const error = new RateLimitError();
      expect(error.statusCode).toBe(429);
      expect(error.code).toBe('RATE_LIMIT_EXCEEDED');
    });
  });

  describe('IdempotencyKeyMissingError', () => {
    it('should have 400 status code', () => {
      const error = new IdempotencyKeyMissingError();
      expect(error.statusCode).toBe(400);
      expect(error.code).toBe('IDEMPOTENCY_KEY_MISSING');
    });
  });
});
