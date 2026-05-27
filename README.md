# Payment Processing System

A production-grade payment processing system built with **Node.js** that simulates real-world payment gateway behavior. Demonstrates strong backend fundamentals, system design thinking, and edge-case handling in distributed systems.

## 🏗️ Architecture

```
┌──────────────┐     ┌─────────────┐     ┌──────────────────┐
│   API Client │────▶│  Express.js │────▶│  Payment Service │
│  (REST API)  │     │  API Layer  │     │  (Business Logic)│
└──────────────┘     └─────────────┘     └────────┬─────────┘
                           │                      │
                    ┌──────┴──────┐          ┌────┴────┐
                    │  Middleware  │          │  BullMQ │
                    │ • Rate Limit│          │  Queue  │
                    │ • Idempotent│          └────┬────┘
                    │ • Validator │               │
                    │ • Logger    │          ┌────┴─────────┐
                    └─────────────┘          │   Worker      │
                                             │ • Lock        │
                                             │ • Process     │
                                             │ • Circuit Brk │
                                             └────┬──────────┘
                                                  │
                    ┌──────────────┐          ┌────┴──────────┐
                    │  PostgreSQL  │◀────────▶│   Gateway     │
                    │  (Payments,  │          │   Simulator   │
                    │   History,   │          │ • Success/Fail│
                    │   Webhooks)  │          │ • Timeout     │
                    └──────────────┘          │ • Webhooks    │
                    ┌──────────────┐          └───────────────┘
                    │    Redis     │
                    │ • Dist. Locks│
                    │ • Idempotency│
                    │ • Queues     │
                    └──────────────┘
```

## ✨ Features

| Feature | Description |
|---------|-------------|
| **Payment Lifecycle** | Full lifecycle: `PENDING → PROCESSING → SUCCESS/FAILED` with retry and cancellation |
| **Idempotency** | Two-tier (Redis + DB) idempotency guard prevents duplicate payments |
| **Retry Logic** | Exponential backoff with configurable attempts via BullMQ |
| **Concurrency Control** | Redis distributed locks prevent parallel processing of the same payment |
| **Circuit Breaker** | 3-state circuit breaker (CLOSED/OPEN/HALF_OPEN) prevents cascading failures |
| **Webhook Handling** | Handles early, duplicate, and conflicting webhook callbacks |
| **Rate Limiting** | Per-IP and per-merchant rate limiting with proper 429 responses |
| **Audit Trail** | Every state transition recorded in `PaymentStatusHistory` |
| **Structured Logging** | Winston + correlation IDs for request tracing |
| **API Documentation** | Swagger/OpenAPI auto-generated docs |
| **Data Consistency** | PostgreSQL ACID transactions, optimistic concurrency checks |
| **Graceful Shutdown** | SIGTERM/SIGINT handlers with ordered resource cleanup |

## 📋 Prerequisites

- **Node.js** 18+ 
- **Docker & Docker Compose** (for PostgreSQL & Redis)
- **npm** 9+

## 🚀 Quick Start

### 1. Clone & Install

```bash
cd payment-processing-system
npm install
```

### 2. Start Infrastructure

```bash
docker-compose up -d
```

This starts:
- **PostgreSQL** on port 5432
- **Redis** on port 6379

### 3. Setup Database

```bash
# Copy environment file
cp .env.example .env

# Run Prisma migrations
npx prisma migrate dev --name init

# Generate Prisma client
npx prisma generate
```

### 4. Start the Server

```bash
# Development mode (with auto-restart)
npm run dev

# Production mode
npm start
```

Server starts at: `http://localhost:3000`

### 5. Explore

- **API Docs**: http://localhost:3000/api-docs
- **Health Check**: http://localhost:3000/api/v1/health

## 📡 API Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| `POST` | `/api/v1/payments` | Create a new payment |
| `GET` | `/api/v1/payments` | List payments (paginated) |
| `GET` | `/api/v1/payments/:id` | Get payment details + history |
| `POST` | `/api/v1/payments/:id/retry` | Retry a failed payment |
| `POST` | `/api/v1/payments/:id/cancel` | Cancel a pending payment |
| `POST` | `/api/v1/webhooks/gateway` | Gateway webhook callback |
| `GET` | `/api/v1/health` | Health check + metrics |
| `GET` | `/api-docs` | Swagger documentation |

## 📝 API Usage Examples

### Create a Payment

```bash
curl -X POST http://localhost:3000/api/v1/payments \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $(uuidgen)" \
  -d '{
    "amount": 1500.00,
    "currency": "INR",
    "merchantId": "merchant-001",
    "description": "Order #12345",
    "customerEmail": "customer@example.com"
  }'
```

**Response:**
```json
{
  "success": true,
  "data": {
    "id": "550e8400-e29b-41d4-a716-446655440000",
    "amount": 1500.00,
    "currency": "INR",
    "status": "PENDING",
    "merchantId": "merchant-001",
    "description": "Order #12345",
    "attempts": 0,
    "maxAttempts": 4,
    "createdAt": "2024-01-15T10:30:00.000Z"
  },
  "message": "Payment initiated and queued for processing",
  "correlationId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890"
}
```

### Check Payment Status

```bash
curl http://localhost:3000/api/v1/payments/550e8400-e29b-41d4-a716-446655440000
```

### List Payments with Filters

```bash
curl "http://localhost:3000/api/v1/payments?status=FAILED&page=1&limit=10&sortBy=createdAt&sortOrder=desc"
```

### Retry a Failed Payment

```bash
curl -X POST http://localhost:3000/api/v1/payments/550e8400-e29b-41d4-a716-446655440000/retry
```

## 🧪 Testing

```bash
# Run all tests
npm test

# Run with coverage report
npm run test:coverage

# Run only unit tests
npm run test:unit

# Run only integration tests
npm run test:integration
```

### Test Coverage

Tests cover:
- ✅ Circuit breaker state machine (all transitions)
- ✅ Payment validators (all edge cases)
- ✅ Error class hierarchy
- ✅ Gateway service (success, failure, webhooks)
- ✅ Constants and state machine
- ✅ API endpoints (create, list, retry, cancel, webhooks)
- ✅ Error handling (404, validation, idempotency)
- ✅ Security headers
- ✅ Rate limiting
- ✅ Correlation ID propagation

## 🏛️ System Design

### Payment State Machine

```
                    ┌──────────┐
                    │  PENDING │◀──────────────────┐
                    └────┬─────┘                    │
                         │                          │
                    ┌────▼──────────┐          (retry)
                    │  PROCESSING   │               │
                    └────┬──────┬───┘               │
                         │      │                   │
                   ┌─────▼─┐  ┌─▼──────┐           │
                   │SUCCESS│  │ FAILED ├────────────┘
                   └───┬───┘  └───┬────┘
                       │          │
                  ┌────▼────┐  ┌──▼────────┐
                  │REFUNDED │  │ CANCELLED │
                  └─────────┘  └───────────┘
```

### Key Design Decisions

1. **Queue-based Processing**: Payments are processed asynchronously via BullMQ, decoupling the API response from gateway latency
2. **Two-tier Idempotency**: Redis for fast lookups + PostgreSQL for durability across Redis restarts
3. **Distributed Locking**: Redis SET NX EX with Lua scripts for atomic lock release
4. **Circuit Breaker**: Prevents thundering herd on gateway failures
5. **Optimistic Concurrency**: Database-level status checks before state transitions
6. **Financial-grade Types**: Decimal(12,2) for monetary amounts — never floating point

### Retry Strategy

| Attempt | Delay | Cumulative |
|---------|-------|------------|
| 1 | 0s | 0s |
| 2 | 2s | 2s |
| 3 | 8s | 10s |
| 4 | 32s | 42s |

Uses exponential backoff with base delay of 2s and multiplier of 4x.

### Failure Scenarios Handled

| Scenario | Handling |
|----------|----------|
| Gateway timeout | Retry with exponential backoff |
| Gateway decline | Mark as FAILED (non-retryable for fraud/expired) |
| Network error | Retry with backoff |
| Duplicate request | Return cached response (idempotency) |
| Concurrent processing | Distributed lock prevents double processing |
| Early webhook | Stored for later processing |
| Duplicate webhook | Deduplication via unique event ID |
| Conflicting webhook | Logged, current state preserved |
| Circuit open | Immediate failure, prevents cascade |

## 📁 Project Structure

```
payment-processing-system/
├── prisma/                     # Database schema & migrations
│   └── schema.prisma
├── src/
│   ├── config/                 # Configuration modules
│   │   ├── index.js           # Centralized config
│   │   ├── database.js        # Prisma client singleton
│   │   └── redis.js           # Redis client + distributed locks
│   ├── middleware/             # Express middleware
│   │   ├── errorHandler.js    # Global error handler
│   │   ├── idempotency.js     # Idempotency guard
│   │   ├── rateLimiter.js     # Rate limiting
│   │   ├── requestLogger.js   # Structured logging
│   │   └── validator.js       # Request validation
│   ├── controllers/           # HTTP request handlers
│   ├── routes/                # API route definitions
│   ├── services/              # Business logic
│   │   ├── payment.service.js # Core payment logic
│   │   ├── gateway.service.js # Gateway simulator
│   │   ├── webhook.service.js # Webhook handler
│   │   └── circuitBreaker.js  # Circuit breaker pattern
│   ├── queues/                # BullMQ queue processing
│   │   ├── payment.queue.js   # Queue definition
│   │   └── payment.processor.js # Worker implementation
│   ├── validators/            # Joi validation schemas
│   ├── utils/                 # Utilities
│   │   ├── logger.js          # Winston logger
│   │   ├── errors.js          # Custom error classes
│   │   ├── constants.js       # Enums & constants
│   │   └── correlationId.js   # Request tracing
│   ├── app.js                 # Express app setup
│   └── server.js              # Entry point
├── tests/
│   ├── unit/                  # Unit tests
│   └── integration/           # API integration tests
├── docs/
│   └── SYSTEM_DESIGN.md       # Detailed system design
├── docker-compose.yml         # PostgreSQL + Redis
├── package.json
└── README.md
```

## ⚙️ Configuration

All configuration is managed via environment variables (`.env` file):

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | 3000 | Server port |
| `DATABASE_URL` | - | PostgreSQL connection string |
| `REDIS_HOST` | localhost | Redis host |
| `MAX_RETRY_ATTEMPTS` | 4 | Maximum retry attempts |
| `RETRY_BASE_DELAY_MS` | 2000 | Base delay for exponential backoff |
| `CIRCUIT_BREAKER_FAILURE_THRESHOLD` | 5 | Failures before circuit opens |
| `CIRCUIT_BREAKER_TIMEOUT_MS` | 30000 | Circuit open timeout |
| `RATE_LIMIT_MAX_REQUESTS` | 100 | Max requests per window |
| `GATEWAY_SUCCESS_RATE` | 0.6 | Simulated gateway success rate |

See `.env.example` for all available options.

## 🛡️ Security

- **Helmet**: HTTP security headers
- **CORS**: Configurable cross-origin policy
- **Rate Limiting**: Per-IP and per-merchant limits
- **Input Validation**: All inputs validated via Joi schemas
- **Error Handling**: Internal details never leaked in production
- **Webhook Signatures**: HMAC-SHA256 verification

## 👤 Author

**Aayush Yadav**  
📧 ayushyadav8964@gmail.com  
📱 +91-8964041017  
🔗 [LinkedIn](https://www.linkedin.com/in/aayush-yadav-208480208)

## 📄 License

MIT
