export type PoolMetrics = {
  totalCapacity: number;
  activeConnections: number;
  idleConnections: number;
  waitingQueueDepth: number;
  utilizationPercent: number;
  isUnderBackpressure: boolean;
  status: 'healthy' | 'degraded' | 'saturated';
};

export class PoolHealthMonitor {
  private active = 0;
  private waiting = 0;

  constructor(
    private readonly capacity = 20,
    private readonly backpressureThresholdPercent = 85,
    private readonly maxQueueDepth = 50
  ) {}

  canAcquire(): boolean {
    const metrics = this.getMetrics();
    return !metrics.isUnderBackpressure;
  }

  acquire(): boolean {
    if (!this.canAcquire()) {
      this.waiting++;
      return false;
    }
    this.active++;
    if (this.waiting > 0) this.waiting--;
    return true;
  }

  release(): void {
    if (this.active > 0) {
      this.active--;
    }
  }

  recordQueueDrop(): void {
    if (this.waiting > 0) this.waiting--;
  }

  getMetrics(): PoolMetrics {
    const utilizationPercent = Math.min(100, Math.round((this.active / this.capacity) * 100));
    const isUnderBackpressure =
      utilizationPercent >= this.backpressureThresholdPercent || this.waiting >= this.maxQueueDepth;

    const status: 'healthy' | 'degraded' | 'saturated' =
      utilizationPercent >= 95 || this.waiting >= this.maxQueueDepth
        ? 'saturated'
        : utilizationPercent >= this.backpressureThresholdPercent
        ? 'degraded'
        : 'healthy';

    return {
      totalCapacity: this.capacity,
      activeConnections: this.active,
      idleConnections: Math.max(0, this.capacity - this.active),
      waitingQueueDepth: this.waiting,
      utilizationPercent,
      isUnderBackpressure,
      status,
    };
  }

  reset(): void {
    this.active = 0;
    this.waiting = 0;
  }
}
