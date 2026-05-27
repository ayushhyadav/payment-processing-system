/**
 * Payment Queue Processor (Worker)
 * Processes payment jobs from the queue (BullMQ or in-memory).
 *
 * Flow:
 *   1. Receives job from queue
 *   2. Acquires distributed lock on payment
 *   3. Validates payment state
 *   4. Transitions to PROCESSING
 *   5. Calls gateway via circuit breaker
 *   6. Updates payment status based on result
 *   7. Releases lock
 */
const config = require('../config');
const logger = require('../utils/logger');
const { QueueNames, PaymentStatus, RedisKeys } = require('../utils/constants');
const { CircuitBreaker } = require('../services/circuitBreaker');
const gatewayService = require('../services/gateway.service');
const paymentService = require('../services/payment.service');
const { getPrismaClient } = require('../config/database');
const { acquireLock, releaseLock } = require('../config/redis');
const { v4: uuidv4 } = require('uuid');
const {
  GatewayTimeoutError,
  GatewayUnavailableError,
  ConcurrencyError,
} = require('../utils/errors');
const { getPaymentQueue, isInMemoryQueue } = require('./payment.queue');

// Shared circuit breaker instance for the gateway
const gatewayCircuitBreaker = new CircuitBreaker({
  name: 'payment-gateway',
  failureThreshold: config.circuitBreaker.failureThreshold,
  timeoutMs: config.circuitBreaker.timeoutMs,
  halfOpenRequests: config.circuitBreaker.halfOpenRequests,
});

let worker = null;

/**
 * Core job processing function — shared between BullMQ worker and in-memory queue
 * @param {Object} job - Job with data and opts
 * @returns {Promise<Object>} Processing result
 */
async function processJob(job) {
  const { paymentId, correlationId } = job.data;
  const attemptNumber = (job.attemptsMade || 0) + 1;
  const maxAttempts = job.opts?.attempts || config.payment.maxRetryAttempts;
  const jobLogger = logger.withPaymentContext(paymentId, correlationId);

  jobLogger.info('Processing payment job', {
    jobId: job.id,
    attempt: attemptNumber,
    maxAttempts,
  });

  const workerId = `worker-${uuidv4().substring(0, 8)}`;
  const lockKey = `${RedisKeys.PAYMENT_LOCK}${paymentId}`;

  // Step 1: Acquire distributed lock
  const lockAcquired = await acquireLock(
    lockKey,
    workerId,
    config.payment.lockTtlSeconds
  );

  if (!lockAcquired) {
    jobLogger.warn('Failed to acquire lock - payment is locked by another worker');
    throw new ConcurrencyError(paymentId);
  }

  try {
    const prisma = getPrismaClient();

    // Step 2: Fetch & validate payment
    const payment = await prisma.payment.findUnique({
      where: { id: paymentId },
    });

    if (!payment) {
      jobLogger.error('Payment not found in database');
      return { status: 'SKIPPED', reason: 'PAYMENT_NOT_FOUND' };
    }

    // Skip if already in terminal state
    if ([PaymentStatus.SUCCESS, PaymentStatus.CANCELLED, PaymentStatus.REFUNDED].includes(payment.status)) {
      jobLogger.info('Payment already in terminal state, skipping', {
        status: payment.status,
      });
      return { status: 'SKIPPED', reason: 'TERMINAL_STATE', currentStatus: payment.status };
    }

    // Step 3: Transition to PROCESSING
    try {
      await paymentService.transitionPaymentStatus(
        paymentId,
        payment.status,
        PaymentStatus.PROCESSING,
        `Processing attempt ${attemptNumber}`,
        { workerId, correlationId, jobId: job.id }
      );
    } catch (transitionError) {
      jobLogger.warn('State transition failed', {
        error: transitionError.message,
      });
      return { status: 'SKIPPED', reason: 'TRANSITION_FAILED' };
    }

    // Step 4: Call gateway through circuit breaker
    try {
      const gatewayResponse = await gatewayCircuitBreaker.execute(async () => {
        return await gatewayService.processPayment({
          paymentId,
          amount: parseFloat(payment.amount),
          currency: payment.currency,
          merchantId: payment.merchantId,
        });
      });

      // Step 5: Mark as SUCCESS
      await paymentService.markPaymentSuccess(
        paymentId,
        gatewayResponse.gatewayRef,
        gatewayResponse,
        correlationId
      );

      jobLogger.info('Payment processed successfully', {
        gatewayRef: gatewayResponse.gatewayRef,
        attempt: attemptNumber,
      });

      return {
        status: 'SUCCESS',
        gatewayRef: gatewayResponse.gatewayRef,
        attempt: attemptNumber,
      };
    } catch (gatewayError) {
      // Step 6: Handle gateway errors
      const isRetryable = isRetryableError(gatewayError);
      const hasMoreAttempts = attemptNumber < maxAttempts;

      jobLogger.warn('Gateway processing failed', {
        error: gatewayError.message,
        isRetryable,
        hasMoreAttempts,
        attempt: attemptNumber,
      });

      if (isRetryable && hasMoreAttempts) {
        // Reset to PENDING for retry
        await paymentService.markPaymentFailed(
          paymentId,
          gatewayError.message,
          true,
          correlationId
        );
        // Re-throw to trigger queue retry
        throw gatewayError;
      } else {
        // Final failure
        await paymentService.markPaymentFailed(
          paymentId,
          gatewayError.message,
          false,
          correlationId
        );

        return {
          status: 'FAILED',
          error: gatewayError.message,
          attempt: attemptNumber,
          permanent: true,
        };
      }
    }
  } finally {
    // Always release the lock
    const released = await releaseLock(lockKey, workerId);
    if (!released) {
      logger.warn('Lock was not released cleanly (may have expired)');
    }
  }
}

/**
 * Starts the payment processing worker
 */
function startWorker() {
  if (worker) {
    logger.warn('Payment worker already running');
    return worker;
  }

  // Initialize the queue first — this triggers Redis availability detection
  const queue = getPaymentQueue();

  if (isInMemoryQueue()) {
    // For in-memory queue, register the processor directly
    queue.processor = processJob;

    queue.on('completed', (job, result) => {
      logger.info('Payment job completed', {
        jobId: job.id,
        paymentId: job.data.paymentId,
        result: result?.status,
      });
    });

    queue.on('failed', (job, error) => {
      logger.error('Payment job failed permanently', {
        jobId: job?.id,
        paymentId: job?.data?.paymentId,
        error: error.message,
      });
    });

    worker = { type: 'in-memory' };
    logger.info('Payment processing worker started (in-memory queue)');
    return worker;
  }

  // BullMQ worker
  try {
    const { Worker } = require('bullmq');

    worker = new Worker(
      QueueNames.PAYMENT_PROCESSING,
      processJob,
      {
        connection: {
          host: config.redis.host,
          port: config.redis.port,
          password: config.redis.password,
          maxRetriesPerRequest: null,
        },
        concurrency: 5,
        limiter: {
          max: 10,
          duration: 1000,
        },
      }
    );

    worker.on('completed', (job, result) => {
      logger.info('Payment job completed', {
        jobId: job.id,
        paymentId: job.data.paymentId,
        result: result?.status,
      });
    });

    worker.on('failed', (job, error) => {
      logger.error('Payment job failed', {
        jobId: job?.id,
        paymentId: job?.data?.paymentId,
        attempt: job?.attemptsMade,
        error: error.message,
        willRetry: job?.attemptsMade < job?.opts?.attempts,
      });
    });

    worker.on('error', (error) => {
      logger.error('Worker error', { error: error.message });
    });

    worker.on('stalled', (jobId) => {
      logger.warn('Payment job stalled', { jobId });
    });

    logger.info('Payment processing worker started (BullMQ)', {
      concurrency: 5,
      queue: QueueNames.PAYMENT_PROCESSING,
    });
  } catch (err) {
    // Fallback to in-memory
    const queue = getPaymentQueue();
    queue.processor = processJob;
    worker = { type: 'in-memory-fallback' };
    logger.warn('BullMQ worker failed, using in-memory processor', {
      error: err.message,
    });
  }

  return worker;
}

/**
 * Determines if an error is retryable
 * @param {Error} error
 * @returns {boolean}
 */
function isRetryableError(error) {
  if (error instanceof GatewayTimeoutError) return true;
  if (error instanceof GatewayUnavailableError) return true;
  if (error instanceof ConcurrencyError) return true;

  if (error.message && (
    error.message.includes('PROCESSING_ERROR') ||
    error.message.includes('BANK_UNAVAILABLE') ||
    error.message.includes('ECONNREFUSED') ||
    error.message.includes('ECONNRESET') ||
    error.message.includes('ETIMEDOUT')
  )) {
    return true;
  }

  return false;
}

/**
 * Stops the worker gracefully
 */
async function stopWorker() {
  if (worker) {
    if (worker.close) await worker.close();
    worker = null;
    logger.info('Payment processing worker stopped');
  }
}

/**
 * Gets the circuit breaker metrics for monitoring
 */
function getCircuitBreakerMetrics() {
  return gatewayCircuitBreaker.getMetrics();
}

module.exports = {
  startWorker,
  stopWorker,
  getCircuitBreakerMetrics,
  gatewayCircuitBreaker,
  processJob,
};
