import { createHmac, randomUUID, randomBytes } from 'node:crypto';

export type WebhookSubscription = {
  id: string;
  url: string;
  secret: string;
  events: string[];
  active: boolean;
  createdAt: string;
};

export type WebhookDeliveryResult = {
  deliveryId: string;
  subscriptionId: string;
  url: string;
  event: string;
  status: 'delivered' | 'failed';
  statusCode?: number;
  durationMs: number;
  error?: string;
  timestamp: string;
};

export class WebhookService {
  private subscriptions: Map<string, WebhookSubscription> = new Map();
  private deliveryHistory: WebhookDeliveryResult[] = [];

  register(url: string, events: string[] = ['*'], secret?: string): WebhookSubscription {
    const sub: WebhookSubscription = {
      id: `sub-${randomUUID().substring(0, 8)}`,
      url,
      secret: secret ?? randomBytes(24).toString('hex'),
      events,
      active: true,
      createdAt: new Date().toISOString(),
    };
    this.subscriptions.set(sub.id, sub);
    return sub;
  }

  unregister(id: string): boolean {
    return this.subscriptions.delete(id);
  }

  getSubscriptions(): WebhookSubscription[] {
    return Array.from(this.subscriptions.values());
  }

  static signPayload(payloadString: string, secret: string, timestamp: number): string {
    const data = `${timestamp}.${payloadString}`;
    const hmac = createHmac('sha256', secret).update(data).digest('hex');
    return `t=${timestamp},v1=${hmac}`;
  }

  static verifySignature(payloadString: string, header: string, secret: string, maxAgeMs = 5 * 60_000): boolean {
    const parts = header.split(',');
    const tPart = parts.find(p => p.startsWith('t='))?.replace('t=', '');
    const v1Part = parts.find(p => p.startsWith('v1='))?.replace('v1=', '');

    if (!tPart || !v1Part) return false;
    const timestamp = parseInt(tPart, 10);
    if (isNaN(timestamp) || Date.now() - timestamp > maxAgeMs) {
      return false; // Expired or invalid timestamp
    }

    const expected = createHmac('sha256', secret).update(`${timestamp}.${payloadString}`).digest('hex');
    return expected === v1Part;
  }

  async dispatch(
    event: string,
    payload: unknown,
    transport?: (url: string, headers: Record<string, string>, body: string) => Promise<{ status: number }>
  ): Promise<WebhookDeliveryResult[]> {
    const payloadStr = JSON.stringify({
      id: randomUUID(),
      event,
      timestamp: new Date().toISOString(),
      data: payload,
    });

    const activeSubs = Array.from(this.subscriptions.values()).filter(
      s => s.active && (s.events.includes('*') || s.events.includes(event))
    );

    const results: WebhookDeliveryResult[] = [];

    for (const sub of activeSubs) {
      const deliveryId = `del-${randomUUID().substring(0, 8)}`;
      const timestamp = Date.now();
      const signature = WebhookService.signPayload(payloadStr, sub.secret, timestamp);
      const headers = {
        'Content-Type': 'application/json',
        'x-expungeops-event': event,
        'x-expungeops-signature': signature,
        'x-expungeops-delivery': deliveryId,
      };

      const start = performance.now();
      try {
        if (transport) {
          const res = await transport(sub.url, headers, payloadStr);
          const durationMs = Math.round((performance.now() - start) * 100) / 100;
          const status = res.status >= 200 && res.status < 300 ? 'delivered' : 'failed';
          const r: WebhookDeliveryResult = {
            deliveryId,
            subscriptionId: sub.id,
            url: sub.url,
            event,
            status,
            statusCode: res.status,
            durationMs,
            timestamp: new Date().toISOString(),
          };
          results.push(r);
          this.deliveryHistory.push(r);
        } else {
          // Default mock successful delivery when no transport is provided
          const durationMs = Math.round((performance.now() - start) * 100) / 100;
          const r: WebhookDeliveryResult = {
            deliveryId,
            subscriptionId: sub.id,
            url: sub.url,
            event,
            status: 'delivered',
            statusCode: 200,
            durationMs,
            timestamp: new Date().toISOString(),
          };
          results.push(r);
          this.deliveryHistory.push(r);
        }
      } catch (err: any) {
        const durationMs = Math.round((performance.now() - start) * 100) / 100;
        const r: WebhookDeliveryResult = {
          deliveryId,
          subscriptionId: sub.id,
          url: sub.url,
          event,
          status: 'failed',
          error: err.message,
          durationMs,
          timestamp: new Date().toISOString(),
        };
        results.push(r);
        this.deliveryHistory.push(r);
      }
    }

    return results;
  }

  getHistory(): WebhookDeliveryResult[] {
    return [...this.deliveryHistory];
  }

  clear(): void {
    this.subscriptions.clear();
    this.deliveryHistory = [];
  }
}

export const globalWebhookService = new WebhookService();

// --- Webhook Dead-Letter Queue (DLQ) & Retry Orchestration ---
export type DeadLetterEntry = {
  id: string;
  subscriptionId: string;
  url: string;
  event: string;
  payloadStr: string;
  attempts: number;
  lastError: string;
  failedAt: string;
  redelivered: boolean;
};

export class WebhookDeadLetterQueue {
  private queue: Map<string, DeadLetterEntry> = new Map();

  enqueue(entry: Omit<DeadLetterEntry, 'id' | 'failedAt' | 'redelivered'>): DeadLetterEntry {
    const id = `dlq-${randomUUID().substring(0, 8)}`;
    const dlqEntry: DeadLetterEntry = {
      ...entry,
      id,
      failedAt: new Date().toISOString(),
      redelivered: false,
    };
    this.queue.set(id, dlqEntry);
    return dlqEntry;
  }

  list(): DeadLetterEntry[] {
    return Array.from(this.queue.values());
  }

  get(id: string): DeadLetterEntry | undefined {
    return this.queue.get(id);
  }

  markRedelivered(id: string): boolean {
    const entry = this.queue.get(id);
    if (!entry) return false;
    entry.redelivered = true;
    return true;
  }

  purge(id: string): boolean {
    return this.queue.delete(id);
  }

  clear(): void {
    this.queue.clear();
  }
}

export const globalWebhookDLQ = new WebhookDeadLetterQueue();

