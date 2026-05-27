/**
 * Rate Limiter Middleware
 * Prevents abuse by limiting requests per IP/merchant
 */
const rateLimit = require('express-rate-limit');
const config = require('../config');
const logger = require('../utils/logger');

/**
 * Global rate limiter for all API endpoints
 */
const globalRateLimiter = rateLimit({
  windowMs: config.rateLimit.windowMs,
  max: config.rateLimit.maxRequests,
  standardHeaders: true, // Return rate limit info in the `RateLimit-*` headers
  legacyHeaders: false,  // Disable the `X-RateLimit-*` headers
  message: {
    success: false,
    error: {
      code: 'RATE_LIMIT_EXCEEDED',
      message: 'Too many requests. Please try again later.',
    },
  },
  handler: (req, res, next, options) => {
    logger.warn('Rate limit exceeded', {
      correlationId: req.correlationId,
      ip: req.ip,
      url: req.originalUrl,
    });
    res.status(429).json(options.message);
  },
  keyGenerator: (req) => {
    // Use merchant ID if available, otherwise fall back to IP
    return req.body?.merchantId || req.ip;
  },
});

/**
 * Stricter rate limiter specifically for payment creation
 * Prevents rapid-fire payment submissions
 */
const paymentCreationLimiter = rateLimit({
  windowMs: 60000, // 1 minute
  max: 30,         // 30 payment creations per minute per merchant/IP
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      code: 'RATE_LIMIT_EXCEEDED',
      message: 'Too many payment requests. Please slow down.',
    },
  },
  handler: (req, res, next, options) => {
    logger.warn('Payment creation rate limit exceeded', {
      correlationId: req.correlationId,
      ip: req.ip,
      merchantId: req.body?.merchantId,
    });
    res.status(429).json(options.message);
  },
  keyGenerator: (req) => {
    return `payment:${req.body?.merchantId || req.ip}`;
  },
});

module.exports = { globalRateLimiter, paymentCreationLimiter };
