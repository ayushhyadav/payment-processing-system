/**
 * Centralized application configuration
 * All environment variables are loaded and validated here
 */
require('dotenv').config();

const config = {
  env: process.env.NODE_ENV || 'development',
  port: parseInt(process.env.PORT, 10) || 3000,

  // Database
  database: {
    url: process.env.DATABASE_URL,
  },

  // Redis
  redis: {
    host: process.env.REDIS_HOST || 'localhost',
    port: parseInt(process.env.REDIS_PORT, 10) || 6379,
    password: process.env.REDIS_PASSWORD || undefined,
    maxRetriesPerRequest: null, // Required by BullMQ
  },

  // Payment Processing
  payment: {
    maxRetryAttempts: parseInt(process.env.MAX_RETRY_ATTEMPTS, 10) || 4,
    retryBaseDelayMs: parseInt(process.env.RETRY_BASE_DELAY_MS, 10) || 2000,
    retryMultiplier: parseInt(process.env.RETRY_MULTIPLIER, 10) || 4,
    lockTtlSeconds: parseInt(process.env.PAYMENT_LOCK_TTL_SECONDS, 10) || 30,
  },

  // Circuit Breaker
  circuitBreaker: {
    failureThreshold: parseInt(process.env.CIRCUIT_BREAKER_FAILURE_THRESHOLD, 10) || 5,
    timeoutMs: parseInt(process.env.CIRCUIT_BREAKER_TIMEOUT_MS, 10) || 30000,
    halfOpenRequests: parseInt(process.env.CIRCUIT_BREAKER_HALF_OPEN_REQUESTS, 10) || 3,
  },

  // Rate Limiting
  rateLimit: {
    windowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS, 10) || 60000,
    maxRequests: parseInt(process.env.RATE_LIMIT_MAX_REQUESTS, 10) || 100,
  },

  // Idempotency
  idempotency: {
    keyTtlHours: parseInt(process.env.IDEMPOTENCY_KEY_TTL_HOURS, 10) || 24,
  },

  // Gateway Simulation
  gateway: {
    successRate: parseFloat(process.env.GATEWAY_SUCCESS_RATE) || 0.6,
    failureRate: parseFloat(process.env.GATEWAY_FAILURE_RATE) || 0.2,
    timeoutRate: parseFloat(process.env.GATEWAY_TIMEOUT_RATE) || 0.1,
    delayRate: parseFloat(process.env.GATEWAY_DELAY_RATE) || 0.1,
    minLatencyMs: parseInt(process.env.GATEWAY_MIN_LATENCY_MS, 10) || 100,
    maxLatencyMs: parseInt(process.env.GATEWAY_MAX_LATENCY_MS, 10) || 3000,
    timeoutMs: parseInt(process.env.GATEWAY_TIMEOUT_MS, 10) || 5000,
  },

  // Logging
  logging: {
    level: process.env.LOG_LEVEL || 'info',
  },
};

module.exports = config;
