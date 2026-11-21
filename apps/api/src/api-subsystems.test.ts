import { describe, it, expect } from 'vitest';
import { WebhookService, WebhookDeadLetterQueue } from './webhook-service.js';
import { MetricsRegistry } from './metrics.js';
import { generateOpenApiSpec } from './openapi.js';

describe('API Subsystems: Webhooks, Metrics & Diagnostics', () => {
  describe('Webhook Service & Signatures', () => {
    it('registers subscribers and signs payloads with timestamped HMAC-SHA256', async () => {
      const svc = new WebhookService();
      const sub = svc.register('https://audit.example.com/events', ['request.completed'], 'test-webhook-secret-key');
      expect(sub.id).toContain('sub-');

      const payload = JSON.stringify({ requestId: 'req-1', customerId: 'CUST-1042' });
      const now = Date.now();
      const signatureHeader = WebhookService.signPayload(payload, 'test-webhook-secret-key', now);
      expect(signatureHeader).toContain('t=');
      expect(signatureHeader).toContain('v1=');

      const isValid = WebhookService.verifySignature(payload, signatureHeader, 'test-webhook-secret-key');
      expect(isValid).toBe(true);

      const isBadKey = WebhookService.verifySignature(payload, signatureHeader, 'wrong-secret');
      expect(isBadKey).toBe(false);
    });

    it('dispatches events and tracks delivery history', async () => {
      const svc = new WebhookService();
      svc.register('https://compliance.internal/hook', ['plan.approved']);

      const results = await svc.dispatch('plan.approved', { planHash: 'abc123456' });
      expect(results).toHaveLength(1);
      expect(results[0].status).toBe('delivered');
      expect(svc.getHistory()).toHaveLength(1);
    });
  });

  describe('Webhook Dead-Letter Queue (DLQ)', () => {
    it('enqueues failed dispatches and supports redelivery tracking', () => {
      const dlq = new WebhookDeadLetterQueue();
      const entry = dlq.enqueue({
        subscriptionId: 'sub-1',
        url: 'https://bad-endpoint.invalid',
        event: 'execution.failed',
        payloadStr: '{"error":"network down"}',
        attempts: 3,
        lastError: 'ETIMEDOUT connection timed out',
      });

      expect(entry.id).toContain('dlq-');
      expect(dlq.list()).toHaveLength(1);

      dlq.markRedelivered(entry.id);
      expect(dlq.get(entry.id)?.redelivered).toBe(true);
    });
  });

  describe('Prometheus Metrics Instrumentation', () => {
    it('records metrics and renders Prometheus text representation', () => {
      const metrics = new MetricsRegistry();
      metrics.incRequests('completed');
      metrics.incRequests('completed');
      metrics.recordRecords(10, 5, 2);
      metrics.recordExecutionDuration(250);
      metrics.setActiveRequests(1);
      metrics.incApproval('approve');

      const output = metrics.renderPrometheus();
      expect(output).toContain('expungeops_requests_total{status="completed"} 2');
      expect(output).toContain('expungeops_records_erased_total 10');
      expect(output).toContain('expungeops_records_anonymized_total 5');
      expect(output).toContain('expungeops_records_retained_total 2');
      expect(output).toContain('expungeops_active_requests 1');
      expect(output).toContain('expungeops_approvals_total{decision="approve"} 1');
    });
  });

  describe('OpenAPI 3.1 Specification', () => {
    it('generates compliant OpenAPI 3.1 document', () => {
      const spec: any = generateOpenApiSpec();
      expect(spec.openapi).toBe('3.1.0');
      expect(spec.info.title).toContain('Expunge-OPS');
      expect(spec.paths['/api/customers']).toBeDefined();
      expect(spec.paths['/api/requests']).toBeDefined();
      expect(spec.paths['/metrics']).toBeDefined();
      expect(spec.paths['/health/ready']).toBeDefined();
    });
  });
});
