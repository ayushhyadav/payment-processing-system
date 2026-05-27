/**
 * Application Constants
 * Centralized enums and configuration constants
 */

/**
 * Payment status enum (mirrors Prisma enum)
 */
const PaymentStatus = Object.freeze({
  PENDING: 'PENDING',
  PROCESSING: 'PROCESSING',
  SUCCESS: 'SUCCESS',
  FAILED: 'FAILED',
  REFUNDED: 'REFUNDED',
  CANCELLED: 'CANCELLED',
});

/**
 * Terminal (final) states — payments in these states cannot be retried
 */
const TERMINAL_STATES = Object.freeze([
  PaymentStatus.SUCCESS,
  PaymentStatus.REFUNDED,
  PaymentStatus.CANCELLED,
]);

/**
 * Valid state transitions for the payment state machine
 * Maps: fromStatus → [allowed toStatuses]
 */
const VALID_STATE_TRANSITIONS = Object.freeze({
  [PaymentStatus.PENDING]: [PaymentStatus.PROCESSING, PaymentStatus.CANCELLED],
  [PaymentStatus.PROCESSING]: [PaymentStatus.SUCCESS, PaymentStatus.FAILED, PaymentStatus.PENDING],
  [PaymentStatus.FAILED]: [PaymentStatus.PENDING, PaymentStatus.CANCELLED], // PENDING = retry
  [PaymentStatus.SUCCESS]: [PaymentStatus.REFUNDED],
  [PaymentStatus.REFUNDED]: [],
  [PaymentStatus.CANCELLED]: [],
});

/**
 * Gateway webhook event types
 */
const WebhookEventType = Object.freeze({
  PAYMENT_SUCCESS: 'payment.success',
  PAYMENT_FAILED: 'payment.failed',
  PAYMENT_PROCESSING: 'payment.processing',
  PAYMENT_REFUNDED: 'payment.refunded',
});

/**
 * Maps webhook event types to payment statuses
 */
const WEBHOOK_EVENT_TO_STATUS = Object.freeze({
  [WebhookEventType.PAYMENT_SUCCESS]: PaymentStatus.SUCCESS,
  [WebhookEventType.PAYMENT_FAILED]: PaymentStatus.FAILED,
  [WebhookEventType.PAYMENT_PROCESSING]: PaymentStatus.PROCESSING,
  [WebhookEventType.PAYMENT_REFUNDED]: PaymentStatus.REFUNDED,
});

/**
 * Queue names
 */
const QueueNames = Object.freeze({
  PAYMENT_PROCESSING: 'payment-processing',
  PAYMENT_DEAD_LETTER: 'payment-dead-letter',
  WEBHOOK_DELIVERY: 'webhook-delivery',
});

/**
 * Redis key prefixes
 */
const RedisKeys = Object.freeze({
  PAYMENT_LOCK: 'lock:payment:',
  IDEMPOTENCY: 'idempotency:',
  CIRCUIT_BREAKER: 'circuit-breaker:gateway',
});

/**
 * Supported currencies
 */
const SUPPORTED_CURRENCIES = Object.freeze(['INR', 'USD', 'EUR', 'GBP']);

module.exports = {
  PaymentStatus,
  TERMINAL_STATES,
  VALID_STATE_TRANSITIONS,
  WebhookEventType,
  WEBHOOK_EVENT_TO_STATUS,
  QueueNames,
  RedisKeys,
  SUPPORTED_CURRENCIES,
};
