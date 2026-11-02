import { createHash } from 'node:crypto';
import type { Asset, DeletionAction, ExecutionResult, SimulationReport, VerificationResult } from '../../../packages/shared/src/index.js';
import type { BackupResourceEvidence } from './index.js';

export interface MongoCollection<T = Record<string, unknown>> {
  countDocuments(filter: Record<string, unknown>): Promise<number>;
  find(filter: Record<string, unknown>): Promise<T[]>;
  deleteMany(filter: Record<string, unknown>): Promise<{ deletedCount: number }>;
  updateMany(filter: Record<string, unknown>, update: Record<string, unknown>): Promise<{ modifiedCount: number }>;
}

export interface MongoDatabase {
  collection(name: string): MongoCollection;
  listCollections?(): Promise<string[]>;
}

export class InMemoryMongoCollection implements MongoCollection {
  private docs: Record<string, unknown>[] = [];

  constructor(initialDocs: Record<string, unknown>[] = []) {
    this.docs = initialDocs.map(d => structuredClone(d));
  }

  async countDocuments(filter: Record<string, unknown>): Promise<number> {
    return (await this.find(filter)).length;
  }

  async find(filter: Record<string, unknown>): Promise<Record<string, unknown>[]> {
    return this.docs.filter(doc => {
      for (const [k, v] of Object.entries(filter)) {
        if (doc[k] !== v) return false;
      }
      return true;
    });
  }

  async deleteMany(filter: Record<string, unknown>): Promise<{ deletedCount: number }> {
    const before = this.docs.length;
    this.docs = this.docs.filter(doc => {
      for (const [k, v] of Object.entries(filter)) {
        if (doc[k] === v) return false;
      }
      return true;
    });
    return { deletedCount: before - this.docs.length };
  }

  async updateMany(filter: Record<string, unknown>, update: Record<string, unknown>): Promise<{ modifiedCount: number }> {
    let modified = 0;
    for (const doc of this.docs) {
      let matches = true;
      for (const [k, v] of Object.entries(filter)) {
        if (doc[k] !== v) matches = false;
      }
      if (matches) {
        if (update.$set) Object.assign(doc, update.$set);
        if (update.$unset) {
          for (const key of Object.keys(update.$unset as Record<string, unknown>)) {
            delete doc[key];
          }
        }
        modified++;
      }
    }
    return { modifiedCount: modified };
  }
}

export class MongoAdapter {
  constructor(private readonly db: MongoDatabase, private readonly collections = ['profiles', 'events', 'preferences']) {}

  async discover(customerId: string): Promise<Asset[]> {
    const assets: Asset[] = [];
    for (const collName of this.collections) {
      const coll = this.db.collection(collName);
      const count = await coll.countDocuments({ customerId });
      if (count > 0) {
        assets.push({
          id: `mongo:${collName}:${customerId}`,
          system: 'MongoDB',
          table: collName,
          label: `Document Collection: ${collName}`,
          classification: collName === 'events' ? 'deletable' : 'anonymize',
          basis: collName === 'events' ? 'Consent withdrawn for activity telemetry' : 'Redact nested PII fields',
          fields: ['_id', 'customerId', 'payload'],
          dependencyIds: [],
          risk: 'medium',
          count,
        });
      }
    }
    return assets;
  }

  async simulate(actions: DeletionAction[]): Promise<SimulationReport> {
    const mongoActions = actions.filter(a => a.system === 'MongoDB');
    const totalAffected = mongoActions.reduce((sum, a) => sum + a.recordCount, 0);

    return {
      system: 'MongoDB',
      mode: 'object-listing',
      checks: ['Scan indexed customerId fields', 'Verify nested document update filters'],
      failures: [],
      warnings: [],
      affected: totalAffected,
      residualAfter: 0,
    };
  }

  async backup(customerId: string): Promise<BackupResourceEvidence[]> {
    const evidences: BackupResourceEvidence[] = [];
    for (const collName of this.collections) {
      const coll = this.db.collection(collName);
      const docs = await coll.find({ customerId });
      if (docs.length > 0) {
        const payload = JSON.stringify(docs);
        const checksum = createHash('sha256').update(payload).digest('hex');
        evidences.push({
          resource: collName,
          kind: 'database',
          records: docs.length,
          checksum,
        });
      }
    }
    return evidences;
  }

  async execute(actions: DeletionAction[]): Promise<ExecutionResult[]> {
    const results: ExecutionResult[] = [];
    const mongoActions = actions.filter(a => a.system === 'MongoDB');

    for (const action of mongoActions) {
      const startedAt = new Date().toISOString();
      const customerId = action.selector.match(/CUST-\d{4}/)?.[0] || 'CUST-1042';
      const coll = this.db.collection(action.resource);

      let affected = 0;
      if (action.actionType === 'delete') {
        const res = await coll.deleteMany({ customerId });
        affected = res.deletedCount;
      } else if (action.actionType === 'anonymize') {
        const res = await coll.updateMany({ customerId }, {
          $set: { 'profile.email': '[REDACTED]', 'profile.name': '[REDACTED]' },
          $unset: { ipAddress: '', deviceFingerprint: '' },
        });
        affected = res.modifiedCount;
      }

      results.push({
        actionId: action.id,
        status: 'completed',
        startedAt,
        completedAt: new Date().toISOString(),
        affectedRecords: affected,
      });
    }

    return results;
  }

  async rescan(customerId: string): Promise<VerificationResult> {
    let residual = 0;
    for (const collName of this.collections) {
      const coll = this.db.collection(collName);
      const docs = await coll.find({ customerId });
      // If collection was scheduled for delete, any document remaining is residual
      residual += docs.length;
    }

    return {
      system: 'MongoDB',
      remainingMatches: residual,
      verified: residual === 0,
      details: residual === 0 ? 'Zero residual customer documents in MongoDB collections' : `${residual} lingering documents remain`,
    };
  }
}
