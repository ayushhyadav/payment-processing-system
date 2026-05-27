/**
 * Payment Queue Definition
 * Uses BullMQ with Redis when available, falls back to an in-memory queue.
 * The in-memory queue implements the same interface for local development.
 */
const config = require('../config');
const logger = require('../utils/logger');
const { QueueNames } = require('../utils/constants');
const { isUsingInMemory } = require('../config/redis');

let paymentQueue = null;
let useInMemoryQueue = false;

/**
 * In-memory queue that mimics BullMQ's interface
 * Processes jobs with configurable retry and exponential backoff
 */
class InMemoryQueue {
  constructor(name) {
    this.name = name;
    this.jobs = [];
    this.completedCount = 0;
    this.failedCount = 0;
    this.processor = null;
    this.processing = false;
  }

  async add(jobName, data, options = {}) {
    const job = {
      id: options.jobId || `job-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
      name: jobName,
      data,
      opts: {
        attempts: config.payment.maxRetryAttempts,
        ...options,
      },
      attemptsMade: 0,
      timestamp: Date.now(),
      delay: options.delay || 0,
    };
    this.jobs.push(job);

    logger.debug('In-memory queue: job added', { jobId: job.id, queue: this.name });

    // Process async (next tick)
    if (this.processor && !this.processing) {
      setImmediate(() => this._processNext());
    }

    return job;
  }

  async _processNext() {
    if (this.processing || this.jobs.length === 0) return;
    this.processing = true;

    const job = this.jobs.shift();
    if (!job) {
      this.processing = false;
      return;
    }

    // Handle delay
    if (job.delay > 0) {
      await new Promise((resolve) => setTimeout(resolve, Math.min(job.delay, 5000)));
    }

    try {
      const result = await this.processor(job);
      this.completedCount++;
      logger.debug('In-memory queue: job completed', { jobId: job.id });

      // Emit completed
      if (this._onCompleted) this._onCompleted(job, result);
    } catch (error) {
      job.attemptsMade++;

      if (job.attemptsMade < job.opts.attempts) {
        // Calculate exponential backoff delay
        const delay = config.payment.retryBaseDelayMs *
          Math.pow(config.payment.retryMultiplier, job.attemptsMade - 1);
        job.delay = Math.min(delay, 30000); // Cap at 30s for in-memory

        logger.debug('In-memory queue: job failed, will retry', {
          jobId: job.id,
          attempt: job.attemptsMade,
          nextDelay: job.delay,
        });

        // Re-enqueue with delay
        this.jobs.push(job);
      } else {
        this.failedCount++;
        logger.debug('In-memory queue: job failed permanently', { jobId: job.id });

        if (this._onFailed) this._onFailed(job, error);
      }
    }

    this.processing = false;

    // Process next job if any
    if (this.jobs.length > 0) {
      setImmediate(() => this._processNext());
    }
  }

  async getWaitingCount() { return this.jobs.filter(j => j.delay > 0).length; }
  async getActiveCount() { return this.processing ? 1 : 0; }
  async getCompletedCount() { return this.completedCount; }
  async getFailedCount() { return this.failedCount; }
  async getDelayedCount() { return this.jobs.filter(j => j.delay > 0).length; }

  on(event, fn) {
    if (event === 'completed') this._onCompleted = fn;
    if (event === 'failed') this._onFailed = fn;
    if (event === 'error') this._onError = fn;
  }

  async close() {
    this.jobs = [];
    this.processor = null;
  }
}

/**
 * Gets or creates the payment processing queue
 * @returns {Queue|InMemoryQueue}
 */
function getPaymentQueue() {
  if (!paymentQueue) {
    // Check if Redis is available
    if (isUsingInMemory()) {
      useInMemoryQueue = true;
      paymentQueue = new InMemoryQueue(QueueNames.PAYMENT_PROCESSING);
      logger.info('Using in-memory queue (Redis not available)');
    } else {
      try {
        const { Queue } = require('bullmq');
        paymentQueue = new Queue(QueueNames.PAYMENT_PROCESSING, {
          connection: {
            host: config.redis.host,
            port: config.redis.port,
            password: config.redis.password,
            maxRetriesPerRequest: null,
          },
          defaultJobOptions: {
            attempts: config.payment.maxRetryAttempts,
            backoff: {
              type: 'exponential',
              delay: config.payment.retryBaseDelayMs,
            },
            removeOnComplete: {
              count: 1000,
              age: 86400,
            },
            removeOnFail: {
              count: 5000,
              age: 604800,
            },
          },
        });

        paymentQueue.on('error', (error) => {
          logger.error('Payment queue error', { error: error.message });
        });

        logger.info('Payment processing queue initialized (BullMQ + Redis)');
      } catch (err) {
        useInMemoryQueue = true;
        paymentQueue = new InMemoryQueue(QueueNames.PAYMENT_PROCESSING);
        logger.warn('BullMQ init failed, using in-memory queue', { error: err.message });
      }
    }
  }

  return paymentQueue;
}

/**
 * Adds a payment processing job to the queue
 *
 * @param {string} paymentId - Payment ID to process
 * @param {string} correlationId - Request correlation ID
 * @param {Object} [options] - Additional job options
 * @param {number} [options.delay] - Delay in ms before processing
 * @param {number} [options.priority] - Job priority
 * @returns {Promise<Object>} Job reference
 */
async function addPaymentJob(paymentId, correlationId, options = {}) {
  const queue = getPaymentQueue();

  const job = await queue.add(
    'process-payment',
    {
      paymentId,
      correlationId,
      enqueuedAt: new Date().toISOString(),
    },
    {
      jobId: `payment-${paymentId}-${Date.now()}`,
      delay: options.delay || 0,
      priority: options.priority || 0,
    }
  );

  logger.info('Payment job added to queue', {
    paymentId,
    jobId: job.id,
    correlationId,
    queueType: useInMemoryQueue ? 'in-memory' : 'BullMQ',
  });

  return {
    jobId: job.id,
    paymentId,
  };
}

/**
 * Gets queue health metrics
 * @returns {Promise<Object>}
 */
async function getQueueMetrics() {
  const queue = getPaymentQueue();
  const [waiting, active, completed, failed, delayed] = await Promise.all([
    queue.getWaitingCount(),
    queue.getActiveCount(),
    queue.getCompletedCount(),
    queue.getFailedCount(),
    queue.getDelayedCount(),
  ]);

  return {
    name: QueueNames.PAYMENT_PROCESSING,
    type: useInMemoryQueue ? 'in-memory' : 'bullmq',
    waiting,
    active,
    completed,
    failed,
    delayed,
    total: waiting + active + delayed,
  };
}

/**
 * Gracefully closes the queue
 */
async function closeQueue() {
  if (paymentQueue) {
    await paymentQueue.close();
    paymentQueue = null;
    logger.info('Payment queue closed');
  }
}

/**
 * @returns {boolean} Whether using in-memory queue
 */
function isInMemoryQueue() {
  return useInMemoryQueue;
}

module.exports = {
  getPaymentQueue,
  addPaymentJob,
  getQueueMetrics,
  closeQueue,
  isInMemoryQueue,
  InMemoryQueue,
};
