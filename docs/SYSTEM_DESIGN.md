# System Design Document — Payment Processing System

## 1. Overview

This document describes the system design of a payment processing system that simulates real-world payment gateway behavior. The system handles the complete payment lifecycle including initiation, processing, retry logic, webhook handling, and failure recovery.

## 2. High-Level Architecture

The system follows a **queue-based microservice pattern** with the following key components:

### Component Responsibilities

| Component | Responsibility |
|-----------|---------------|
| **API Layer** | HTTP request handling, validation, rate limiting |
| **Payment Service** | Business logic, state management, audit trail |
| **Queue System** | Asynchronous job processing with retry/backoff |
| **Gateway Simulator** | Simulates external payment provider |
| **Webhook Handler** | Processes async callbacks from gateway |
| **Circuit Breaker** | Resilience pattern for gateway communication |
| **Redis** | Distributed locking, caching, queue backing |
| **PostgreSQL** | Persistent storage with ACID guarantees |

## 3. Payment State Machine

```
     ┌─────────────────────────────────────────────┐
     │              Payment States                  │
     │                                              │
     │   PENDING ────────▶ PROCESSING               │
     │     │  ▲              │     │                 │
     │     │  │(retry)       │     │                 │
     │     │  │         ┌────▼┐  ┌─▼─────┐          │
     │     │  └─────────┤FAIL │  │SUCCESS│          │
     │     │            └──┬──┘  └───┬───┘          │
     │     │               │         │               │
     │   ┌─▼────────┐     │    ┌────▼────┐         │
     │   │CANCELLED │     │    │REFUNDED │         │
     │   └──────────┘     │    └─────────┘         │
     │                    │                         │
     │         ┌──────────▼──┐                     │
     │         │  CANCELLED  │                     │
     │         └─────────────┘                     │
     └─────────────────────────────────────────────┘
```

### State Transition Rules

- **PENDING → PROCESSING**: Payment picked up by worker
- **PENDING → CANCELLED**: User cancels before processing
- **PROCESSING → SUCCESS**: Gateway approves payment
- **PROCESSING → FAILED**: Gateway rejects or times out
- **PROCESSING → PENDING**: Reset for retry (via worker)
- **FAILED → PENDING**: Manual or automatic retry
- **FAILED → CANCELLED**: User cancels failed payment
- **SUCCESS → REFUNDED**: Post-success refund

## 4. Request Flow — Create Payment

```
Client                 API                  Service              Queue               Worker              Gateway
  │                     │                     │                    │                    │                    │
  │── POST /payments ──▶│                     │                    │                    │                    │
  │   (Idempotency-Key) │                     │                    │                    │                    │
  │                     │── rate limit check ─▶│                    │                    │                    │
  │                     │── idempotency chk ──▶│                    │                    │                    │
  │                     │── validate ─────────▶│                    │                    │                    │
  │                     │                     │── create payment ──▶│                    │                    │
  │                     │                     │── add status hist ─▶│                    │                    │
  │                     │                     │── enqueue job ──────▶│                    │                    │
  │◀── 201 Created ────│                     │                    │                    │                    │
  │                     │                     │                    │── dequeue ─────────▶│                    │
  │                     │                     │                    │                    │── acquire lock ───▶│
  │                     │                     │                    │                    │── set PROCESSING ──▶│
  │                     │                     │                    │                    │── circuit breaker ─▶│
  │                     │                     │                    │                    │── call gateway ────▶│
  │                     │                     │                    │                    │◀── response ────────│
  │                     │                     │                    │                    │── update status ───▶│
  │                     │                     │                    │                    │── release lock ────▶│
  │                     │                     │                    │◀── job complete ───│                    │
```

## 5. Retry Strategy

### Exponential Backoff

The system uses exponential backoff with the formula:

```
delay = baseDelay × multiplier^(attempt - 1)
```

With default configuration:
- Base delay: 2000ms
- Multiplier: 4
- Max attempts: 4

| Attempt | Delay | Notes |
|---------|-------|-------|
| 1 | 0ms | Immediate first attempt |
| 2 | 2,000ms | First retry |
| 3 | 8,000ms | Second retry |
| 4 | 32,000ms | Final retry |

### Retryable vs Non-Retryable Errors

| Error Type | Retryable | Reason |
|-----------|-----------|--------|
| Gateway timeout | ✅ | Transient network issue |
| Gateway unavailable | ✅ | Circuit breaker will reset |
| Concurrency conflict | ✅ | Lock will be released |
| PROCESSING_ERROR | ✅ | Gateway internal error |
| BANK_UNAVAILABLE | ✅ | Bank system down temporarily |
| INSUFFICIENT_FUNDS | ❌ | User issue |
| CARD_EXPIRED | ❌ | Permanent card issue |
| FRAUD_SUSPECTED | ❌ | Security block |
| CARD_DECLINED | ❌ | Card issue |

## 6. Concurrency Control

### Distributed Locking with Redis

```
┌──────────┐                    ┌─────────┐
│ Worker 1 │── SET lock NX EX ─▶│  Redis  │── OK (lock acquired)
│          │                    │         │
│ Worker 2 │── SET lock NX EX ─▶│         │── nil (lock denied)
│          │                    │         │
│ Worker 1 │── (process) ──────▶│         │
│          │                    │         │
│ Worker 1 │── DEL lock (Lua) ─▶│         │── released
└──────────┘                    └─────────┘
```

- Lock key: `lock:payment:{paymentId}`
- Lock value: unique `workerId` 
- TTL: 30 seconds (prevents deadlocks)
- Release: Lua script ensures only the owner can release

### Why Lua Script for Release?

```lua
-- Atomic check-and-delete prevents race conditions
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
else
  return 0  -- Lock held by another worker
end
```

## 7. Idempotency Design

### Two-Tier Architecture

```
Request ─── Check Redis ─── HIT? ─── Return cached response
                │
                └── MISS
                     │
              Check PostgreSQL ─── HIT? ─── Cache in Redis + Return
                     │
                     └── MISS
                          │
                   Acquire Redis Lock (SET NX) ─── LOCKED? ─── 409 Conflict
                          │
                          └── OK
                               │
                        Process Request
                               │
                        Cache Response (Redis + DB)
                               │
                        Release Lock
```

### Why Two Tiers?

1. **Redis (L1)**: Fast lookups (~1ms). But volatile — data lost on restart.
2. **PostgreSQL (L2)**: Durable. Guarantees idempotency survives infrastructure failures.

## 8. Circuit Breaker

### State Diagram

```
         success/reset
      ┌────────────────────┐
      │                    │
┌─────▼────┐         ┌────┴─────┐         ┌──────────┐
│  CLOSED  │────────▶│   OPEN   │────────▶│ HALF_OPEN│
│ (normal) │ failure │(blocking)│ timeout │ (testing) │
└──────────┘ ≥ N     └──────────┘         └─────┬────┘
                                                 │
                                            failure → OPEN
                                            N success → CLOSED
```

### Configuration

| Parameter | Default | Description |
|-----------|---------|-------------|
| Failure threshold | 5 | Consecutive failures to trip |
| Timeout | 30s | Time before half-open |
| Half-open requests | 3 | Test requests allowed |

## 9. Webhook Handling

### Scenarios Handled

| Scenario | Strategy |
|----------|----------|
| **Normal callback** | Validate signature → check dedup → validate transition → apply |
| **Duplicate callback** | Return success (already processed) via unique eventId |
| **Early callback** | Payment not yet created → store for later processing |
| **Conflicting state** | Log conflict → store event → keep current state |
| **Invalid signature** | Reject with error |

## 10. Data Model

### Entity Relationship

```
Payment (1) ──── (N) PaymentStatusHistory
Payment (1) ──── (N) WebhookEvent
IdempotencyRecord (standalone)
```

### Key Design Decisions

- **Decimal(12,2)** for amounts — never floating point for money
- **UUID** primary keys — safe for distributed generation
- **Audit trail** — every state change recorded with timestamp and metadata
- **Snake_case** DB columns with Prisma `@map` — follows SQL conventions while keeping JavaScript camelCase

## 11. Scalability Considerations

### Horizontal Scaling

- **API Layer**: Stateless Express servers behind a load balancer
- **Workers**: Multiple BullMQ workers with Redis-based coordination
- **Database**: Read replicas for status queries, primary for writes

### Bottleneck Mitigation

| Bottleneck | Solution |
|-----------|----------|
| Database writes | Batch status updates, connection pooling |
| Redis contention | Key-level sharding, shorter lock TTLs |
| Queue throughput | Worker concurrency tuning, priority queues |
| Gateway rate limits | Circuit breaker + rate limiter coordination |

### Performance Characteristics

- **API Response Time**: <50ms (create payment, enqueue only)
- **Payment Processing**: 100ms–5000ms (depends on gateway simulation)
- **Throughput**: ~10 payments/second per worker (configurable)
- **Concurrency**: 5 parallel jobs per worker instance

## 12. Monitoring & Observability

### Health Check Endpoint

`GET /api/v1/health` returns:
- Server uptime
- Queue metrics (waiting, active, completed, failed)
- Circuit breaker state and metrics
- System version

### Structured Logging

Every log entry includes:
- **correlationId**: End-to-end request tracing
- **paymentId**: Payment-specific context
- **timestamp**: ISO 8601
- **level**: error, warn, info, debug
- **metadata**: Contextual data (attempts, durations, errors)

## 13. Security Measures

1. **Input Validation**: All inputs validated via Joi schemas
2. **Rate Limiting**: Prevents API abuse (100 req/min global, 30/min for payment creation)
3. **Helmet**: Security HTTP headers (X-Frame-Options, CSP, etc.)
4. **Error Sanitization**: Internal details never leaked to clients
5. **HMAC Webhooks**: Signature verification prevents spoofed callbacks
6. **Parameterized Queries**: Prisma ORM prevents SQL injection
7. **Distributed Locks**: Prevents double-spending via race conditions

---

*Designed by Aayush Yadav — ayushyadav8964@gmail.com*
