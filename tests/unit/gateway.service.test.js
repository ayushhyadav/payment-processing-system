/**
 * Gateway Service Unit Tests
 * Tests the external payment gateway simulator
 */
const gatewayService = require('../../src/services/gateway.service');

// Mock config to control gateway behavior
jest.mock('../../src/config', () => ({
  gateway: {
    successRate: 1.0, // Default: always succeed
    failureRate: 0,
    timeoutRate: 0,
    delayRate: 0,
    minLatencyMs: 10,
    maxLatencyMs: 50,
    timeoutMs: 5000,
  },
  circuitBreaker: {
    failureThreshold: 5,
    timeoutMs: 30000,
    halfOpenRequests: 3,
  },
}));

describe('Gateway Service', () => {
  const mockPaymentData = {
    paymentId: '550e8400-e29b-41d4-a716-446655440000',
    amount: 1000,
    currency: 'INR',
    merchantId: 'merchant-123',
  };

  describe('processPayment', () => {
    it('should return success response with gateway reference', async () => {
      const result = await gatewayService.processPayment(mockPaymentData);

      expect(result).toHaveProperty('success', true);
      expect(result).toHaveProperty('gatewayRef');
      expect(result).toHaveProperty('gatewayRequestId');
      expect(result).toHaveProperty('status', 'APPROVED');
      expect(result).toHaveProperty('processedAt');
      expect(result.gatewayRef).toMatch(/^GW-/);
    });

    it('should include processing metadata', async () => {
      const result = await gatewayService.processPayment(mockPaymentData);

      expect(result).toHaveProperty('metadata');
      expect(result.metadata).toHaveProperty('processingTimeMs');
      expect(typeof result.metadata.processingTimeMs).toBe('number');
    });
  });

  describe('simulateWebhookCallback', () => {
    it('should generate a success webhook payload', async () => {
      const payload = await gatewayService.simulateWebhookCallback(
        mockPaymentData,
        'SUCCESS'
      );

      expect(payload).toHaveProperty('eventId');
      expect(payload).toHaveProperty('eventType', 'payment.success');
      expect(payload).toHaveProperty('paymentId', mockPaymentData.paymentId);
      expect(payload).toHaveProperty('signature');
      expect(payload).toHaveProperty('timestamp');
    });

    it('should generate a failure webhook payload', async () => {
      const payload = await gatewayService.simulateWebhookCallback(
        mockPaymentData,
        'FAILED'
      );

      expect(payload.eventType).toBe('payment.failed');
    });

    it('should apply delay when specified', async () => {
      const start = Date.now();
      await gatewayService.simulateWebhookCallback(
        mockPaymentData,
        'SUCCESS',
        100
      );
      const duration = Date.now() - start;
      expect(duration).toBeGreaterThanOrEqual(90); // Allow small timing variance
    });
  });

  describe('Webhook Signature', () => {
    it('should generate valid signature', () => {
      const signature = gatewayService.generateWebhookSignature('test-payment-id');
      expect(typeof signature).toBe('string');
      expect(signature.length).toBe(64); // SHA-256 hex string
    });

    it('should verify valid signature', () => {
      const paymentId = 'test-payment-id';
      const signature = gatewayService.generateWebhookSignature(paymentId);
      const isValid = gatewayService.verifyWebhookSignature(paymentId, signature);
      expect(isValid).toBe(true);
    });

    it('should reject invalid signature', () => {
      const isValid = gatewayService.verifyWebhookSignature(
        'test-payment-id',
        'invalid-signature-that-is-64-chars-long-xxxxxxxxxxxxxxxxxxxxxxxx'
      );
      expect(isValid).toBe(false);
    });

    it('should produce different signatures for different payment IDs', () => {
      const sig1 = gatewayService.generateWebhookSignature('payment-1');
      const sig2 = gatewayService.generateWebhookSignature('payment-2');
      expect(sig1).not.toBe(sig2);
    });
  });
});
