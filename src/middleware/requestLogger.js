/**
 * Request Logger Middleware
 * Attaches correlation ID and provides structured request/response logging
 */
const morgan = require('morgan');
const logger = require('../utils/logger');
const { getCorrelationId } = require('../utils/correlationId');

/**
 * Middleware that attaches a correlation ID to every request
 */
function correlationMiddleware(req, res, next) {
  const correlationId = getCorrelationId(req);
  req.correlationId = correlationId;
  res.setHeader('X-Correlation-ID', correlationId);
  next();
}

/**
 * Morgan stream that writes to Winston logger
 */
const morganStream = {
  write: (message) => {
    logger.info(message.trim());
  },
};

/**
 * Morgan HTTP request logger
 */
const httpLogger = morgan(
  ':method :url :status :res[content-length] - :response-time ms',
  { stream: morganStream }
);

/**
 * Middleware that logs detailed request info with correlation context
 */
function requestContextLogger(req, res, next) {
  const startTime = Date.now();

  // Log request
  logger.info('Incoming request', {
    correlationId: req.correlationId,
    method: req.method,
    url: req.originalUrl,
    ip: req.ip,
    userAgent: req.get('user-agent'),
  });

  // Log response on finish
  const originalEnd = res.end;
  res.end = function (...args) {
    const duration = Date.now() - startTime;
    logger.info('Request completed', {
      correlationId: req.correlationId,
      method: req.method,
      url: req.originalUrl,
      statusCode: res.statusCode,
      duration: `${duration}ms`,
    });
    originalEnd.apply(res, args);
  };

  next();
}

module.exports = {
  correlationMiddleware,
  httpLogger,
  requestContextLogger,
};
