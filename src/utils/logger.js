/**
 * Winston Logger Setup
 * Provides structured JSON logging with correlation IDs
 */
const winston = require('winston');
const path = require('path');

// Determine log level from environment
const LOG_LEVEL = process.env.LOG_LEVEL || 'info';
const NODE_ENV = process.env.NODE_ENV || 'development';

/**
 * Custom format that adds correlation context to each log entry
 */
const contextFormat = winston.format((info) => {
  // Add timestamp in ISO format
  info.timestamp = new Date().toISOString();
  // Add service name
  info.service = 'payment-processing-system';
  return info;
});

/**
 * Development-friendly console format
 */
const devFormat = winston.format.combine(
  contextFormat(),
  winston.format.colorize(),
  winston.format.printf(({ timestamp, level, message, correlationId, paymentId, ...meta }) => {
    let line = `${timestamp} [${level}]`;
    if (correlationId) line += ` [${correlationId}]`;
    if (paymentId) line += ` [payment:${paymentId}]`;
    line += ` ${message}`;

    // Add remaining metadata
    const metaKeys = Object.keys(meta).filter(
      (k) => !['service', 'timestamp'].includes(k)
    );
    if (metaKeys.length > 0) {
      const metaObj = {};
      metaKeys.forEach((k) => (metaObj[k] = meta[k]));
      line += ` ${JSON.stringify(metaObj)}`;
    }
    return line;
  })
);

/**
 * Production JSON format
 */
const prodFormat = winston.format.combine(
  contextFormat(),
  winston.format.json()
);

const logger = winston.createLogger({
  level: LOG_LEVEL,
  format: NODE_ENV === 'production' ? prodFormat : devFormat,
  transports: [
    new winston.transports.Console(),
  ],
  // Don't exit on uncaught errors
  exitOnError: false,
});

// In production, also log errors to a file
if (NODE_ENV === 'production') {
  logger.add(
    new winston.transports.File({
      filename: path.join('logs', 'error.log'),
      level: 'error',
      maxsize: 10 * 1024 * 1024, // 10MB
      maxFiles: 5,
    })
  );
  logger.add(
    new winston.transports.File({
      filename: path.join('logs', 'combined.log'),
      maxsize: 10 * 1024 * 1024,
      maxFiles: 5,
    })
  );
}

/**
 * Creates a child logger with payment context
 * @param {string} paymentId - Payment ID for log context
 * @param {string} correlationId - Request correlation ID
 * @returns {winston.Logger}
 */
logger.withPaymentContext = function (paymentId, correlationId) {
  return this.child({ paymentId, correlationId });
};

module.exports = logger;
