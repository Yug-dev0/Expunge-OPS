import { describe, it, expect } from 'vitest';
import {
  generateReport,
  generateVerifiableCertificate,
  generateCertificateQrPayload,
  exportCertificateMarkdown,
  exportCertificatePlainText,
} from './index.js';
import {
  calculateShannonEntropy,
  forensicScanText,
  runForensicDeepScan,
} from '../../../apps/api/src/verification-service.js';
import { ReAuditScheduler } from '../../../apps/api/src/re-audit-scheduler.js';

describe('Advanced Report, Verifiable Credentials & Forensic Verification', () => {
  const dummyWorkflow: any = {
    requestId: 'req-test-999',
    customerId: 'CUST-1042',
    status: 'ready',
    state: 'COMPLETED',
    plan: {
      hash: 'b'.repeat(64),
      items: [
        { id: '1', system: 'PostgreSQL', table: 'users', action: 'delete', count: 2, dependencyIds: [] },
        { id: '2', system: 'PostgreSQL', table: 'customers', action: 'redact', count: 1, dependencyIds: [] },
      ],
    },
    blastRadius: { systems: 1, records: 3, deletable: 2, anonymized: 1, retained: 0 },
    events: [
      {
        id: 'e1',
        stage: 'rescan',
        eventHash: 'hash-last-event',
        details: { postgres: true, minio: true, remainingMatches: 0 },
      },
    ],
    executionResults: [
      { actionId: '1', status: 'completed', affectedRecords: 2 },
      { actionId: '2', status: 'completed', affectedRecords: 1 },
    ],
  };

  const report = generateReport(dummyWorkflow);

  describe('W3C Verifiable Erasure Certificate', () => {
    it('generates standard compliant JSON-LD credential with proof', () => {
      const cert = generateVerifiableCertificate(report);
      expect(cert['@context']).toContain('https://www.w3.org/2018/credentials/v1');
      expect(cert.type).toContain('VerifiableCredential');
      expect(cert.credentialSubject.customerId).toBe('CUST-1042');
      expect(cert.credentialSubject.recordsDeleted).toBe(2);
      expect(cert.credentialSubject.recordsAnonymized).toBe(1);
      expect(cert.proof.jws).toContain('eyJ');
    });

    it('generates compact QR code verify payload', () => {
      const cert = generateVerifiableCertificate(report);
      const qr = generateCertificateQrPayload(cert);
      expect(qr.v).toBe(1);
      expect(qr.c).toBe('CUST-1042');
      expect(qr.verifyUrl).toContain('verify.expungeops.dev');
    });

    it('exports formatted Markdown and Plain Text certificates', () => {
      const cert = generateVerifiableCertificate(report);
      const md = exportCertificateMarkdown(cert, report);
      expect(md).toContain('# CERTIFICATE OF STATUTORY DATA ERASURE');
      expect(md).toContain('CUST-1042');

      const text = exportCertificatePlainText(cert, report);
      expect(text).toContain('EXPUNGE-OPS: CERTIFICATE OF STATUTORY ERASURE');
      expect(text).toContain('VERIFIED ZERO');
    });
  });

  describe('Forensic Deep Scan & Entropy', () => {
    it('calculates Shannon entropy of masked vs plaintext strings', () => {
      const lowEntropy = '••••••••';
      const normalText = 'User alice was expunged on Nov 25';
      expect(calculateShannonEntropy(lowEntropy)).toBe(0);
      expect(calculateShannonEntropy(normalText)).toBeGreaterThan(3.0);
    });

    it('detects residual identifiers in sampled text', () => {
      const dirtyText = 'Refund ticket notes: customer alice@example.com requested refund';
      const scan = forensicScanText(dirtyText, ['alice@example.com']);
      expect(scan.detected).toBe(true);
      expect(scan.matchedTerms).toContain('alice@example.com');
    });

    it('runs forensic deep scan report', () => {
      const res = runForensicDeepScan(
        [{ system: 'PostgreSQL', verified: true, remainingMatches: 0, details: '' }],
        ['clean sample text'],
        ['CUST-1042']
      );
      expect(res.verified).toBe(true);
      expect(res.confidenceScore).toBe(100);
    });
  });

  describe('Re-Audit Scheduler', () => {
    it('schedules multi-cadence post-erasure re-audits and records drift', () => {
      const scheduler = new ReAuditScheduler();
      const schedules = scheduler.scheduleStandardCadence('CUST-1042', 'req-1', [30, 60, 90]);
      expect(schedules).toHaveLength(3);

      const audit30 = schedules[0];
      const resultClean = scheduler.recordAuditResult(audit30.scheduleId, 0);
      expect(resultClean.status).toBe('verified_clean');

      const audit60 = schedules[1];
      const resultDrift = scheduler.recordAuditResult(audit60.scheduleId, 2);
      expect(resultDrift.status).toBe('drift_detected');
      expect(resultDrift.driftReport).toContain('CRITICAL COMPLIANCE DRIFT');
    });
  });
});
