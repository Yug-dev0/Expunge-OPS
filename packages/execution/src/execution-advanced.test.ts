import { describe, it, expect } from 'vitest';
import {
  TokenBucketRateLimiter,
  TwoPhaseCommitCoordinator,
  generateExecutionDiff,
  SlidingWindowDeduplicationCache,
  ExecutionCircuitBreaker,
} from './index.js';
import type { DeletionAction } from '../../../packages/shared/src/index.js';

describe('Advanced Execution Engine & Safety Boundaries', () => {
  describe('TokenBucketRateLimiter', () => {
    it('allows executions within capacity and blocks on burst limit', () => {
      const limiter = new TokenBucketRateLimiter(2, 2 / 60);
      expect(limiter.tryConsume(1).allowed).toBe(true);
      expect(limiter.tryConsume(1).allowed).toBe(true);

      const denied = limiter.tryConsume(1);
      expect(denied.allowed).toBe(false);
      expect(denied.retryAfterMs).toBeGreaterThan(0);

      expect(() => limiter.consumeOrThrow(1)).toThrow(/rate limit exceeded/);
    });
  });

  describe('TwoPhaseCommitCoordinator (2PC)', () => {
    it('commits all participants when all vote prepared', async () => {
      const log: string[] = [];
      const p1 = {
        id: 'postgres',
        prepare: async () => { log.push('p1_prep'); return true; },
        commit: async () => { log.push('p1_commit'); },
        rollback: async () => { log.push('p1_rollback'); },
      };
      const p2 = {
        id: 'minio',
        prepare: async () => { log.push('p2_prep'); return true; },
        commit: async () => { log.push('p2_commit'); },
        rollback: async () => { log.push('p2_rollback'); },
      };

      const coord = new TwoPhaseCommitCoordinator();
      const res = await coord.coordinate([p1, p2]);
      expect(res.committed).toBe(true);
      expect(log).toEqual(['p1_prep', 'p2_prep', 'p1_commit', 'p2_commit']);
    });

    it('rolls back prepared participants when a subsequent participant aborts', async () => {
      const log: string[] = [];
      const p1 = {
        id: 'postgres',
        prepare: async () => { log.push('p1_prep'); return true; },
        commit: async () => { log.push('p1_commit'); },
        rollback: async () => { log.push('p1_rollback'); },
      };
      const p2 = {
        id: 's3',
        prepare: async () => { log.push('p2_prep'); return false; }, // Aborts!
        commit: async () => { log.push('p2_commit'); },
        rollback: async () => { log.push('p2_rollback'); },
      };

      const coord = new TwoPhaseCommitCoordinator();
      const res = await coord.coordinate([p1, p2]);
      expect(res.committed).toBe(false);
      expect(res.failedParticipants).toContain('s3');
      expect(log).toEqual(['p1_prep', 'p2_prep', 'p1_rollback']);
    });
  });

  describe('Execution Diff Generator', () => {
    it('summarizes deletions, redactions, and line previews', () => {
      const actions: DeletionAction[] = [
        {
          id: 'act-1',
          system: 'PostgreSQL',
          resource: 'users',
          actionType: 'delete',
          selector: 'id = 1',
          reason: 'erasure',
          recordCount: 2,
          reversible: false,
          risk: 'high',
          dependencies: [],
          verification: 'rescan',
        },
        {
          id: 'act-2',
          system: 'PostgreSQL',
          resource: 'customers',
          actionType: 'anonymize',
          selector: 'id = 1',
          reason: 'redact name',
          recordCount: 1,
          reversible: false,
          risk: 'medium',
          dependencies: [],
          verification: 'rescan',
        },
      ];

      const diff = generateExecutionDiff(actions);
      expect(diff.totalActions).toBe(2);
      expect(diff.totalDeletedRecords).toBe(2);
      expect(diff.totalRedactedRecords).toBe(1);
      expect(diff.diffText).toContain('[-] DELETE 2 rows');
      expect(diff.diffText).toContain('[~] REDACT 1 rows');
    });
  });

  describe('SlidingWindowDeduplicationCache', () => {
    it('detects duplicate execution fingerprints within TTL window', () => {
      const cache = new SlidingWindowDeduplicationCache(1000);
      expect(cache.has('op-1')).toBe(false);

      cache.set('op-1');
      expect(cache.has('op-1')).toBe(true);

      cache.delete('op-1');
      expect(cache.has('op-1')).toBe(false);
    });
  });

  describe('ExecutionCircuitBreaker', () => {
    it('trips OPEN after consecutive failures and halts operations', async () => {
      const breaker = new ExecutionCircuitBreaker(2, 5000);

      // Failure 1
      await expect(breaker.execute(async () => { throw new Error('DB timeout'); })).rejects.toThrow();
      expect(breaker.getState()).toBe('CLOSED');

      // Failure 2 -> Trips to OPEN
      await expect(breaker.execute(async () => { throw new Error('DB deadlock'); })).rejects.toThrow();
      expect(breaker.getState()).toBe('OPEN');

      // Subsequent call fails immediately without invoking target
      let actionCalled = false;
      await expect(breaker.execute(async () => { actionCalled = true; })).rejects.toThrow(/circuit breaker is OPEN/);
      expect(actionCalled).toBe(false);

      // Reset
      breaker.reset();
      expect(breaker.getState()).toBe('CLOSED');
    });
  });
});
