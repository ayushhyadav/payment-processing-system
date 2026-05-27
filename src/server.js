/**
 * Server Entry Point
 * Starts the Express server, connects to databases, and initializes workers
 */
const app = require('./app');
const config = require('./config');
const logger = require('./utils/logger');
const { getPrismaClient, disconnectPrisma } = require('./config/database');
const { connectRedis, disconnectRedis } = require('./config/redis');
const { startWorker, stopWorker } = require('./queues/payment.processor');
const { closeQueue } = require('./queues/payment.queue');

let server;

/**
 * Starts the application
 */
async function start() {
  try {
    // Step 1: Connect to PostgreSQL
    logger.info('Connecting to PostgreSQL...');
    const prisma = getPrismaClient();
    await prisma.$connect();
    logger.info('PostgreSQL connected successfully');

    // Step 2: Connect to Redis
    logger.info('Connecting to Redis...');
    await connectRedis();
    logger.info('Redis connected successfully');

    // Step 3: Start the queue worker
    logger.info('Starting payment processing worker...');
    startWorker();

    // Step 4: Start HTTP server
    server = app.listen(config.port, () => {
      logger.info(`🚀 Payment Processing System started`, {
        port: config.port,
        environment: config.env,
        apiDocs: `http://localhost:${config.port}/api-docs`,
        healthCheck: `http://localhost:${config.port}/api/v1/health`,
      });
      logger.info('─'.repeat(60));
      logger.info(`  API:     http://localhost:${config.port}/api/v1`);
      logger.info(`  Docs:    http://localhost:${config.port}/api-docs`);
      logger.info(`  Health:  http://localhost:${config.port}/api/v1/health`);
      logger.info('─'.repeat(60));
    });
  } catch (error) {
    logger.error('Failed to start application', {
      error: error.message,
      stack: error.stack,
    });
    process.exit(1);
  }
}

/**
 * Graceful shutdown handler
 */
async function shutdown(signal) {
  logger.info(`${signal} received. Starting graceful shutdown...`);

  // Stop accepting new connections
  if (server) {
    server.close(() => {
      logger.info('HTTP server closed');
    });
  }

  try {
    // Stop queue worker (finish current jobs)
    await stopWorker();
    logger.info('Queue worker stopped');

    // Close queue
    await closeQueue();
    logger.info('Queue closed');

    // Disconnect Redis
    await disconnectRedis();
    logger.info('Redis disconnected');

    // Disconnect PostgreSQL
    await disconnectPrisma();
    logger.info('PostgreSQL disconnected');

    logger.info('Graceful shutdown complete');
    process.exit(0);
  } catch (error) {
    logger.error('Error during shutdown', { error: error.message });
    process.exit(1);
  }
}

// Handle shutdown signals
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

// Handle uncaught errors
process.on('uncaughtException', (error) => {
  logger.error('Uncaught exception', {
    error: error.message,
    stack: error.stack,
  });
  shutdown('UNCAUGHT_EXCEPTION');
});

process.on('unhandledRejection', (reason, promise) => {
  logger.error('Unhandled rejection', {
    reason: reason?.message || reason,
    stack: reason?.stack,
  });
});

// Start the application
start();
