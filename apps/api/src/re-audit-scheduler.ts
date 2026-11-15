import { randomUUID } from 'node:crypto';

export type ReAuditStatus = 'scheduled' | 'verified_clean' | 'drift_detected';

export type ScheduledReAudit = {
  scheduleId: string;
  customerId: string;
  requestId: string;
  targetCadenceDays: number;
  scheduledFor: string;
  status: ReAuditStatus;
  executedAt?: string;
  residualFound?: number;
  driftReport?: string;
};

export class ReAuditScheduler {
  private schedules: Map<string, ScheduledReAudit> = new Map();

  scheduleStandardCadence(customerId: string, requestId: string, cadences = [30, 60, 90]): ScheduledReAudit[] {
    const created: ScheduledReAudit[] = [];
    const now = Date.now();

    for (const days of cadences) {
      const scheduledFor = new Date(now + days * 24 * 3600 * 1000).toISOString();
      const audit: ScheduledReAudit = {
        scheduleId: `reaudit-${randomUUID().substring(0, 8)}`,
        customerId,
        requestId,
        targetCadenceDays: days,
        scheduledFor,
        status: 'scheduled',
      };
      this.schedules.set(audit.scheduleId, audit);
      created.push(audit);
    }

    return created;
  }

  getPendingAudits(asOf: Date = new Date()): ScheduledReAudit[] {
    return Array.from(this.schedules.values()).filter(
      s => s.status === 'scheduled' && new Date(s.scheduledFor) <= asOf
    );
  }

  recordAuditResult(scheduleId: string, residualCount: number): ScheduledReAudit {
    const audit = this.schedules.get(scheduleId);
    if (!audit) throw new Error(`Re-audit schedule ${scheduleId} not found`);

    audit.executedAt = new Date().toISOString();
    audit.residualFound = residualCount;
    if (residualCount === 0) {
      audit.status = 'verified_clean';
    } else {
      audit.status = 'drift_detected';
      audit.driftReport = `CRITICAL COMPLIANCE DRIFT: ${residualCount} lingering/restored records detected for customer ${audit.customerId} during ${audit.targetCadenceDays}-day post-erasure audit`;
    }

    return audit;
  }

  getAllForCustomer(customerId: string): ScheduledReAudit[] {
    return Array.from(this.schedules.values()).filter(s => s.customerId === customerId);
  }

  clear(): void {
    this.schedules.clear();
  }
}

export const globalReAuditScheduler = new ReAuditScheduler();
