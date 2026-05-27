/**
 * Payment Service
 * Core business logic for payment lifecycle management
 *
 * Responsibilities:
 *   - Payment initiation and validation
 *   - State machine management
 *   - Enqueueing payments for async processing
 *   - Status queries with full audit history
 *   - Retry management
 */
const { v4: uuidv4 } = require('uuid');
const { getPrismaClient } = require('../config/database');
const { acquireLock, releaseLock } = require('../config/redis');
const config = require('../config');
const logger = require('../utils/logger');
const {
  PaymentStatus,
  TERMINAL_STATES,
  VALID_STATE_TRANSITIONS,
  RedisKeys,
} = require('../utils/constants');
const {
  PaymentNotFoundError,
  PaymentAlreadyProcessedError,
  InvalidStateTransitionError,
  ConcurrencyError,
} = require('../utils/errors');
const { addPaymentJob } = require('../queues/payment.queue');

/**
 * Creates a new payment and enqueues it for processing
 *
 * @param {Object} data - Payment data
 * @param {number} data.amount - Payment amount
 * @param {string} data.currency - Currency code
 * @param {string} data.merchantId - Merchant identifier
 * @param {string} [data.description] - Payment description
 * @param {string} [data.customerEmail] - Customer email
 * @param {Object} [data.metadata] - Additional metadata
 * @param {string} idempotencyKey - Idempotency key from request
 * @param {string} correlationId - Request correlation ID
 * @returns {Promise<Object>} Created payment
 */
async function initiatePayment(data, idempotencyKey, correlationId) {
  const prisma = getPrismaClient();

  const paymentLogger = logger.withPaymentContext(null, correlationId);
  paymentLogger.info('Initiating new payment', {
    amount: data.amount,
    currency: data.currency,
    merchantId: data.merchantId,
  });

  // Create payment record with initial status
  const payment = await prisma.$transaction(async (tx) => {
    const newPayment = await tx.payment.create({
      data: {
        idempotencyKey,
        amount: data.amount,
        currency: data.currency || 'INR',
        status: PaymentStatus.PENDING,
        merchantId: data.merchantId,
        description: data.description,
        customerEmail: data.customerEmail,
        maxAttempts: config.payment.maxRetryAttempts,
        metadata: data.metadata || {},
      },
    });

    // Record initial status in history
    await tx.paymentStatusHistory.create({
      data: {
        paymentId: newPayment.id,
        fromStatus: null,
        toStatus: PaymentStatus.PENDING,
        reason: 'Payment initiated',
        metadata: { correlationId },
      },
    });

    return newPayment;
  });

  paymentLogger.info('Payment created successfully', {
    paymentId: payment.id,
    status: payment.status,
  });

  // Enqueue for async processing
  await addPaymentJob(payment.id, correlationId);

  paymentLogger.info('Payment enqueued for processing', {
    paymentId: payment.id,
  });

  return formatPaymentResponse(payment);
}

/**
 * Processes a payment by acquiring a lock, calling the gateway, and updating status
 * This is called by the queue worker
 *
 * @param {string} paymentId - Payment ID to process
 * @param {string} correlationId - Correlation ID for tracing
 * @returns {Promise<Object>} Processing result
 */
async function processPayment(paymentId, correlationId) {
  const prisma = getPrismaClient();
  const workerId = `worker-${uuidv4().substring(0, 8)}`;
  const lockKey = `${RedisKeys.PAYMENT_LOCK}${paymentId}`;
  const paymentLogger = logger.withPaymentContext(paymentId, correlationId);

  paymentLogger.info('Starting payment processing', { workerId });

  // Step 1: Acquire distributed lock
  const lockAcquired = await acquireLock(
    lockKey,
    workerId,
    config.payment.lockTtlSeconds
  );

  if (!lockAcquired) {
    paymentLogger.warn('Failed to acquire lock - payment is being processed elsewhere', {
      workerId,
    });
    throw new ConcurrencyError(paymentId);
  }

  try {
    // Step 2: Fetch current payment state
    const payment = await prisma.payment.findUnique({
      where: { id: paymentId },
    });

    if (!payment) {
      throw new PaymentNotFoundError(paymentId);
    }

    // Step 3: Validate state transition
    if (TERMINAL_STATES.includes(payment.status)) {
      paymentLogger.warn('Payment already in terminal state, skipping', {
        status: payment.status,
      });
      throw new PaymentAlreadyProcessedError(paymentId, payment.status);
    }

    // Step 4: Transition to PROCESSING
    await transitionPaymentStatus(
      paymentId,
      payment.status,
      PaymentStatus.PROCESSING,
      'Starting gateway processing',
      { workerId, attempt: payment.attempts + 1, correlationId }
    );

    // Step 5: Call gateway (via circuit breaker - handled in processor)
    // This method just handles the DB updates; the actual gateway call is in the processor

    return {
      paymentId,
      workerId,
      previousStatus: payment.status,
      currentStatus: PaymentStatus.PROCESSING,
      attempt: payment.attempts + 1,
    };
  } catch (error) {
    paymentLogger.error('Error during payment processing', {
      error: error.message,
      workerId,
    });
    throw error;
  } finally {
    // Always release the lock
    const released = await releaseLock(lockKey, workerId);
    if (!released) {
      paymentLogger.warn('Lock was not held during release (may have expired)', {
        workerId,
      });
    }
  }
}

/**
 * Marks a payment as successful after gateway approval
 *
 * @param {string} paymentId - Payment ID
 * @param {string} gatewayRef - External gateway reference
 * @param {Object} gatewayResponse - Full gateway response for audit
 * @param {string} correlationId - Correlation ID
 */
async function markPaymentSuccess(paymentId, gatewayRef, gatewayResponse, correlationId) {
  const prisma = getPrismaClient();
  const paymentLogger = logger.withPaymentContext(paymentId, correlationId);

  await prisma.$transaction(async (tx) => {
    const payment = await tx.payment.findUnique({
      where: { id: paymentId },
    });

    if (!payment) throw new PaymentNotFoundError(paymentId);

    // Only transition from PROCESSING to SUCCESS
    if (payment.status !== PaymentStatus.PROCESSING) {
      paymentLogger.warn('Cannot mark as success - not in PROCESSING state', {
        currentStatus: payment.status,
      });
      return;
    }

    await tx.payment.update({
      where: { id: paymentId },
      data: {
        status: PaymentStatus.SUCCESS,
        gatewayRef,
        completedAt: new Date(),
        attempts: payment.attempts + 1,
        lastError: null,
      },
    });

    await tx.paymentStatusHistory.create({
      data: {
        paymentId,
        fromStatus: PaymentStatus.PROCESSING,
        toStatus: PaymentStatus.SUCCESS,
        reason: 'Gateway approved',
        metadata: { gatewayRef, gatewayResponse, correlationId },
      },
    });
  });

  paymentLogger.info('Payment marked as SUCCESS', { gatewayRef });
}

/**
 * Marks a payment as failed after gateway rejection or error
 *
 * @param {string} paymentId - Payment ID
 * @param {string} error - Error message
 * @param {boolean} canRetry - Whether this payment can be retried
 * @param {string} correlationId - Correlation ID
 */
async function markPaymentFailed(paymentId, error, canRetry, correlationId) {
  const prisma = getPrismaClient();
  const paymentLogger = logger.withPaymentContext(paymentId, correlationId);

  await prisma.$transaction(async (tx) => {
    const payment = await tx.payment.findUnique({
      where: { id: paymentId },
    });

    if (!payment) throw new PaymentNotFoundError(paymentId);

    const newAttempts = payment.attempts + 1;
    const hasRetriesLeft = newAttempts < payment.maxAttempts;
    // If it can retry and has retries left, go back to PENDING (will be re-enqueued)
    const newStatus = (canRetry && hasRetriesLeft) ? PaymentStatus.PENDING : PaymentStatus.FAILED;

    await tx.payment.update({
      where: { id: paymentId },
      data: {
        status: newStatus,
        attempts: newAttempts,
        lastError: error,
      },
    });

    await tx.paymentStatusHistory.create({
      data: {
        paymentId,
        fromStatus: payment.status,
        toStatus: newStatus,
        reason: canRetry && hasRetriesLeft
          ? `Failed, will retry (attempt ${newAttempts}/${payment.maxAttempts})`
          : `Failed permanently: ${error}`,
        metadata: { error, attempt: newAttempts, correlationId },
      },
    });
  });

  paymentLogger.info('Payment marked as failed', {
    error,
    canRetry,
  });
}

/**
 * Retrieves payment status with full history
 *
 * @param {string} paymentId - Payment ID
 * @returns {Promise<Object>} Payment with status history
 */
async function getPaymentStatus(paymentId) {
  const prisma = getPrismaClient();

  const payment = await prisma.payment.findUnique({
    where: { id: paymentId },
    include: {
      statusHistory: {
        orderBy: { createdAt: 'asc' },
      },
      webhookEvents: {
        orderBy: { createdAt: 'desc' },
        take: 10,
      },
    },
  });

  if (!payment) {
    throw new PaymentNotFoundError(paymentId);
  }

  return formatPaymentResponse(payment, true);
}

/**
 * Lists payments with pagination and filtering
 *
 * @param {Object} filters - Filter criteria
 * @param {string} [filters.status] - Filter by status
 * @param {string} [filters.merchantId] - Filter by merchant
 * @param {number} [filters.page] - Page number (1-based)
 * @param {number} [filters.limit] - Items per page
 * @param {string} [filters.sortBy] - Sort field
 * @param {string} [filters.sortOrder] - 'asc' or 'desc'
 * @returns {Promise<Object>} Paginated results
 */
async function listPayments(filters = {}) {
  const prisma = getPrismaClient();
  const {
    status,
    merchantId,
    page = 1,
    limit = 20,
    sortBy = 'createdAt',
    sortOrder = 'desc',
  } = filters;

  const where = {};
  if (status) where.status = status;
  if (merchantId) where.merchantId = merchantId;

  const [payments, total] = await Promise.all([
    prisma.payment.findMany({
      where,
      orderBy: { [sortBy]: sortOrder },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.payment.count({ where }),
  ]);

  return {
    payments: payments.map((p) => formatPaymentResponse(p)),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
      hasNext: page * limit < total,
      hasPrevious: page > 1,
    },
  };
}

/**
 * Manually triggers a retry for a failed payment
 *
 * @param {string} paymentId - Payment ID
 * @param {string} correlationId - Correlation ID
 * @returns {Promise<Object>} Updated payment
 */
async function retryPayment(paymentId, correlationId) {
  const prisma = getPrismaClient();
  const paymentLogger = logger.withPaymentContext(paymentId, correlationId);

  const payment = await prisma.payment.findUnique({
    where: { id: paymentId },
  });

  if (!payment) {
    throw new PaymentNotFoundError(paymentId);
  }

  if (payment.status !== PaymentStatus.FAILED) {
    throw new InvalidStateTransitionError(paymentId, payment.status, PaymentStatus.PENDING);
  }

  // Reset to PENDING for re-processing
  await transitionPaymentStatus(
    paymentId,
    PaymentStatus.FAILED,
    PaymentStatus.PENDING,
    `Manual retry initiated (previous attempts: ${payment.attempts})`,
    { correlationId, manualRetry: true }
  );

  // Enqueue for processing
  await addPaymentJob(paymentId, correlationId);

  paymentLogger.info('Payment retry enqueued', {
    previousAttempts: payment.attempts,
  });

  const updatedPayment = await prisma.payment.findUnique({
    where: { id: paymentId },
  });

  return formatPaymentResponse(updatedPayment);
}

/**
 * Cancels a pending payment
 *
 * @param {string} paymentId - Payment ID
 * @param {string} correlationId - Correlation ID
 * @returns {Promise<Object>} Updated payment
 */
async function cancelPayment(paymentId, correlationId) {
  const prisma = getPrismaClient();
  const paymentLogger = logger.withPaymentContext(paymentId, correlationId);

  const payment = await prisma.payment.findUnique({
    where: { id: paymentId },
  });

  if (!payment) {
    throw new PaymentNotFoundError(paymentId);
  }

  if (!VALID_STATE_TRANSITIONS[payment.status]?.includes(PaymentStatus.CANCELLED)) {
    throw new InvalidStateTransitionError(paymentId, payment.status, PaymentStatus.CANCELLED);
  }

  await transitionPaymentStatus(
    paymentId,
    payment.status,
    PaymentStatus.CANCELLED,
    'Payment cancelled by user',
    { correlationId }
  );

  paymentLogger.info('Payment cancelled');

  const updatedPayment = await prisma.payment.findUnique({
    where: { id: paymentId },
  });

  return formatPaymentResponse(updatedPayment);
}

/**
 * Transitions payment from one status to another with validation
 *
 * @param {string} paymentId
 * @param {string} fromStatus
 * @param {string} toStatus
 * @param {string} reason
 * @param {Object} metadata
 * @private
 */
async function transitionPaymentStatus(paymentId, fromStatus, toStatus, reason, metadata = {}) {
  const prisma = getPrismaClient();

  // Validate transition
  const allowedTransitions = VALID_STATE_TRANSITIONS[fromStatus] || [];
  if (!allowedTransitions.includes(toStatus)) {
    throw new InvalidStateTransitionError(paymentId, fromStatus, toStatus);
  }

  await prisma.$transaction(async (tx) => {
    // Optimistic concurrency check — verify current status hasn't changed
    const current = await tx.payment.findUnique({
      where: { id: paymentId },
      select: { status: true },
    });

    if (current.status !== fromStatus) {
      throw new InvalidStateTransitionError(paymentId, current.status, toStatus);
    }

    await tx.payment.update({
      where: { id: paymentId },
      data: {
        status: toStatus,
        ...(toStatus === PaymentStatus.PROCESSING && { lockedAt: new Date() }),
        ...(toStatus !== PaymentStatus.PROCESSING && { lockedAt: null, lockedBy: null }),
      },
    });

    await tx.paymentStatusHistory.create({
      data: {
        paymentId,
        fromStatus,
        toStatus,
        reason,
        metadata,
      },
    });
  });

  logger.info(`Payment status transition: ${fromStatus} → ${toStatus}`, {
    paymentId,
    reason,
  });
}

/**
 * Formats a payment record for API response
 * @param {Object} payment - Prisma payment record
 * @param {boolean} includeDetails - Include history and webhook events
 * @returns {Object} Formatted response
 */
function formatPaymentResponse(payment, includeDetails = false) {
  const response = {
    id: payment.id,
    amount: parseFloat(payment.amount),
    currency: payment.currency,
    status: payment.status,
    merchantId: payment.merchantId,
    description: payment.description,
    customerEmail: payment.customerEmail,
    gatewayRef: payment.gatewayRef,
    attempts: payment.attempts,
    maxAttempts: payment.maxAttempts,
    lastError: payment.lastError,
    metadata: payment.metadata,
    createdAt: payment.createdAt,
    updatedAt: payment.updatedAt,
    completedAt: payment.completedAt,
  };

  if (includeDetails) {
    if (payment.statusHistory) {
      response.statusHistory = payment.statusHistory.map((h) => ({
        fromStatus: h.fromStatus,
        toStatus: h.toStatus,
        reason: h.reason,
        timestamp: h.createdAt,
      }));
    }
    if (payment.webhookEvents) {
      response.webhookEvents = payment.webhookEvents.map((e) => ({
        eventType: e.eventType,
        processed: e.processed,
        createdAt: e.createdAt,
      }));
    }
  }

  return response;
}

module.exports = {
  initiatePayment,
  processPayment,
  markPaymentSuccess,
  markPaymentFailed,
  getPaymentStatus,
  listPayments,
  retryPayment,
  cancelPayment,
  transitionPaymentStatus,
};
