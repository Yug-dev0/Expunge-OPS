import { describe, it, expect } from 'vitest';
import {
  RedisAdapter,
  InMemoryRedisClient,
  MongoAdapter,
  InMemoryMongoCollection,
  KafkaTombstoneAdapter,
  InMemoryKafkaProducer,
  PoolHealthMonitor,
  withRetry,
  S3VersioningManager,
  InMemoryS3VersionedClient,
} from './index.js';

describe('Multi-Store Connectors & Resilience Adapters', () => {
  describe('RedisAdapter', () => {
    it('discovers and purges customer cache keys', async () => {
      const client = new InMemoryRedisClient({
        'session:CUST-1042:token': 'jwt_abc',
        'cache:user:CUST-1042': '{"name":"Alice"}',
        'cart:CUST-1042': '{"items":[]}',
        'session:CUST-2088:token': 'jwt_xyz',
      });
      const adapter = new RedisAdapter(client);

      const assets = await adapter.discover('CUST-1042');
      expect(assets).toHaveLength(1);
      expect(assets[0].count).toBe(3);

      const backup = await adapter.backup('CUST-1042');
      expect(backup[0].records).toBe(3);

      const results = await adapter.execute([
        {
          id: 'redis:cache:CUST-1042',
          system: 'Redis',
          resource: 'ephemeral_cache',
          actionType: 'delete',
          selector: 'customer_id = CUST-1042',
          reason: 'erasure',
          recordCount: 3,
          reversible: false,
          risk: 'low',
          dependencies: [],
          verification: 'rescan',
        },
      ]);
      expect(results[0].status).toBe('completed');
      expect(results[0].affectedRecords).toBe(3);

      const rescan = await adapter.rescan('CUST-1042');
      expect(rescan.verified).toBe(true);
      expect(rescan.remainingMatches).toBe(0);

      // Verify other customer key was untouched
      expect(await client.get('session:CUST-2088:token')).toBe('jwt_xyz');
    });
  });

  describe('MongoAdapter', () => {
    it('discovers and deletes/redacts MongoDB documents', async () => {
      const db = {
        collections: {
          profiles: new InMemoryMongoCollection([
            { customerId: 'CUST-1042', profile: { email: 'alice@example.com', name: 'Alice' } },
          ]),
          events: new InMemoryMongoCollection([
            { customerId: 'CUST-1042', event: 'login', ipAddress: '1.2.3.4' },
            { customerId: 'CUST-2088', event: 'login', ipAddress: '5.6.7.8' },
          ]),
          preferences: new InMemoryMongoCollection([]),
        },
        collection(name: string) {
          return (this.collections as any)[name];
        },
      };
      const adapter = new MongoAdapter(db as any);

      const assets = await adapter.discover('CUST-1042');
      expect(assets.length).toBeGreaterThan(0);

      const results = await adapter.execute([
        {
          id: 'mongo:events:CUST-1042',
          system: 'MongoDB',
          resource: 'events',
          actionType: 'delete',
          selector: 'customerId = CUST-1042',
          reason: 'erasure',
          recordCount: 1,
          reversible: false,
          risk: 'medium',
          dependencies: [],
          verification: 'rescan',
        },
      ]);
      expect(results[0].status).toBe('completed');
      expect(results[0].affectedRecords).toBe(1);
    });
  });

  describe('KafkaTombstoneAdapter', () => {
    it('dispatches null tombstones with plan metadata', async () => {
      const producer = new InMemoryKafkaProducer();
      const adapter = new KafkaTombstoneAdapter(producer, ['user-events']);

      const assets = await adapter.discover('CUST-1042');
      expect(assets).toHaveLength(1);

      await adapter.execute([
        {
          id: 'kafka:user-events:CUST-1042',
          system: 'Kafka',
          resource: 'user-events',
          actionType: 'delete',
          selector: 'key = CUST-1042',
          reason: 'log compaction tombstone',
          recordCount: 1,
          reversible: false,
          risk: 'medium',
          dependencies: [],
          verification: 'rescan',
        },
      ]);

      const messages = await producer.getTopicMessages('user-events');
      expect(messages).toHaveLength(1);
      expect(messages[0].key).toBe('CUST-1042');
      expect(messages[0].value).toBeNull();
      expect(messages[0].headers?.['x-expungeops-action']).toBe('tombstone');
    });
  });

  describe('PoolHealthMonitor', () => {
    it('tracks connection utilization and triggers backpressure', () => {
      const monitor = new PoolHealthMonitor(10, 80, 5);
      expect(monitor.canAcquire()).toBe(true);

      // Acquire 8 connections -> 80% utilization
      for (let i = 0; i < 8; i++) monitor.acquire();
      const metrics = monitor.getMetrics();
      expect(metrics.utilizationPercent).toBe(80);
      expect(metrics.isUnderBackpressure).toBe(true);
      expect(metrics.status).toBe('degraded');

      monitor.release();
      expect(monitor.getMetrics().isUnderBackpressure).toBe(false);
    });
  });

  describe('Retry with Exponential Backoff', () => {
    it('retries transient failures and eventually succeeds', async () => {
      let attempts = 0;
      const fn = async () => {
        attempts++;
        if (attempts < 3) throw new Error('ECONNRESET connection reset');
        return 'success';
      };

      const result = await withRetry(fn, { maxAttempts: 4, baseDelayMs: 10, jitter: false });
      expect(result).toBe('success');
      expect(attempts).toBe(3);
    });

    it('does not retry permanent fatal errors', async () => {
      let attempts = 0;
      const fn = async () => {
        attempts++;
        throw new Error('404 Not Found');
      };

      await expect(withRetry(fn, { maxAttempts: 3, baseDelayMs: 10 })).rejects.toThrow('404 Not Found');
      expect(attempts).toBe(1);
    });
  });

  describe('S3VersioningManager', () => {
    it('purges all object versions and delete markers', async () => {
      const client = new InMemoryS3VersionedClient({
        'user-uploads': [
          { key: 'CUST-1042/avatar.png', versionId: 'v1', isLatest: false, isDeleteMarker: false, size: 500, lastModified: '' },
          { key: 'CUST-1042/avatar.png', versionId: 'v2', isLatest: true, isDeleteMarker: false, size: 600, lastModified: '' },
          { key: 'CUST-1042/doc.pdf', versionId: 'v3', isLatest: true, isDeleteMarker: true, size: 0, lastModified: '' },
          { key: 'CUST-9999/avatar.png', versionId: 'v4', isLatest: true, isDeleteMarker: false, size: 400, lastModified: '' },
        ],
      });
      const manager = new S3VersioningManager(client);

      const discovery = await manager.discoverVersions('user-uploads', 'CUST-1042/');
      expect(discovery.versions).toHaveLength(2);
      expect(discovery.deleteMarkers).toHaveLength(1);

      const purged = await manager.purgeAllVersions('user-uploads', 'CUST-1042/');
      expect(purged.purgedVersions).toBe(2);
      expect(purged.purgedDeleteMarkers).toBe(1);

      const verification = await manager.verifyPermanentErasure('user-uploads', 'CUST-1042/');
      expect(verification.clean).toBe(true);
      expect(verification.remainingCount).toBe(0);
    });
  });
});
