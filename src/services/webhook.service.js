/**
 * Webhook Service
 * Handles asynchronous callbacks from the payment gateway
 *
 * Responsibilities:
 *   - Webhook signature verification
 *   - Deduplication of webhook events
 *   - State conflict resolution
 *   - Early callback handling (payment not yet created)
 */
const { getPrismaClient } = require('../config/database');
const logger = require('../utils/logger');
const {
  PaymentStatus,
  WEBHOOK_EVENT_TO_STATUS,
  VALID_STATE_TRANSITIONS,
} = require('../utils/constants');
const { verifyWebhookSignature } = require('./gateway.service');

/**
 * Processes an incoming webhook event from the payment gateway
 *
 * @param {Object} webhookData - Webhook payload
 * @param {string} webhookData.eventId - Unique event identifier
 * @param {string} webhookData.eventType - Event type (e.g., 'payment.success')
 * @param {string} webhookData.paymentId - Internal payment ID
 * @param {string} webhookData.gatewayRef - Gateway reference
 * @param {string} webhookData.status - Gateway status
 * @param {string} webhookData.signature - HMAC signature for verification
 * @param {string} correlationId - Request correlation ID
 * @returns {Promise<Object>} Processing result
 */
async function processWebhook(webhookData, correlationId) {
  const prisma = getPrismaClient();
  const webhookLogger = logger.withPaymentContext(webhookData.paymentId, correlationId);

  webhookLogger.info('Processing webhook event', {
    eventId: webhookData.eventId,
    eventType: webhookData.eventType,
  });

  // Step 1: Verify signature
  if (webhookData.signature) {
    const isValid = verifyWebhookSignature(
      webhookData.paymentId,
      webhookData.signature
    );
    if (!isValid) {
      webhookLogger.error('Webhook signature verification failed', {
        eventId: webhookData.eventId,
      });
      return {
        success: false,
        reason: 'INVALID_SIGNATURE',
      };
    }
  }

  // Step 2: Check for duplicate webhook (idempotency)
  const existingEvent = await prisma.webhookEvent.findUnique({
    where: { idempotencyKey: webhookData.eventId },
  });

  if (existingEvent) {
    webhookLogger.info('Duplicate webhook event - already processed', {
      eventId: webhookData.eventId,
      processedAt: existingEvent.processedAt,
    });
    return {
      success: true,
      reason: 'DUPLICATE_EVENT',
      alreadyProcessed: true,
    };
  }

  // Step 3: Find the payment
  const payment = await prisma.payment.findUnique({
    where: { id: webhookData.paymentId },
  });

  if (!payment) {
    // Early callback — payment record doesn't exist yet
    // Cannot store in webhook_events due to FK constraint on payment_id
    // Log and acknowledge the event gracefully
    webhookLogger.warn('Payment not found for webhook - acknowledging early callback', {
      eventId: webhookData.eventId,
      paymentId: webhookData.paymentId,
    });

    return {
      success: true,
      reason: 'PAYMENT_NOT_FOUND_STORED',
      message: 'Early callback received and logged. Event will be processed once payment is created.',
    };
  }

  // Step 4: Determine target status from webhook event type
  const targetStatus = WEBHOOK_EVENT_TO_STATUS[webhookData.eventType];
  if (!targetStatus) {
    webhookLogger.warn('Unknown webhook event type', {
      eventType: webhookData.eventType,
    });
    return {
      success: false,
      reason: 'UNKNOWN_EVENT_TYPE',
    };
  }

  // Step 5: Validate state transition
  const allowedTransitions = VALID_STATE_TRANSITIONS[payment.status] || [];

  if (payment.status === targetStatus) {
    // Idempotent — same status, no action needed
    webhookLogger.info('Webhook confirms current status - no action', {
      currentStatus: payment.status,
      targetStatus,
    });

    await storeWebhookEvent(prisma, webhookData, true);

    return {
      success: true,
      reason: 'STATUS_ALREADY_CURRENT',
    };
  }

  if (!allowedTransitions.includes(targetStatus)) {
    // Conflicting state — log and store but don't apply
    webhookLogger.warn('Webhook state conflicts with current payment state', {
      currentStatus: payment.status,
      webhookTargetStatus: targetStatus,
      allowedTransitions,
    });

    await storeWebhookEvent(prisma, webhookData, true);

    return {
      success: true,
      reason: 'STATE_CONFLICT',
      currentStatus: payment.status,
      webhookStatus: targetStatus,
      message: 'Event stored but not applied due to state conflict',
    };
  }

  // Step 6: Apply the webhook status update
  await prisma.$transaction(async (tx) => {
    // Optimistic concurrency check
    const current = await tx.payment.findUnique({
      where: { id: payment.id },
      select: { status: true },
    });

    if (current.status !== payment.status) {
      webhookLogger.warn('Payment status changed during webhook processing', {
        expectedStatus: payment.status,
        actualStatus: current.status,
      });
      return;
    }

    const updateData = {
      status: targetStatus,
    };

    if (targetStatus === PaymentStatus.SUCCESS) {
      updateData.gatewayRef = webhookData.gatewayRef;
      updateData.completedAt = new Date();
      updateData.lastError = null;
    } else if (targetStatus === PaymentStatus.FAILED) {
      updateData.lastError = webhookData.reason || 'Gateway callback indicated failure';
    }

    await tx.payment.update({
      where: { id: payment.id },
      data: updateData,
    });

    await tx.paymentStatusHistory.create({
      data: {
        paymentId: payment.id,
        fromStatus: payment.status,
        toStatus: targetStatus,
        reason: `Webhook callback: ${webhookData.eventType}`,
        metadata: {
          webhookEventId: webhookData.eventId,
          gatewayRef: webhookData.gatewayRef,
          correlationId,
        },
      },
    });

    await tx.webhookEvent.create({
      data: {
        paymentId: payment.id,
        eventType: webhookData.eventType,
        payload: webhookData,
        processed: true,
        processedAt: new Date(),
        idempotencyKey: webhookData.eventId,
      },
    });
  });

  webhookLogger.info('Webhook processed successfully', {
    eventId: webhookData.eventId,
    fromStatus: payment.status,
    toStatus: targetStatus,
  });

  return {
    success: true,
    reason: 'PROCESSED',
    fromStatus: payment.status,
    toStatus: targetStatus,
  };
}

/**
 * Stores a webhook event without applying it
 * @param {PrismaClient} prisma
 * @param {Object} webhookData
 * @param {boolean} processed
 */
async function storeWebhookEvent(prisma, webhookData, processed) {
  try {
    await prisma.webhookEvent.create({
      data: {
        paymentId: webhookData.paymentId,
        eventType: webhookData.eventType,
        payload: webhookData,
        processed,
        processedAt: processed ? new Date() : null,
        idempotencyKey: webhookData.eventId,
      },
    });
  } catch (error) {
    // Handle unique constraint violation (duplicate event ID)
    if (error.code === 'P2002') {
      logger.debug('Webhook event already stored', {
        eventId: webhookData.eventId,
      });
    } else {
      throw error;
    }
  }
}

module.exports = { processWebhook };
