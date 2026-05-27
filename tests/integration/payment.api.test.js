/**
 * Payment API Integration Tests
 * Tests the full API endpoints using supertest
 *
 * Note: These tests require running PostgreSQL and Redis instances.
 * Run with: docker-compose up -d && npm run test:integration
 */
const request = require('supertest');

// Helper to generate UUIDs inside mock factories
function mockUUID() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

// Mock Prisma
jest.mock('../../src/config/database', () => {
  const payments = new Map();
  const statusHistory = [];
  const idempotencyRecords = new Map();

  const mockUUID = () =>
    'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      const v = c === 'x' ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });

  return {
    getPrismaClient: () => ({
      $connect: jest.fn().mockResolvedValue(undefined),
      $disconnect: jest.fn().mockResolvedValue(undefined),
      $transaction: jest.fn(async (fn) => {
        return fn({
          payment: {
            create: jest.fn(async ({ data }) => {
              const payment = {
                id: mockUUID(),
                ...data,
                createdAt: new Date(),
                updatedAt: new Date(),
                completedAt: null,
                gatewayRef: null,
                attempts: 0,
                lastError: null,
                lockedAt: null,
                lockedBy: null,
              };
              payments.set(payment.id, payment);
              return payment;
            }),
            findUnique: jest.fn(async ({ where }) => {
              return payments.get(where.id) || null;
            }),
            update: jest.fn(async ({ where, data }) => {
              const payment = payments.get(where.id);
              if (payment) {
                Object.assign(payment, data, { updatedAt: new Date() });
              }
              return payment;
            }),
          },
          paymentStatusHistory: {
            create: jest.fn(async ({ data }) => {
              const record = { id: mockUUID(), ...data, createdAt: new Date() };
              statusHistory.push(record);
              return record;
            }),
          },
        });
      }),
      payment: {
        findUnique: jest.fn(async ({ where, include }) => {
          const payment = payments.get(where.id);
          if (payment && include) {
            return {
              ...payment,
              statusHistory: statusHistory.filter((h) => h.paymentId === payment.id),
              webhookEvents: [],
            };
          }
          return payment || null;
        }),
        findMany: jest.fn(async () => []),
        count: jest.fn(async () => 0),
        create: jest.fn(async ({ data }) => {
          const payment = {
            id: mockUUID(),
            ...data,
            createdAt: new Date(),
            updatedAt: new Date(),
          };
          payments.set(payment.id, payment);
          return payment;
        }),
      },
      idempotencyRecord: {
        findUnique: jest.fn(async ({ where }) => {
          return idempotencyRecords.get(where.key) || null;
        }),
        create: jest.fn(async ({ data }) => {
          idempotencyRecords.set(data.key, data);
          return data;
        }),
        delete: jest.fn(async () => {}),
      },
      paymentStatusHistory: {
        create: jest.fn(async ({ data }) => {
          const record = { id: mockUUID(), ...data, createdAt: new Date() };
          statusHistory.push(record);
          return record;
        }),
      },
    }),
    disconnectPrisma: jest.fn(),
  };
});

// Mock Redis
jest.mock('../../src/config/redis', () => {
  const store = new Map();
  return {
    getRedisClient: () => ({
      get: jest.fn(async (key) => store.get(key) || null),
      set: jest.fn(async (key, value) => {
        store.set(key, value);
        return 'OK';
      }),
      setex: jest.fn(async (key, ttl, value) => {
        store.set(key, value);
        return 'OK';
      }),
      del: jest.fn(async (key) => {
        store.delete(key);
        return 1;
      }),
      eval: jest.fn(async () => 1),
      status: 'ready',
    }),
    connectRedis: jest.fn(async () => {}),
    disconnectRedis: jest.fn(async () => {}),
    acquireLock: jest.fn(async () => true),
    releaseLock: jest.fn(async () => true),
    extendLock: jest.fn(async () => true),
  };
});

// Mock Queue
jest.mock('../../src/queues/payment.queue', () => ({
  getPaymentQueue: jest.fn(() => ({
    on: jest.fn(),
  })),
  addPaymentJob: jest.fn(async (paymentId, correlationId) => ({
    jobId: `job-${paymentId}`,
    paymentId,
  })),
  getQueueMetrics: jest.fn(async () => ({
    name: 'payment-processing',
    waiting: 0,
    active: 0,
    completed: 0,
    failed: 0,
    delayed: 0,
    total: 0,
  })),
  closeQueue: jest.fn(),
}));

// Mock Processor
jest.mock('../../src/queues/payment.processor', () => ({
  startWorker: jest.fn(),
  stopWorker: jest.fn(),
  getCircuitBreakerMetrics: jest.fn(() => ({
    name: 'payment-gateway',
    state: 'CLOSED',
    failureCount: 0,
    failureThreshold: 5,
    totalRequests: 0,
    totalSuccesses: 0,
    totalFailures: 0,
    totalRejections: 0,
    lastFailureTime: null,
    nextAttemptTime: null,
    recentStateChanges: [],
  })),
}));

const app = require('../../src/app');

describe('Payment API Integration Tests', () => {
  describe('POST /api/v1/payments', () => {
    it('should create a payment successfully', async () => {
      const response = await request(app)
        .post('/api/v1/payments')
        .set('Idempotency-Key', mockUUID())
        .send({
          amount: 1000.00,
          currency: 'INR',
          merchantId: 'merchant-test-001',
          description: 'Test payment',
          customerEmail: 'test@example.com',
        })
        .expect(201);

      expect(response.body.success).toBe(true);
      expect(response.body.data).toHaveProperty('id');
      expect(response.body.data).toHaveProperty('amount', 1000);
      expect(response.body.data).toHaveProperty('currency', 'INR');
      expect(response.body.data).toHaveProperty('status', 'PENDING');
      expect(response.body.data).toHaveProperty('merchantId', 'merchant-test-001');
      expect(response.body).toHaveProperty('correlationId');
      expect(response.body).toHaveProperty('message');
    });

    it('should return 400 when Idempotency-Key is missing', async () => {
      const response = await request(app)
        .post('/api/v1/payments')
        .send({
          amount: 1000,
          merchantId: 'merchant-test-001',
        })
        .expect(400);

      expect(response.body.success).toBe(false);
      expect(response.body.error.code).toBe('IDEMPOTENCY_KEY_MISSING');
    });

    it('should return 400 for missing required fields', async () => {
      const response = await request(app)
        .post('/api/v1/payments')
        .set('Idempotency-Key', mockUUID())
        .send({})
        .expect(400);

      expect(response.body.success).toBe(false);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
      expect(response.body.error.details).toBeDefined();
    });

    it('should return 400 for negative amount', async () => {
      const response = await request(app)
        .post('/api/v1/payments')
        .set('Idempotency-Key', mockUUID())
        .send({
          amount: -500,
          merchantId: 'merchant-test-001',
        })
        .expect(400);

      expect(response.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('should return 400 for invalid currency', async () => {
      const response = await request(app)
        .post('/api/v1/payments')
        .set('Idempotency-Key', mockUUID())
        .send({
          amount: 100,
          merchantId: 'merchant-test-001',
          currency: 'INVALID',
        })
        .expect(400);

      expect(response.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('should include X-Correlation-ID in response', async () => {
      const response = await request(app)
        .post('/api/v1/payments')
        .set('Idempotency-Key', mockUUID())
        .send({
          amount: 100,
          merchantId: 'merchant-test-001',
        })
        .expect(201);

      expect(response.headers['x-correlation-id']).toBeDefined();
    });

    it('should use client-provided correlation ID', async () => {
      const clientCorrelationId = mockUUID();

      const response = await request(app)
        .post('/api/v1/payments')
        .set('Idempotency-Key', mockUUID())
        .set('X-Correlation-ID', clientCorrelationId)
        .send({
          amount: 100,
          merchantId: 'merchant-test-001',
        })
        .expect(201);

      expect(response.headers['x-correlation-id']).toBe(clientCorrelationId);
    });
  });

  describe('GET /api/v1/payments', () => {
    it('should return paginated payment list', async () => {
      const response = await request(app)
        .get('/api/v1/payments')
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body).toHaveProperty('data');
      expect(response.body).toHaveProperty('pagination');
      expect(response.body.pagination).toHaveProperty('page');
      expect(response.body.pagination).toHaveProperty('limit');
      expect(response.body.pagination).toHaveProperty('total');
      expect(response.body.pagination).toHaveProperty('totalPages');
    });

    it('should accept filter parameters', async () => {
      const response = await request(app)
        .get('/api/v1/payments?status=PENDING&page=1&limit=10&sortBy=amount&sortOrder=asc')
        .expect(200);

      expect(response.body.success).toBe(true);
    });

    it('should reject invalid status filter', async () => {
      await request(app)
        .get('/api/v1/payments?status=INVALID')
        .expect(400);
    });
  });

  describe('GET /api/v1/health', () => {
    it('should return health status', async () => {
      const response = await request(app)
        .get('/api/v1/health')
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data.status).toBe('healthy');
      expect(response.body.data).toHaveProperty('uptime');
      expect(response.body.data).toHaveProperty('timestamp');
      expect(response.body.data).toHaveProperty('queue');
      expect(response.body.data).toHaveProperty('circuitBreaker');
    });
  });

  describe('404 Handler', () => {
    it('should return 404 for unknown routes', async () => {
      const response = await request(app)
        .get('/api/v1/unknown-endpoint')
        .expect(404);

      expect(response.body.success).toBe(false);
      expect(response.body.error.code).toBe('NOT_FOUND');
    });
  });

  describe('POST /api/v1/webhooks/gateway', () => {
    it('should accept valid webhook payload', async () => {
      const response = await request(app)
        .post('/api/v1/webhooks/gateway')
        .send({
          eventId: mockUUID(),
          eventType: 'payment.success',
          paymentId: mockUUID(),
          gatewayRef: 'GW-TEST123',
          status: 'APPROVED',
          signature: 'test-signature',
        })
        .expect(200);

      expect(response.body.success).toBeDefined();
    });

    it('should return 400 for missing required webhook fields', async () => {
      await request(app)
        .post('/api/v1/webhooks/gateway')
        .send({ eventType: 'payment.success' })
        .expect(400);
    });
  });

  describe('Security Headers', () => {
    it('should include security headers', async () => {
      const response = await request(app)
        .get('/api/v1/health');

      // Helmet sets these headers
      expect(response.headers).toHaveProperty('x-content-type-options');
      expect(response.headers).toHaveProperty('x-frame-options');
    });
  });
});
