/**
 * Constants and State Machine Unit Tests
 * Tests payment state transitions and constants
 */
const {
  PaymentStatus,
  TERMINAL_STATES,
  VALID_STATE_TRANSITIONS,
  WEBHOOK_EVENT_TO_STATUS,
  WebhookEventType,
  SUPPORTED_CURRENCIES,
} = require('../../src/utils/constants');

describe('Payment Constants', () => {
  describe('PaymentStatus', () => {
    it('should have all required statuses', () => {
      expect(PaymentStatus.PENDING).toBe('PENDING');
      expect(PaymentStatus.PROCESSING).toBe('PROCESSING');
      expect(PaymentStatus.SUCCESS).toBe('SUCCESS');
      expect(PaymentStatus.FAILED).toBe('FAILED');
      expect(PaymentStatus.REFUNDED).toBe('REFUNDED');
      expect(PaymentStatus.CANCELLED).toBe('CANCELLED');
    });

    it('should be frozen (immutable)', () => {
      expect(Object.isFrozen(PaymentStatus)).toBe(true);
    });
  });

  describe('Terminal States', () => {
    it('should include SUCCESS, REFUNDED, and CANCELLED', () => {
      expect(TERMINAL_STATES).toContain('SUCCESS');
      expect(TERMINAL_STATES).toContain('REFUNDED');
      expect(TERMINAL_STATES).toContain('CANCELLED');
    });

    it('should not include non-terminal states', () => {
      expect(TERMINAL_STATES).not.toContain('PENDING');
      expect(TERMINAL_STATES).not.toContain('PROCESSING');
      expect(TERMINAL_STATES).not.toContain('FAILED');
    });
  });

  describe('State Machine Transitions', () => {
    it('PENDING should transition to PROCESSING or CANCELLED', () => {
      const transitions = VALID_STATE_TRANSITIONS[PaymentStatus.PENDING];
      expect(transitions).toContain(PaymentStatus.PROCESSING);
      expect(transitions).toContain(PaymentStatus.CANCELLED);
      expect(transitions).not.toContain(PaymentStatus.SUCCESS);
    });

    it('PROCESSING should transition to SUCCESS, FAILED, or PENDING', () => {
      const transitions = VALID_STATE_TRANSITIONS[PaymentStatus.PROCESSING];
      expect(transitions).toContain(PaymentStatus.SUCCESS);
      expect(transitions).toContain(PaymentStatus.FAILED);
      expect(transitions).toContain(PaymentStatus.PENDING); // For retry
    });

    it('FAILED should transition to PENDING (retry) or CANCELLED', () => {
      const transitions = VALID_STATE_TRANSITIONS[PaymentStatus.FAILED];
      expect(transitions).toContain(PaymentStatus.PENDING);
      expect(transitions).toContain(PaymentStatus.CANCELLED);
    });

    it('SUCCESS should only transition to REFUNDED', () => {
      const transitions = VALID_STATE_TRANSITIONS[PaymentStatus.SUCCESS];
      expect(transitions).toEqual([PaymentStatus.REFUNDED]);
    });

    it('REFUNDED should have no valid transitions', () => {
      const transitions = VALID_STATE_TRANSITIONS[PaymentStatus.REFUNDED];
      expect(transitions).toEqual([]);
    });

    it('CANCELLED should have no valid transitions', () => {
      const transitions = VALID_STATE_TRANSITIONS[PaymentStatus.CANCELLED];
      expect(transitions).toEqual([]);
    });

    it('should have transitions defined for every status', () => {
      Object.values(PaymentStatus).forEach((status) => {
        expect(VALID_STATE_TRANSITIONS).toHaveProperty(status);
        expect(Array.isArray(VALID_STATE_TRANSITIONS[status])).toBe(true);
      });
    });
  });

  describe('Webhook Event Mapping', () => {
    it('should map webhook events to payment statuses', () => {
      expect(WEBHOOK_EVENT_TO_STATUS[WebhookEventType.PAYMENT_SUCCESS])
        .toBe(PaymentStatus.SUCCESS);
      expect(WEBHOOK_EVENT_TO_STATUS[WebhookEventType.PAYMENT_FAILED])
        .toBe(PaymentStatus.FAILED);
      expect(WEBHOOK_EVENT_TO_STATUS[WebhookEventType.PAYMENT_PROCESSING])
        .toBe(PaymentStatus.PROCESSING);
      expect(WEBHOOK_EVENT_TO_STATUS[WebhookEventType.PAYMENT_REFUNDED])
        .toBe(PaymentStatus.REFUNDED);
    });
  });

  describe('Supported Currencies', () => {
    it('should include common currencies', () => {
      expect(SUPPORTED_CURRENCIES).toContain('INR');
      expect(SUPPORTED_CURRENCIES).toContain('USD');
      expect(SUPPORTED_CURRENCIES).toContain('EUR');
      expect(SUPPORTED_CURRENCIES).toContain('GBP');
    });
  });
});
