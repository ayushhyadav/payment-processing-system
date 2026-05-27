/**
 * Validator Unit Tests
 * Tests Joi validation schemas
 */
const Joi = require('joi');
const paymentValidator = require('../../src/validators/payment.validator');

describe('Payment Validators', () => {
  describe('createPayment', () => {
    const schema = paymentValidator.createPayment.body;

    it('should validate a valid payment request', () => {
      const { error, value } = schema.validate({
        amount: 1000.50,
        merchantId: 'merchant-123',
        currency: 'INR',
        description: 'Test payment',
        customerEmail: 'test@example.com',
      });

      expect(error).toBeUndefined();
      expect(value.amount).toBe(1000.50);
      expect(value.merchantId).toBe('merchant-123');
      expect(value.currency).toBe('INR');
    });

    it('should accept minimal required fields', () => {
      const { error } = schema.validate({
        amount: 100,
        merchantId: 'merchant-1',
      });
      expect(error).toBeUndefined();
    });

    it('should default currency to INR', () => {
      const { value } = schema.validate({
        amount: 100,
        merchantId: 'merchant-1',
      });
      expect(value.currency).toBe('INR');
    });

    it('should reject negative amount', () => {
      const { error } = schema.validate({
        amount: -100,
        merchantId: 'merchant-1',
      });
      expect(error).toBeDefined();
      expect(error.details[0].message).toContain('positive');
    });

    it('should reject zero amount', () => {
      const { error } = schema.validate({
        amount: 0,
        merchantId: 'merchant-1',
      });
      expect(error).toBeDefined();
    });

    it('should reject amount exceeding maximum', () => {
      const { error } = schema.validate({
        amount: 20000000,
        merchantId: 'merchant-1',
      });
      expect(error).toBeDefined();
      expect(error.details[0].message).toContain('10,000,000');
    });

    it('should reject missing merchantId', () => {
      const { error } = schema.validate({
        amount: 100,
      });
      expect(error).toBeDefined();
      expect(error.details[0].message).toContain('required');
    });

    it('should reject empty merchantId', () => {
      const { error } = schema.validate({
        amount: 100,
        merchantId: '',
      });
      expect(error).toBeDefined();
    });

    it('should reject invalid currency', () => {
      const { error } = schema.validate({
        amount: 100,
        merchantId: 'merchant-1',
        currency: 'BTC',
      });
      expect(error).toBeDefined();
    });

    it('should reject invalid email', () => {
      const { error } = schema.validate({
        amount: 100,
        merchantId: 'merchant-1',
        customerEmail: 'not-an-email',
      });
      expect(error).toBeDefined();
      expect(error.details[0].message).toContain('email');
    });

    it('should strip unknown fields', () => {
      const { value } = schema.validate(
        {
          amount: 100,
          merchantId: 'merchant-1',
          unknownField: 'should be stripped',
        },
        { stripUnknown: true }
      );
      expect(value.unknownField).toBeUndefined();
    });
  });

  describe('getPayment', () => {
    const schema = paymentValidator.getPayment.params;

    it('should accept valid UUID', () => {
      const { error } = schema.validate({
        id: '550e8400-e29b-41d4-a716-446655440000',
      });
      expect(error).toBeUndefined();
    });

    it('should reject invalid UUID', () => {
      const { error } = schema.validate({
        id: 'not-a-uuid',
      });
      expect(error).toBeDefined();
    });
  });

  describe('listPayments', () => {
    const schema = paymentValidator.listPayments.query;

    it('should accept valid filter parameters', () => {
      const { error, value } = schema.validate({
        status: 'PENDING',
        merchantId: 'merchant-1',
        page: 2,
        limit: 50,
        sortBy: 'amount',
        sortOrder: 'asc',
      });
      expect(error).toBeUndefined();
      expect(value.page).toBe(2);
      expect(value.limit).toBe(50);
    });

    it('should use defaults for missing fields', () => {
      const { value } = schema.validate({});
      expect(value.page).toBe(1);
      expect(value.limit).toBe(20);
      expect(value.sortBy).toBe('createdAt');
      expect(value.sortOrder).toBe('desc');
    });

    it('should reject invalid status', () => {
      const { error } = schema.validate({
        status: 'INVALID_STATUS',
      });
      expect(error).toBeDefined();
    });

    it('should reject limit above 100', () => {
      const { error } = schema.validate({
        limit: 200,
      });
      expect(error).toBeDefined();
    });

    it('should reject page below 1', () => {
      const { error } = schema.validate({
        page: 0,
      });
      expect(error).toBeDefined();
    });
  });

  describe('webhookPayload', () => {
    const schema = paymentValidator.webhookPayload.body;

    it('should accept valid webhook payload', () => {
      const { error } = schema.validate({
        eventId: 'evt-123',
        eventType: 'payment.success',
        paymentId: '550e8400-e29b-41d4-a716-446655440000',
        gatewayRef: 'GW-ABC123',
        signature: 'sig123',
      });
      expect(error).toBeUndefined();
    });

    it('should reject missing required fields', () => {
      const { error } = schema.validate({
        eventType: 'payment.success',
      });
      expect(error).toBeDefined();
    });

    it('should reject invalid event type', () => {
      const { error } = schema.validate({
        eventId: 'evt-123',
        eventType: 'invalid.event',
        paymentId: '550e8400-e29b-41d4-a716-446655440000',
      });
      expect(error).toBeDefined();
    });
  });
});
