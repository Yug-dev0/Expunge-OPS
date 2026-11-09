import {createHash} from 'node:crypto';
import type {DeletionAction, ExecutionResult} from '../../../packages/shared/src/index.js';

export type ExecutionContext = {approved: boolean; planHash: string; currentPlanHash: string; approvalExpiresAt: string; approvalUsed: boolean; demoMode: true; authorizationBoundary?: 'guarded'};

export class ExecutionEngine {
  private completed = new Set<string>();
  /** Runs every guard and returns false when the action already ran under this plan (idempotent replay). */
  authorize(action: DeletionAction, ctx: ExecutionContext): boolean {
    if (ctx.authorizationBoundary !== 'guarded') throw new Error('Guarded authorization boundary required');
    if (!ctx.demoMode) throw new Error('Production execution is disabled in demo mode');
    if (!ctx.approved) throw new Error('Human approval required');
    if (ctx.approvalUsed) throw new Error('Approval has already been used');
    if (Date.parse(ctx.approvalExpiresAt) <= Date.now()) throw new Error('Approval has expired');
    if (ctx.planHash !== ctx.currentPlanHash) throw new Error('Approval plan hash does not match current plan');
    if (!action.selector || /[;']/.test(action.selector)) throw new Error('Structured action selector required');
    const actionKey = createHash('sha256').update(`${ctx.planHash}:${action.id}`).digest('hex');
    if (this.completed.has(actionKey)) return false;
    this.completed.add(actionKey);
    return true;
  }
  execute(action: DeletionAction, ctx: ExecutionContext): ExecutionResult {
    const startedAt = new Date().toISOString();
    if (!this.authorize(action, ctx)) return {actionId: action.id, status: 'skipped', startedAt, completedAt: new Date().toISOString(), affectedRecords: 0};
    return {actionId: action.id, status: 'completed', startedAt, completedAt: new Date().toISOString(), affectedRecords: action.recordCount};
  }
}

export function assertRescanVerified(results: {system: string; remainingMatches: number; verified: boolean}[]) {
  const failures = results.filter(result => !result.verified || result.remainingMatches !== 0);
  if (failures.length) throw new Error(`Post-execution verification failed: ${failures.map(result => `${result.system}=${result.remainingMatches}`).join(', ')}`);
  return true;
}

export class ExecutionLedger {
  private readonly results = new Map<string, ExecutionResult>();
  record(planHash: string, result: ExecutionResult) { const key = createHash('sha256').update(`${planHash}:${result.actionId}`).digest('hex'); if (!this.results.has(key)) this.results.set(key, result); return this.results.get(key)!; }
  all() { return [...this.results.values()]; }
}

// --- Token Bucket Rate Limiter for Destructive Operations ---
export class TokenBucketRateLimiter {
  private tokens: number;
  private lastRefill: number;

  constructor(
    private readonly capacity = 3,
    private readonly refillRatePerSecond = 3 / 60 // 3 tokens per 60s
  ) {
    this.tokens = capacity;
    this.lastRefill = Date.now();
  }

  private refill(): void {
    const now = Date.now();
    const elapsedSeconds = (now - this.lastRefill) / 1000;
    this.tokens = Math.min(this.capacity, this.tokens + elapsedSeconds * this.refillRatePerSecond);
    this.lastRefill = now;
  }

  tryConsume(tokens = 1): { allowed: boolean; remainingTokens: number; retryAfterMs: number } {
    this.refill();
    if (this.tokens >= tokens) {
      this.tokens -= tokens;
      return { allowed: true, remainingTokens: Math.floor(this.tokens), retryAfterMs: 0 };
    }

    const needed = tokens - this.tokens;
    const retryAfterMs = Math.ceil((needed / this.refillRatePerSecond) * 1000);
    return { allowed: false, remainingTokens: Math.floor(this.tokens), retryAfterMs };
  }

  consumeOrThrow(tokens = 1): void {
    const check = this.tryConsume(tokens);
    if (!check.allowed) {
      throw new Error(`Destructive rate limit exceeded. Retry after ${Math.ceil(check.retryAfterMs / 1000)} seconds.`);
    }
  }

  reset(): void {
    this.tokens = this.capacity;
    this.lastRefill = Date.now();
  }
}

// --- Atomic Two-Phase Commit (2PC) Coordinator ---
export interface TwoPhaseParticipant {
  readonly id: string;
  prepare(): Promise<boolean>;
  commit(): Promise<void>;
  rollback(): Promise<void>;
}

export type CoordinationResult = {
  committed: boolean;
  preparedParticipants: string[];
  failedParticipants: string[];
  rolledBackParticipants: string[];
  reason: string;
};

export class TwoPhaseCommitCoordinator {
  async coordinate(participants: TwoPhaseParticipant[]): Promise<CoordinationResult> {
    const prepared: TwoPhaseParticipant[] = [];
    const failed: string[] = [];

    // Phase 1: Prepare
    for (const p of participants) {
      try {
        const canCommit = await p.prepare();
        if (canCommit) {
          prepared.push(p);
        } else {
          failed.push(p.id);
          break;
        }
      } catch (err) {
        failed.push(p.id);
        break;
      }
    }

    const allPrepared = failed.length === 0 && prepared.length === participants.length;

    if (allPrepared) {
      // Phase 2: Commit
      for (const p of prepared) {
        await p.commit();
      }
      return {
        committed: true,
        preparedParticipants: prepared.map(p => p.id),
        failedParticipants: [],
        rolledBackParticipants: [],
        reason: `All ${participants.length} participants successfully committed in 2PC.`,
      };
    } else {
      // Phase 2: Abort & Rollback
      const rolledBack: string[] = [];
      for (const p of prepared.reverse()) {
        try {
          await p.rollback();
          rolledBack.push(p.id);
        } catch {
          // Record best-effort rollback
        }
      }
      return {
        committed: false,
        preparedParticipants: prepared.map(p => p.id),
        failedParticipants: failed,
        rolledBackParticipants: rolledBack,
        reason: `2PC aborted during prepare phase by participant(s): ${failed.join(', ')}. Cleanly rolled back.`,
      };
    }
  }
}

// --- Dry-Run Diff Inspection Engine ---
export type ExecutionDiffEntry = {
  actionId: string;
  system: string;
  resource: string;
  actionType: 'delete' | 'anonymize' | 'retain';
  recordCount: number;
  selector: string;
  diffSummary: string;
};

export type ExecutionDiffSummary = {
  totalActions: number;
  totalDeletedRecords: number;
  totalRedactedRecords: number;
  entries: ExecutionDiffEntry[];
  diffText: string;
};

export function generateExecutionDiff(actions: DeletionAction[]): ExecutionDiffSummary {
  let totalDeleted = 0;
  let totalRedacted = 0;
  const entries: ExecutionDiffEntry[] = [];
  const textLines: string[] = ['--- EXPUNGE-OPS EXECUTION DIFF ---'];

  for (const a of actions) {
    if (a.actionType === 'delete') {
      totalDeleted += a.recordCount;
      textLines.push(`[-] DELETE ${a.recordCount} rows FROM ${a.system}.${a.resource} WHERE (${a.selector})`);
    } else if (a.actionType === 'anonymize') {
      totalRedacted += a.recordCount;
      textLines.push(`[~] REDACT ${a.recordCount} rows IN ${a.system}.${a.resource} (${a.reason})`);
    } else {
      textLines.push(`[=] RETAIN ${a.recordCount} rows IN ${a.system}.${a.resource} (${a.reason})`);
    }

    entries.push({
      actionId: a.id,
      system: a.system,
      resource: a.resource,
      actionType: a.actionType,
      recordCount: a.recordCount,
      selector: a.selector,
      diffSummary: `${a.actionType.toUpperCase()} ${a.recordCount} record(s) on ${a.system}.${a.resource}`,
    });
  }

  textLines.push(`Total impact: -${totalDeleted} deleted, ~${totalRedacted} redacted across ${actions.length} action(s).`);

  return {
    totalActions: actions.length,
    totalDeletedRecords: totalDeleted,
    totalRedactedRecords: totalRedacted,
    entries,
    diffText: textLines.join('\n'),
  };
}

// --- Sliding-Window Idempotency Deduplication Cache ---
export type CacheEntry = {
  key: string;
  expiresAt: number;
  metadata?: Record<string, unknown>;
};

export class SlidingWindowDeduplicationCache {
  private entries = new Map<string, CacheEntry>();

  constructor(private readonly defaultTtlMs = 15 * 60_000) {}

  has(key: string): boolean {
    const entry = this.entries.get(key);
    if (!entry) return false;
    if (Date.now() > entry.expiresAt) {
      this.entries.delete(key);
      return false;
    }
    return true;
  }

  set(key: string, ttlMs = this.defaultTtlMs, metadata?: Record<string, unknown>): void {
    this.entries.set(key, {
      key,
      expiresAt: Date.now() + ttlMs,
      metadata,
    });
  }

  delete(key: string): boolean {
    return this.entries.delete(key);
  }

  cleanup(): number {
    const now = Date.now();
    let purged = 0;
    for (const [key, entry] of this.entries.entries()) {
      if (now > entry.expiresAt) {
        this.entries.delete(key);
        purged++;
      }
    }
    return purged;
  }

  size(): number {
    this.cleanup();
    return this.entries.size;
  }
}

// --- Circuit Breaker Pattern for Anomaly & Failure Spikes ---
export type CircuitBreakerState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

export class ExecutionCircuitBreaker {
  private state: CircuitBreakerState = 'CLOSED';
  private consecutiveFailures = 0;
  private nextAttemptTimestamp = 0;

  constructor(
    private readonly failureThreshold = 3,
    private readonly resetTimeoutMs = 10_000
  ) {}

  getState(): CircuitBreakerState {
    if (this.state === 'OPEN' && Date.now() >= this.nextAttemptTimestamp) {
      this.state = 'HALF_OPEN';
    }
    return this.state;
  }

  recordSuccess(): void {
    this.consecutiveFailures = 0;
    this.state = 'CLOSED';
  }

  recordFailure(): void {
    this.consecutiveFailures++;
    if (this.consecutiveFailures >= this.failureThreshold) {
      this.state = 'OPEN';
      this.nextAttemptTimestamp = Date.now() + this.resetTimeoutMs;
    }
  }

  async execute<T>(actionFn: () => Promise<T>): Promise<T> {
    const currentState = this.getState();
    if (currentState === 'OPEN') {
      const waitSec = Math.ceil((this.nextAttemptTimestamp - Date.now()) / 1000);
      throw new Error(`Execution circuit breaker is OPEN due to ${this.consecutiveFailures} consecutive failures. Halted for ${waitSec}s.`);
    }

    try {
      const result = await actionFn();
      this.recordSuccess();
      return result;
    } catch (err) {
      this.recordFailure();
      throw err;
    }
  }

  reset(): void {
    this.state = 'CLOSED';
    this.consecutiveFailures = 0;
    this.nextAttemptTimestamp = 0;
  }
}





