export class MetricsRegistry {
  private requestsTotal = new Map<string, number>();
  private recordsErased = 0;
  private recordsAnonymized = 0;
  private recordsRetained = 0;
  private executionDurationsMs: number[] = [];
  private activeRequests = 0;
  private approvals = { approve: 0, reject: 0 };

  incRequests(status: 'created' | 'completed' | 'failed' | 'rejected' = 'created'): void {
    const current = this.requestsTotal.get(status) ?? 0;
    this.requestsTotal.set(status, current + 1);
  }

  recordRecords(erased: number, anonymized: number, retained: number): void {
    this.recordsErased += erased;
    this.recordsAnonymized += anonymized;
    this.recordsRetained += retained;
  }

  recordExecutionDuration(durationMs: number): void {
    this.executionDurationsMs.push(durationMs);
    if (this.executionDurationsMs.length > 1000) {
      this.executionDurationsMs.shift();
    }
  }

  setActiveRequests(count: number): void {
    this.activeRequests = Math.max(0, count);
  }

  incApproval(decision: 'approve' | 'reject'): void {
    this.approvals[decision]++;
  }

  renderPrometheus(): string {
    const lines: string[] = [
      '# HELP expungeops_requests_total Total number of erasure requests processed',
      '# TYPE expungeops_requests_total counter',
    ];

    for (const [status, count] of this.requestsTotal.entries()) {
      lines.push(`expungeops_requests_total{status="${status}"} ${count}`);
    }
    if (this.requestsTotal.size === 0) {
      lines.push('expungeops_requests_total{status="completed"} 0');
    }

    lines.push(
      '# HELP expungeops_records_erased_total Total customer records deleted',
      '# TYPE expungeops_records_erased_total counter',
      `expungeops_records_erased_total ${this.recordsErased}`,
      '# HELP expungeops_records_anonymized_total Total customer records anonymized or redacted',
      '# TYPE expungeops_records_anonymized_total counter',
      `expungeops_records_anonymized_total ${this.recordsAnonymized}`,
      '# HELP expungeops_records_retained_total Total customer records retained under statutory obligations',
      '# TYPE expungeops_records_retained_total counter',
      `expungeops_records_retained_total ${this.recordsRetained}`,
      '# HELP expungeops_active_requests Current in-flight erasure workflows',
      '# TYPE expungeops_active_requests gauge',
      `expungeops_active_requests ${this.activeRequests}`,
      '# HELP expungeops_approvals_total Operator approval decisions',
      '# TYPE expungeops_approvals_total counter',
      `expungeops_approvals_total{decision="approve"} ${this.approvals.approve}`,
      `expungeops_approvals_total{decision="reject"} ${this.approvals.reject}`
    );

    if (this.executionDurationsMs.length > 0) {
      const sum = this.executionDurationsMs.reduce((a, b) => a + b, 0);
      const avgSeconds = Math.round((sum / this.executionDurationsMs.length / 1000) * 1000) / 1000;
      lines.push(
        '# HELP expungeops_execution_duration_seconds Average duration of destructive executions in seconds',
        '# TYPE expungeops_execution_duration_seconds gauge',
        `expungeops_execution_duration_seconds ${avgSeconds}`
      );
    }

    return lines.join('\n') + '\n';
  }

  reset(): void {
    this.requestsTotal.clear();
    this.recordsErased = 0;
    this.recordsAnonymized = 0;
    this.recordsRetained = 0;
    this.executionDurationsMs = [];
    this.activeRequests = 0;
    this.approvals = { approve: 0, reject: 0 };
  }
}

export const globalMetrics = new MetricsRegistry();
