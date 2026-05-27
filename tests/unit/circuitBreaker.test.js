/**
 * Circuit Breaker Unit Tests
 * Tests the circuit breaker state machine behavior
 */
const { CircuitBreaker, CircuitState } = require('../../src/services/circuitBreaker');

describe('CircuitBreaker', () => {
  let breaker;

  beforeEach(() => {
    breaker = new CircuitBreaker({
      name: 'test-breaker',
      failureThreshold: 3,
      timeoutMs: 1000, // 1 second for faster tests
      halfOpenRequests: 2,
    });
  });

  describe('Initial State', () => {
    it('should start in CLOSED state', () => {
      expect(breaker.state).toBe(CircuitState.CLOSED);
    });

    it('should have zero counters initially', () => {
      const metrics = breaker.getMetrics();
      expect(metrics.totalRequests).toBe(0);
      expect(metrics.totalFailures).toBe(0);
      expect(metrics.totalSuccesses).toBe(0);
      expect(metrics.failureCount).toBe(0);
    });
  });

  describe('CLOSED State', () => {
    it('should execute function successfully', async () => {
      const result = await breaker.execute(async () => 'success');
      expect(result).toBe('success');
      expect(breaker.state).toBe(CircuitState.CLOSED);
    });

    it('should count successes', async () => {
      await breaker.execute(async () => 'ok');
      await breaker.execute(async () => 'ok');
      const metrics = breaker.getMetrics();
      expect(metrics.totalSuccesses).toBe(2);
      expect(metrics.totalRequests).toBe(2);
    });

    it('should count failures', async () => {
      try {
        await breaker.execute(async () => { throw new Error('fail'); });
      } catch (e) { /* expected */ }

      const metrics = breaker.getMetrics();
      expect(metrics.totalFailures).toBe(1);
      expect(metrics.failureCount).toBe(1);
    });

    it('should reset failure count on success', async () => {
      try {
        await breaker.execute(async () => { throw new Error('fail'); });
      } catch (e) { /* expected */ }

      await breaker.execute(async () => 'ok');
      expect(breaker.failureCount).toBe(0);
    });

    it('should stay CLOSED when failures are below threshold', async () => {
      for (let i = 0; i < 2; i++) {
        try {
          await breaker.execute(async () => { throw new Error('fail'); });
        } catch (e) { /* expected */ }
      }
      expect(breaker.state).toBe(CircuitState.CLOSED);
      expect(breaker.failureCount).toBe(2);
    });
  });

  describe('CLOSED → OPEN Transition', () => {
    it('should open circuit after reaching failure threshold', async () => {
      for (let i = 0; i < 3; i++) {
        try {
          await breaker.execute(async () => { throw new Error('fail'); });
        } catch (e) { /* expected */ }
      }

      expect(breaker.state).toBe(CircuitState.OPEN);
    });

    it('should reject requests when OPEN', async () => {
      // Trip the breaker
      for (let i = 0; i < 3; i++) {
        try {
          await breaker.execute(async () => { throw new Error('fail'); });
        } catch (e) { /* expected */ }
      }

      // Next request should be rejected immediately
      await expect(
        breaker.execute(async () => 'should not run')
      ).rejects.toThrow('Payment gateway is currently unavailable');
    });

    it('should track rejections in metrics', async () => {
      for (let i = 0; i < 3; i++) {
        try {
          await breaker.execute(async () => { throw new Error('fail'); });
        } catch (e) { /* expected */ }
      }

      try {
        await breaker.execute(async () => 'nope');
      } catch (e) { /* expected */ }

      const metrics = breaker.getMetrics();
      expect(metrics.totalRejections).toBe(1);
    });
  });

  describe('OPEN → HALF_OPEN Transition', () => {
    it('should transition to HALF_OPEN after timeout', async () => {
      // Trip the breaker
      for (let i = 0; i < 3; i++) {
        try {
          await breaker.execute(async () => { throw new Error('fail'); });
        } catch (e) { /* expected */ }
      }
      expect(breaker.state).toBe(CircuitState.OPEN);

      // Wait for timeout
      await new Promise((resolve) => setTimeout(resolve, 1100));

      // Next request should go through (HALF_OPEN)
      await breaker.execute(async () => 'test');
      expect(breaker.state).toBe(CircuitState.HALF_OPEN);
    });
  });

  describe('HALF_OPEN State', () => {
    beforeEach(async () => {
      // Get into HALF_OPEN state
      for (let i = 0; i < 3; i++) {
        try {
          await breaker.execute(async () => { throw new Error('fail'); });
        } catch (e) { /* expected */ }
      }
      await new Promise((resolve) => setTimeout(resolve, 1100));
    });

    it('should close circuit after enough successes in HALF_OPEN', async () => {
      await breaker.execute(async () => 'ok');
      await breaker.execute(async () => 'ok');
      expect(breaker.state).toBe(CircuitState.CLOSED);
    });

    it('should open circuit immediately on failure in HALF_OPEN', async () => {
      // First half-open request succeeds (transitions state internally)
      await breaker.execute(async () => 'ok');

      // Second half-open request fails
      try {
        await breaker.execute(async () => { throw new Error('fail again'); });
      } catch (e) { /* expected */ }

      expect(breaker.state).toBe(CircuitState.OPEN);
    });
  });

  describe('Metrics', () => {
    it('should return comprehensive metrics', async () => {
      await breaker.execute(async () => 'ok');
      const metrics = breaker.getMetrics();

      expect(metrics).toHaveProperty('name', 'test-breaker');
      expect(metrics).toHaveProperty('state');
      expect(metrics).toHaveProperty('failureCount');
      expect(metrics).toHaveProperty('failureThreshold');
      expect(metrics).toHaveProperty('totalRequests');
      expect(metrics).toHaveProperty('totalSuccesses');
      expect(metrics).toHaveProperty('totalFailures');
      expect(metrics).toHaveProperty('totalRejections');
      expect(metrics).toHaveProperty('recentStateChanges');
    });

    it('should track state changes history', async () => {
      // Trip to OPEN
      for (let i = 0; i < 3; i++) {
        try {
          await breaker.execute(async () => { throw new Error('fail'); });
        } catch (e) { /* expected */ }
      }

      const metrics = breaker.getMetrics();
      expect(metrics.recentStateChanges).toHaveLength(1);
      expect(metrics.recentStateChanges[0].from).toBe(CircuitState.CLOSED);
      expect(metrics.recentStateChanges[0].to).toBe(CircuitState.OPEN);
    });
  });

  describe('Manual Reset', () => {
    it('should reset to CLOSED state', async () => {
      // Trip the breaker
      for (let i = 0; i < 3; i++) {
        try {
          await breaker.execute(async () => { throw new Error('fail'); });
        } catch (e) { /* expected */ }
      }
      expect(breaker.state).toBe(CircuitState.OPEN);

      breaker.reset();
      expect(breaker.state).toBe(CircuitState.CLOSED);
      expect(breaker.failureCount).toBe(0);
    });
  });
});
