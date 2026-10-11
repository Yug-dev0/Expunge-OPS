import { describe, it, expect, beforeEach } from 'vitest';
import {
  LegalHoldRegistry,
  resolvePolicyConflict,
  maskValue,
  calculateRetentionExpiry,
  simulatePolicyEvaluation,
} from './index.js';
import { RetentionRuleRegistry, ruleFor } from './retention-policy.js';

describe('Advanced Policy Engine & Statutory Retention', () => {
  let legalHoldRegistry: LegalHoldRegistry;
  let ruleRegistry: RetentionRuleRegistry;

  beforeEach(() => {
    legalHoldRegistry = new LegalHoldRegistry();
    ruleRegistry = new RetentionRuleRegistry();
  });

  describe('LegalHoldRegistry', () => {
    it('locks resources when a wildcard legal hold is active', () => {
      legalHoldRegistry.addHold({
        id: 'hold-1',
        customerId: 'CUST-1042',
        reason: 'DOJ Antitrust Subpoena',
        statutoryBasis: '18 U.S.C. § 1519',
        scope: ['*'],
        createdAt: new Date().toISOString(),
        active: true,
      });

      const check = legalHoldRegistry.isResourceUnderHold('CUST-1042', 'orders');
      expect(check.underHold).toBe(true);
      expect(check.activeHolds[0].reason).toContain('DOJ Antitrust');

      expect(() => {
        legalHoldRegistry.assertNoLegalHold('CUST-1042', 'orders');
      }).toThrow(/Resource 'orders' is locked under legal hold/);
    });

    it('releases a legal hold properly', () => {
      legalHoldRegistry.addHold({
        id: 'hold-2',
        customerId: 'CUST-2088',
        reason: 'Chargeback dispute',
        statutoryBasis: 'Commercial Code § 4-406',
        scope: ['payments'],
        createdAt: new Date().toISOString(),
        active: true,
      });

      expect(legalHoldRegistry.isResourceUnderHold('CUST-2088', 'payments').underHold).toBe(true);
      const released = legalHoldRegistry.releaseHold('hold-2');
      expect(released).toBe(true);
      expect(legalHoldRegistry.isResourceUnderHold('CUST-2088', 'payments').underHold).toBe(false);
    });
  });

  describe('RetentionRuleRegistry and Custom Predicates', () => {
    it('applies custom rules with dynamic predicate evaluation', () => {
      ruleRegistry.registerRule({
        id: 'vip-override',
        system: 'PostgreSQL',
        resource: 'users',
        label: 'VIP User',
        classification: 'retain',
        basis: 'VIP account legal settlement requirement',
        risk: 'high',
        predicate: ctx => ctx.tags?.includes('vip') ?? false,
      });

      const standard = ruleRegistry.evaluate('PostgreSQL', 'users', { tags: ['regular'] });
      expect(standard.classification).toBe('deletable');

      const vip = ruleRegistry.evaluate('PostgreSQL', 'users', { tags: ['vip'] });
      expect(vip.classification).toBe('retain');
    });

    it('resolves framework-specific statutory rules', () => {
      const hipaa = ruleFor('PostgreSQL', 'health_records', 'HIPAA');
      expect(hipaa.classification).toBe('retain');
      expect(hipaa.basis).toContain('HIPAA');
    });
  });

  describe('Policy Conflict Resolution', () => {
    it('prioritizes legal hold and statutory obligations over consent erasure', () => {
      const candidates = [
        { classification: 'deletable' as const, basis: 'GDPR right to erasure', precedence: 10 },
        { classification: 'retain' as const, basis: 'Tax obligation (7 years)', precedence: 80 },
        { classification: 'retain' as const, basis: 'Federal legal hold', precedence: 100 },
      ];

      const resolution = resolvePolicyConflict(candidates);
      expect(resolution.resolvedClassification).toBe('retain');
      expect(resolution.winningBasis).toBe('Federal legal hold');
      expect(resolution.overridingPrecedence).toBe(100);
    });
  });

  describe('Masking and Anonymization', () => {
    it('masks emails and strings correctly', () => {
      const maskedEmail = maskValue('testuser@example.com', 'redact_character');
      expect(maskedEmail).toBe('t•••••••@example.com');

      const tokenized = maskValue('secret-api-key', 'tokenize', 'salt123');
      expect(String(tokenized)).toMatch(/^TOK_[A-F0-9]{12}$/);

      const pseudonym = maskValue('CUST-1042', 'pseudonymize', 'salt123');
      expect(String(pseudonym)).toMatch(/^ANON-USER-[a-f0-9]{8}$/);
    });
  });

  describe('Retention Expiration Calculator', () => {
    it('calculates remaining days and expiration accurately', () => {
      const pastDate = '2015-01-01T00:00:00Z';
      const refDate = '2026-11-25T00:00:00Z';
      const result = calculateRetentionExpiry(pastDate, '7 years', refDate);
      expect(result.isExpired).toBe(true);
      expect(result.remainingDays).toBe(0);

      const recentDate = '2025-01-01T00:00:00Z';
      const resultRecent = calculateRetentionExpiry(recentDate, '7 years', refDate);
      expect(resultRecent.isExpired).toBe(false);
      expect(resultRecent.remainingDays).toBeGreaterThan(1000);
    });
  });

  describe('Interactive Policy Simulator', () => {
    it('simulates multi-resource policy execution summary', () => {
      const summary = simulatePolicyEvaluation('CUST-1042', [
        { system: 'PostgreSQL', resource: 'users', recordCount: 1 },
        { system: 'PostgreSQL', resource: 'orders', recordCount: 5 },
        { system: 'MinIO', resource: 'customer-uploads', recordCount: 3 },
      ]);

      expect(summary.totalResources).toBe(3);
      expect(summary.totalRecords).toBe(9);
      expect(summary.deletableRecords).toBe(4); // users (1) + customer-uploads (3)
      expect(summary.retainedRecords).toBe(5); // orders (5)
      expect(summary.evaluations).toHaveLength(3);
    });
  });
});
