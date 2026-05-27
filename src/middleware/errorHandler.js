/**
 * Global Error Handler Middleware
 * Catches all errors and returns structured error responses
 */
const logger = require('../utils/logger');
const { AppError } = require('../utils/errors');

/**
 * Converts error to a safe, structured API response
 * @param {Error} err
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} _next
 */
function errorHandler(err, req, res, _next) {
  // Default error properties
  let statusCode = 500;
  let code = 'INTERNAL_ERROR';
  let message = 'An unexpected error occurred';
  let details = undefined;

  if (err instanceof AppError) {
    statusCode = err.statusCode;
    code = err.code;
    message = err.message;
    details = err.details;
  } else if (err.name === 'SyntaxError' && err.status === 400) {
    // JSON parse error from body-parser
    statusCode = 400;
    code = 'INVALID_JSON';
    message = 'Invalid JSON in request body';
  } else if (err.type === 'entity.too.large') {
    statusCode = 413;
    code = 'PAYLOAD_TOO_LARGE';
    message = 'Request body exceeds maximum allowed size';
  }

  // Log the error
  const logData = {
    correlationId: req.correlationId,
    statusCode,
    code,
    method: req.method,
    url: req.originalUrl,
    stack: err.stack,
  };

  if (statusCode >= 500) {
    logger.error(`Unhandled error: ${err.message}`, logData);
  } else {
    logger.warn(`Client error: ${message}`, logData);
  }

  // Build response
  const response = {
    success: false,
    error: {
      code,
      message,
      ...(details && { details }),
      ...(process.env.NODE_ENV === 'development' && {
        stack: err.stack,
      }),
    },
    correlationId: req.correlationId,
    timestamp: new Date().toISOString(),
  };

  res.status(statusCode).json(response);
}

/**
 * 404 Not Found handler
 */
function notFoundHandler(req, res) {
  res.status(404).json({
    success: false,
    error: {
      code: 'NOT_FOUND',
      message: `Route ${req.method} ${req.originalUrl} not found`,
    },
    correlationId: req.correlationId,
    timestamp: new Date().toISOString(),
  });
}

module.exports = { errorHandler, notFoundHandler };
