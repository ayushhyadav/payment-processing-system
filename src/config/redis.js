/**
 * Redis Client Setup
 * Uses real Redis if available, falls back to in-memory implementation.
 * The in-memory fallback supports the same API surface for distributed locking,
 * caching, and queue simulation — making the project runnable without Redis.
 */
const config = require('./index');
const logger = require('../utils/logger');

let redisClient = null;
let usingInMemory = false;

/**
 * In-memory Redis-compatible store
 * Implements the subset of Redis commands used by the application
 */
class InMemoryRedis {
  constructor() {
    this.store = new Map();
    this.expiries = new Map();
    this.status = 'ready';
  }

  async get(key) {
    this._checkExpiry(key);
    return this.store.get(key) || null;
  }

  async set(key, value, ...args) {
    const hasNX = args.indexOf('NX') !== -1;
    const exIdx = args.indexOf('EX');
    const ttl = (exIdx !== -1 && args[exIdx + 1])
      ? parseInt(args[exIdx + 1], 10) * 1000
      : null;

    // NX: only set if key doesn't exist (or is expired)
    if (hasNX) {
      this._checkExpiry(key);
      if (this.store.has(key)) {
        return null; // Key already exists — do NOT set
      }
    }

    this.store.set(key, value);
    if (ttl) {
      this.expiries.set(key, Date.now() + ttl);
    }
    return 'OK';
  }

  async setex(key, ttlSeconds, value) {
    this.store.set(key, value);
    this.expiries.set(key, Date.now() + ttlSeconds * 1000);
    return 'OK';
  }

  async del(key) {
    const existed = this.store.has(key);
    this.store.delete(key);
    this.expiries.delete(key);
    return existed ? 1 : 0;
  }

  async eval(script, numKeys, ...args) {
    // Simulate the Lua lock release script:
    // if GET key == value then DEL key; return 1; else return 0
    const key = args[0];
    const value = args[1];
    if (this.store.get(key) === value) {
      this.store.delete(key);
      this.expiries.delete(key);
      return 1;
    }
    return 0;
  }

  async expire(key, seconds) {
    if (this.store.has(key)) {
      this.expiries.set(key, Date.now() + seconds * 1000);
      return 1;
    }
    return 0;
  }

  async connect() { return this; }
  async quit() { this.store.clear(); this.expiries.clear(); }

  on(event, fn) { /* no-op for event emitter compatibility */ }

  _checkExpiry(key) {
    const expiry = this.expiries.get(key);
    if (expiry && Date.now() > expiry) {
      this.store.delete(key);
      this.expiries.delete(key);
    }
  }
}

/**
 * Creates or returns the singleton Redis client.
 * Falls back to in-memory if Redis is not available.
 * @returns {Redis|InMemoryRedis}
 */
function getRedisClient() {
  if (!redisClient) {
    try {
      const Redis = require('ioredis');
      redisClient = new Redis({
        host: config.redis.host,
        port: config.redis.port,
        password: config.redis.password,
        maxRetriesPerRequest: config.redis.maxRetriesPerRequest,
        retryStrategy: (times) => {
          if (times > 3) {
            logger.warn('Redis unavailable, switching to in-memory fallback');
            redisClient = new InMemoryRedis();
            usingInMemory = true;
            return null;
          }
          return Math.min(times * 200, 2000);
        },
        lazyConnect: true,
        connectTimeout: 5000,
      });

      redisClient.on('connect', () => {
        logger.info('Redis: connected');
      });

      redisClient.on('error', (err) => {
        if (!usingInMemory) {
          logger.warn('Redis: connection error, will use in-memory fallback', {
            error: err.message,
          });
        }
      });
    } catch (err) {
      logger.warn('Redis module not available, using in-memory fallback');
      redisClient = new InMemoryRedis();
      usingInMemory = true;
    }
  }

  return redisClient;
}

/**
 * Connects the Redis client (or initializes in-memory store)
 */
async function connectRedis() {
  const client = getRedisClient();
  if (usingInMemory) {
    logger.info('Using in-memory store (Redis not available)');
    return client;
  }
  try {
    if (client.status === 'wait') {
      await client.connect();
    }
  } catch (err) {
    logger.warn('Redis connection failed, using in-memory fallback', {
      error: err.message,
    });
    redisClient = new InMemoryRedis();
    usingInMemory = true;
  }
  return redisClient;
}

/**
 * Disconnects the Redis client gracefully
 */
async function disconnectRedis() {
  if (redisClient) {
    await redisClient.quit();
    redisClient = null;
    logger.info('Redis/In-memory store: disconnected');
  }
}

/**
 * Acquires a distributed lock using Redis SET NX EX pattern
 * @param {string} lockKey - The lock key
 * @param {string} lockValue - Unique identifier for the lock holder
 * @param {number} ttlSeconds - Lock expiration time in seconds
 * @returns {boolean} Whether the lock was acquired
 */
async function acquireLock(lockKey, lockValue, ttlSeconds) {
  const client = getRedisClient();
  const result = await client.set(lockKey, lockValue, 'EX', ttlSeconds, 'NX');
  return result === 'OK';
}

/**
 * Releases a distributed lock (only if held by the same owner)
 * Uses a Lua script for atomicity
 * @param {string} lockKey - The lock key
 * @param {string} lockValue - The lock holder's identifier
 * @returns {boolean} Whether the lock was released
 */
async function releaseLock(lockKey, lockValue) {
  const client = getRedisClient();
  const result = await client.eval(
    'if redis.call("get",KEYS[1])==ARGV[1] then return redis.call("del",KEYS[1]) else return 0 end',
    1, lockKey, lockValue
  );
  return result === 1;
}

/**
 * Extends the TTL of an existing lock (only if held by the same owner)
 * @param {string} lockKey - The lock key
 * @param {string} lockValue - The lock holder's identifier
 * @param {number} ttlSeconds - New expiration time in seconds
 * @returns {boolean} Whether the lock was extended
 */
async function extendLock(lockKey, lockValue, ttlSeconds) {
  const client = getRedisClient();
  const current = await client.get(lockKey);
  if (current === lockValue) {
    await client.expire(lockKey, ttlSeconds);
    return true;
  }
  return false;
}

/**
 * @returns {boolean} Whether we're using the in-memory fallback
 */
function isUsingInMemory() {
  return usingInMemory;
}

module.exports = {
  getRedisClient,
  connectRedis,
  disconnectRedis,
  acquireLock,
  releaseLock,
  extendLock,
  isUsingInMemory,
  InMemoryRedis,
};
