import { createHash } from 'node:crypto';
import type { Asset, DeletionAction, ExecutionResult, SimulationReport, VerificationResult } from '../../../packages/shared/src/index.js';
import type { BackupResourceEvidence } from './index.js';

export interface RedisClient {
  keys(pattern: string): Promise<string[]>;
  get(key: string): Promise<string | null>;
  del(...keys: string[]): Promise<number>;
  unlink?(...keys: string[]): Promise<number>;
  ping?(): Promise<string>;
}

export class InMemoryRedisClient implements RedisClient {
  private store = new Map<string, string>();

  constructor(initialData: Record<string, string> = {}) {
    for (const [k, v] of Object.entries(initialData)) {
      this.store.set(k, v);
    }
  }

  async keys(pattern: string): Promise<string[]> {
    const regex = new RegExp(`^${pattern.replace(/\*/g, '.*')}$`);
    return Array.from(this.store.keys()).filter(k => regex.test(k));
  }

  async get(key: string): Promise<string | null> {
    return this.store.get(key) ?? null;
  }

  async del(...keys: string[]): Promise<number> {
    let deleted = 0;
    for (const k of keys) {
      if (this.store.delete(k)) deleted++;
    }
    return deleted;
  }

  async unlink(...keys: string[]): Promise<number> {
    return this.del(...keys);
  }

  async ping(): Promise<string> {
    return 'PONG';
  }

  set(key: string, value: string): void {
    this.store.set(key, value);
  }
}

export class RedisAdapter {
  constructor(private readonly redis: RedisClient) {}

  private getPatterns(customerId: string): string[] {
    return [
      `session:${customerId}:*`,
      `cache:user:${customerId}`,
      `cart:${customerId}`,
      `token:${customerId}:*`,
    ];
  }

  async discover(customerId: string): Promise<Asset[]> {
    const patterns = this.getPatterns(customerId);
    const allKeys: string[] = [];
    for (const pat of patterns) {
      const matched = await this.redis.keys(pat);
      allKeys.push(...matched);
    }

    if (allKeys.length === 0) return [];

    return [
      {
        id: `redis:cache:${customerId}`,
        system: 'Redis',
        table: 'ephemeral_cache',
        label: 'Active Sessions & Cache',
        classification: 'deletable',
        basis: 'GDPR Art. 17 immediate session and auth cache invalidation',
        fields: ['key', 'value'],
        dependencyIds: [],
        risk: 'low',
        count: allKeys.length,
        recordIds: allKeys,
      },
    ];
  }

  async simulate(actions: DeletionAction[]): Promise<SimulationReport> {
    const action = actions.find(a => a.system === 'Redis');
    if (!action) {
      return {
        system: 'Redis',
        mode: 'object-listing',
        checks: ['No Redis actions scheduled'],
        failures: [],
        warnings: [],
        affected: 0,
        residualAfter: 0,
      };
    }

    return {
      system: 'Redis',
      mode: 'object-listing',
      checks: ['Scan matching customer cache keys', 'Verify non-blocking UNLINK capability'],
      failures: [],
      warnings: [],
      affected: action.recordCount,
      residualAfter: 0,
    };
  }

  async backup(customerId: string): Promise<BackupResourceEvidence[]> {
    const patterns = this.getPatterns(customerId);
    const snapshot: Record<string, string | null> = {};

    for (const pat of patterns) {
      const keys = await this.redis.keys(pat);
      for (const k of keys) {
        snapshot[k] = await this.redis.get(k);
      }
    }

    const payload = JSON.stringify(snapshot);
    const checksum = createHash('sha256').update(payload).digest('hex');

    return [
      {
        resource: 'ephemeral_cache',
        kind: 'object',
        records: Object.keys(snapshot).length,
        checksum,
      },
    ];
  }

  async execute(actions: DeletionAction[]): Promise<ExecutionResult[]> {
    const results: ExecutionResult[] = [];
    const redisActions = actions.filter(a => a.system === 'Redis');

    for (const action of redisActions) {
      const startedAt = new Date().toISOString();
      const customerId = action.selector.match(/CUST-\d{4}/)?.[0];
      if (!customerId) {
        results.push({
          actionId: action.id,
          status: 'failed',
          startedAt,
          completedAt: new Date().toISOString(),
          affectedRecords: 0,
          error: 'Missing customerId in Redis action selector',
        });
        continue;
      }

      const patterns = this.getPatterns(customerId);
      let purged = 0;
      for (const pat of patterns) {
        const keys = await this.redis.keys(pat);
        if (keys.length > 0) {
          const count = this.redis.unlink ? await this.redis.unlink(...keys) : await this.redis.del(...keys);
          purged += count;
        }
      }

      results.push({
        actionId: action.id,
        status: 'completed',
        startedAt,
        completedAt: new Date().toISOString(),
        affectedRecords: purged,
      });
    }

    return results;
  }

  async rescan(customerId: string): Promise<VerificationResult> {
    const patterns = this.getPatterns(customerId);
    let residual = 0;
    for (const pat of patterns) {
      const keys = await this.redis.keys(pat);
      residual += keys.length;
    }

    return {
      system: 'Redis',
      remainingMatches: residual,
      verified: residual === 0,
      details: residual === 0 ? 'Zero active session or cache keys remain in Redis' : `${residual} lingering keys found`,
    };
  }
}
