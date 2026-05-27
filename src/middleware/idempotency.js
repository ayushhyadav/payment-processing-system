/**
 * Idempotency Middleware
 * Ensures repeated requests with the same Idempotency-Key return cached responses
 * instead of creating duplicate payments
 */
const { getRedisClient } = require('../config/redis');
const { getPrismaClient } = require('../config/database');
const config = require('../config');
const logger = require('../utils/logger');
const { IdempotencyKeyMissingError } = require('../utils/errors');
const { RedisKeys } = require('../utils/constants');

/**
 * Idempotency middleware factory
 * @param {Object} options
 * @param {boolean} options.required - Whether the Idempotency-Key header is required
 * @returns {Function} Express middleware
 */
function idempotencyMiddleware({ required = true } = {}) {
  return async (req, res, next) => {
    const idempotencyKey = req.headers['idempotency-key'];

    // If no key provided
    if (!idempotencyKey) {
      if (required) {
        return next(new IdempotencyKeyMissingError());
      }
      return next();
    }

    // Store the key on the request for later use
    req.idempotencyKey = idempotencyKey;

    try {
      // Step 1: Check Redis cache (fast path)
      const redisClient = getRedisClient();
      const cacheKey = `${RedisKeys.IDEMPOTENCY}${idempotencyKey}`;
      const cached = await redisClient.get(cacheKey);

      if (cached) {
        const parsedResponse = JSON.parse(cached);
        logger.info('Idempotency cache hit (Redis)', {
          correlationId: req.correlationId,
          idempotencyKey,
        });
        return res.status(parsedResponse.statusCode).json(parsedResponse.response);
      }

      // Step 2: Check database (persistent storage)
      const prisma = getPrismaClient();
      const record = await prisma.idempotencyRecord.findUnique({
        where: { key: idempotencyKey },
      });

      if (record) {
        // Check if expired
        if (new Date(record.expiresAt) < new Date()) {
          // Clean up expired record
          await prisma.idempotencyRecord.delete({ where: { key: idempotencyKey } });
          logger.debug('Expired idempotency record cleaned up', {
            correlationId: req.correlationId,
            idempotencyKey,
          });
        } else {
          // Cache in Redis for subsequent hits
          await redisClient.setex(
            cacheKey,
            3600, // 1 hour Redis TTL
            JSON.stringify({ statusCode: record.statusCode, response: record.response })
          );

          logger.info('Idempotency cache hit (DB)', {
            correlationId: req.correlationId,
            idempotencyKey,
          });
          return res.status(record.statusCode).json(record.response);
        }
      }

      // Step 3: Try to acquire the idempotency lock
      // Use Redis SET NX to ensure only one request processes with this key
      const lockKey = `${RedisKeys.IDEMPOTENCY}lock:${idempotencyKey}`;
      const lockAcquired = await redisClient.set(lockKey, '1', 'EX', 60, 'NX');

      if (!lockAcquired) {
        // Another request is currently processing with this key
        logger.warn('Concurrent idempotent request detected', {
          correlationId: req.correlationId,
          idempotencyKey,
        });
        return res.status(409).json({
          success: false,
          error: {
            code: 'IDEMPOTENCY_CONFLICT',
            message: 'A request with this Idempotency-Key is currently being processed',
          },
        });
      }

      // Step 4: Monkey-patch res.json to capture and cache the response
      const originalJson = res.json.bind(res);
      res.json = async function (body) {
        try {
          const responseData = {
            statusCode: res.statusCode,
            response: body,
          };

          // Store in Redis with TTL
          const ttlSeconds = config.idempotency.keyTtlHours * 3600;
          await redisClient.setex(cacheKey, ttlSeconds, JSON.stringify(responseData));

          // Store in database for durability
          await prisma.idempotencyRecord.create({
            data: {
              key: idempotencyKey,
              response: body,
              statusCode: res.statusCode,
              expiresAt: new Date(Date.now() + ttlSeconds * 1000),
            },
          });

          // Release the processing lock
          await redisClient.del(lockKey);

          logger.debug('Idempotency response cached', {
            correlationId: req.correlationId,
            idempotencyKey,
            statusCode: res.statusCode,
          });
        } catch (cacheError) {
          // Don't fail the request if caching fails
          logger.error('Failed to cache idempotency response', {
            correlationId: req.correlationId,
            idempotencyKey,
            error: cacheError.message,
          });
          // Ensure lock is released even on error
          await redisClient.del(lockKey).catch(() => {});
        }

        return originalJson(body);
      };

      next();
    } catch (error) {
      logger.error('Idempotency middleware error', {
        correlationId: req.correlationId,
        idempotencyKey,
        error: error.message,
      });
      // Don't block the request if idempotency check fails
      next();
    }
  };
}

module.exports = { idempotencyMiddleware };
