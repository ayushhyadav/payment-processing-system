/**
 * Express Application Setup
 * Configures middleware, routes, and error handling
 */
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const compression = require('compression');
const swaggerJsdoc = require('swagger-jsdoc');
const swaggerUi = require('swagger-ui-express');

const { correlationMiddleware, requestContextLogger } = require('./middleware/requestLogger');
const { globalRateLimiter } = require('./middleware/rateLimiter');
const { errorHandler, notFoundHandler } = require('./middleware/errorHandler');
const paymentRoutes = require('./routes/payment.routes');
const webhookRoutes = require('./routes/webhook.routes');
const { getQueueMetrics } = require('./queues/payment.queue');
const { getCircuitBreakerMetrics } = require('./queues/payment.processor');
const config = require('./config');

const app = express();

// ── Security Middleware ──────────────────────────────────────────────────────
app.use(helmet());
app.use(cors());

// ── Body Parsing ─────────────────────────────────────────────────────────────
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

// ── Compression ──────────────────────────────────────────────────────────────
app.use(compression());

// ── Correlation ID & Logging ─────────────────────────────────────────────────
app.use(correlationMiddleware);
app.use(requestContextLogger);

// ── Rate Limiting ────────────────────────────────────────────────────────────
app.use(globalRateLimiter);

// ── Swagger API Documentation ────────────────────────────────────────────────
const swaggerOptions = {
  definition: {
    openapi: '3.0.0',
    info: {
      title: 'Payment Processing System API',
      version: '1.0.0',
      description: `
A production-grade payment processing system that simulates real-world payment gateway behavior.

## Features
- **Payment Lifecycle Management**: Initiate, process, retry, and cancel payments
- **Idempotency**: Safe repeated requests via Idempotency-Key header
- **Retry Logic**: Exponential backoff with configurable attempts
- **Concurrency Control**: Distributed locking via Redis
- **Circuit Breaker**: Prevents cascading failures to external gateway
- **Rate Limiting**: Per-IP and per-merchant request limits
- **Webhook Handling**: Asynchronous payment status updates
- **Full Audit Trail**: Every state transition is recorded

## Payment States
\`PENDING\` → \`PROCESSING\` → \`SUCCESS\` / \`FAILED\`

Failed payments can be retried. Pending/Failed payments can be cancelled.
      `,
      contact: {
        name: 'Aayush Yadav',
        email: 'ayushyadav8964@gmail.com',
      },
    },
    servers: [
      {
        url: `http://localhost:${config.port}`,
        description: 'Development server',
      },
    ],
    components: {
      parameters: {
        CorrelationId: {
          in: 'header',
          name: 'X-Correlation-ID',
          schema: { type: 'string', format: 'uuid' },
          description: 'Unique request correlation ID for tracing',
        },
      },
    },
  },
  apis: ['./src/routes/*.js'],
};

const swaggerSpec = swaggerJsdoc(swaggerOptions);
app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec, {
  customCss: '.swagger-ui .topbar { display: none }',
  customSiteTitle: 'Payment Processing System - API Docs',
}));

// ── Health Check ─────────────────────────────────────────────────────────────
/**
 * @swagger
 * /api/v1/health:
 *   get:
 *     summary: Health check
 *     tags: [System]
 *     responses:
 *       200:
 *         description: System is healthy
 */
app.get('/api/v1/health', async (req, res) => {
  try {
    const queueMetrics = await getQueueMetrics();
    const circuitBreakerMetrics = getCircuitBreakerMetrics();

    res.json({
      success: true,
      data: {
        status: 'healthy',
        uptime: process.uptime(),
        timestamp: new Date().toISOString(),
        environment: config.env,
        version: '1.0.0',
        queue: queueMetrics,
        circuitBreaker: circuitBreakerMetrics,
      },
    });
  } catch (error) {
    res.status(503).json({
      success: false,
      data: {
        status: 'degraded',
        error: error.message,
      },
    });
  }
});

// ── API Routes ───────────────────────────────────────────────────────────────
app.use('/api/v1/payments', paymentRoutes);
app.use('/api/v1/webhooks', webhookRoutes);

// ── Error Handling ───────────────────────────────────────────────────────────
app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
