/**
 * External Gateway Simulator Service
 * Simulates a real payment gateway with realistic behaviors:
 *   - Random success/failure responses
 *   - Variable latency
 *   - Timeouts
 *   - Asynchronous webhook callbacks
 */
const { v4: uuidv4 } = require('uuid');
const config = require('../config');
const logger = require('../utils/logger');
const { GatewayTimeoutError, GatewayError } = require('../utils/errors');

/**
 * Possible gateway decline reasons
 */
const DECLINE_REASONS = [
  'INSUFFICIENT_FUNDS',
  'CARD_EXPIRED',
  'CARD_DECLINED',
  'FRAUD_SUSPECTED',
  'INVALID_CARD',
  'PROCESSING_ERROR',
  'BANK_UNAVAILABLE',
  'LIMIT_EXCEEDED',
];

/**
 * Simulates processing a payment through an external gateway
 * Returns realistic responses with randomized outcomes
 *
 * @param {Object} paymentData - Payment details
 * @param {string} paymentData.paymentId - Internal payment ID
 * @param {number} paymentData.amount - Payment amount
 * @param {string} paymentData.currency - Payment currency
 * @param {string} paymentData.merchantId - Merchant identifier
 * @returns {Promise<Object>} Gateway response
 */
async function processPayment(paymentData) {
  const startTime = Date.now();
  const gatewayRequestId = uuidv4();

  logger.info('Gateway: Sending payment to external provider', {
    paymentId: paymentData.paymentId,
    gatewayRequestId,
    amount: paymentData.amount,
    currency: paymentData.currency,
  });

  // Determine outcome based on configured probabilities
  const random = Math.random();
  const { successRate, failureRate, timeoutRate } = config.gateway;

  let outcome;
  if (random < successRate) {
    outcome = 'SUCCESS';
  } else if (random < successRate + failureRate) {
    outcome = 'FAILURE';
  } else if (random < successRate + failureRate + timeoutRate) {
    outcome = 'TIMEOUT';
  } else {
    outcome = 'DELAYED_SUCCESS'; // Takes extra long but succeeds
  }

  // Simulate network latency
  const latency = getRandomLatency(outcome);

  logger.debug('Gateway: Simulating response', {
    paymentId: paymentData.paymentId,
    outcome,
    simulatedLatency: `${latency}ms`,
  });

  // Simulate the gateway delay
  await sleep(latency);

  const duration = Date.now() - startTime;

  // Handle timeout scenario
  if (outcome === 'TIMEOUT') {
    logger.error('Gateway: Request timed out', {
      paymentId: paymentData.paymentId,
      gatewayRequestId,
      duration: `${duration}ms`,
    });
    throw new GatewayTimeoutError();
  }

  // Handle failure scenario
  if (outcome === 'FAILURE') {
    const declineReason = DECLINE_REASONS[Math.floor(Math.random() * DECLINE_REASONS.length)];
    logger.warn('Gateway: Payment declined', {
      paymentId: paymentData.paymentId,
      gatewayRequestId,
      declineReason,
      duration: `${duration}ms`,
    });

    // Some decline reasons are retryable, others are not
    const isRetryable = ['PROCESSING_ERROR', 'BANK_UNAVAILABLE'].includes(declineReason);

    throw new GatewayError(
      `Payment declined: ${declineReason}`
    );
  }

  // Success (immediate or delayed)
  const gatewayRef = `GW-${uuidv4().substring(0, 12).toUpperCase()}`;

  logger.info('Gateway: Payment approved', {
    paymentId: paymentData.paymentId,
    gatewayRequestId,
    gatewayRef,
    duration: `${duration}ms`,
  });

  return {
    success: true,
    gatewayRef,
    gatewayRequestId,
    status: 'APPROVED',
    processedAt: new Date().toISOString(),
    metadata: {
      processingTimeMs: duration,
      networkType: outcome === 'DELAYED_SUCCESS' ? 'slow' : 'normal',
    },
  };
}

/**
 * Simulates an asynchronous webhook callback from the gateway
 * In real systems, the gateway would POST to our webhook endpoint
 *
 * @param {Object} paymentData - Payment details
 * @param {string} result - 'SUCCESS' or 'FAILED'
 * @param {number} delayMs - Delay before sending webhook
 * @returns {Promise<Object>} Webhook payload
 */
async function simulateWebhookCallback(paymentData, result, delayMs = 0) {
  if (delayMs > 0) {
    await sleep(delayMs);
  }

  const webhookPayload = {
    eventId: uuidv4(),
    eventType: result === 'SUCCESS' ? 'payment.success' : 'payment.failed',
    paymentId: paymentData.paymentId,
    gatewayRef: paymentData.gatewayRef || `GW-${uuidv4().substring(0, 8)}`,
    amount: paymentData.amount,
    currency: paymentData.currency,
    status: result,
    timestamp: new Date().toISOString(),
    signature: generateWebhookSignature(paymentData.paymentId),
  };

  logger.info('Gateway: Webhook callback generated', {
    paymentId: paymentData.paymentId,
    eventType: webhookPayload.eventType,
    eventId: webhookPayload.eventId,
  });

  return webhookPayload;
}

/**
 * Generates a simulated HMAC signature for webhook verification
 * In production, this would use a shared secret with the gateway
 * @param {string} paymentId
 * @returns {string}
 */
function generateWebhookSignature(paymentId) {
  const crypto = require('crypto');
  const secret = 'simulated_webhook_secret_key';
  return crypto
    .createHmac('sha256', secret)
    .update(paymentId)
    .digest('hex');
}

/**
 * Verifies a webhook signature
 * @param {string} paymentId
 * @param {string} signature
 * @returns {boolean}
 */
function verifyWebhookSignature(paymentId, signature) {
  try {
    const expectedSignature = generateWebhookSignature(paymentId);
    const crypto = require('crypto');
    const sigBuf = Buffer.from(signature);
    const expectedBuf = Buffer.from(expectedSignature);
    // timingSafeEqual requires same-length buffers
    if (sigBuf.length !== expectedBuf.length) return false;
    return crypto.timingSafeEqual(sigBuf, expectedBuf);
  } catch {
    return false;
  }
}

/**
 * Calculates random latency based on outcome type
 * @param {string} outcome
 * @returns {number} Latency in milliseconds
 */
function getRandomLatency(outcome) {
  const { minLatencyMs, maxLatencyMs, timeoutMs } = config.gateway;

  switch (outcome) {
    case 'TIMEOUT':
      return timeoutMs + 1000; // Ensure it exceeds timeout
    case 'DELAYED_SUCCESS':
      return maxLatencyMs + Math.random() * 2000; // 3-5 seconds
    case 'FAILURE':
      return minLatencyMs + Math.random() * 500; // Fast failure
    default:
      return minLatencyMs + Math.random() * (maxLatencyMs - minLatencyMs);
  }
}

/**
 * Promise-based sleep utility
 * @param {number} ms - Milliseconds to sleep
 * @returns {Promise<void>}
 */
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

module.exports = {
  processPayment,
  simulateWebhookCallback,
  verifyWebhookSignature,
  generateWebhookSignature,
};
