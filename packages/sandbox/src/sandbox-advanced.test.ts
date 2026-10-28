import { describe, it, expect } from 'vitest';
import {
  predictConstraintViolations,
  profileSimulation,
  simulatePartialFailure,
  generateSyntheticFixture,
  computeRehearsalTelemetry,
} from './index.js';
import type { DeletionAction } from '../../../packages/shared/src/index.js';

describe('Advanced Sandbox Rehearsal & Dry-Run Simulator', () => {
  const sampleActions: DeletionAction[] = [
    {
      id: 'act-1',
      system: 'PostgreSQL',
      resource: 'orders',
      actionType: 'delete',
      selector: 'customer_id = $1',
      reason: 'erasure',
      recordCount: 5,
      reversible: false,
      risk: 'medium',
      dependencies: [],
      verification: 'rescan',
    },
    {
      id: 'act-2',
      system: 'PostgreSQL',
      resource: 'customers',
      actionType: 'anonymize',
      selector: 'UPDATE customers SET full_name = NULL WHERE id = $1',
      reason: 'nullify name',
      recordCount: 1,
      reversible: false,
      risk: 'high',
      dependencies: [],
      verification: 'rescan',
    },
  ];

  describe('Constraint Violation Predictor', () => {
    it('predicts foreign key restrict violation when child table is omitted', () => {
      const constraints = [
        {
          name: 'fk_order_items_orders',
          table: 'order_items',
          column: 'order_id',
          type: 'foreign_key' as const,
          referencesTable: 'orders',
          onCascade: 'restrict' as const,
        },
      ];

      const violations = predictConstraintViolations(sampleActions, constraints);
      expect(violations).toHaveLength(1);
      expect(violations[0].constraintName).toBe('fk_order_items_orders');
      expect(violations[0].severity).toBe('fatal');
    });

    it('predicts NOT NULL violation on nullified column', () => {
      const constraints = [
        {
          name: 'nn_full_name',
          table: 'customers',
          column: 'full_name',
          type: 'not_null' as const,
        },
      ];

      const violations = predictConstraintViolations(sampleActions, constraints);
      expect(violations).toHaveLength(1);
      expect(violations[0].type).toBe('not_null');
    });
  });

  describe('Simulation Profiler', () => {
    it('measures execution duration and calculates throughput', () => {
      const profile = profileSimulation(
        100,
        () => {
          let sum = 0;
          for (let i = 0; i < 10000; i++) sum += i;
        },
        () => {
          let sum = 0;
          for (let i = 0; i < 5000; i++) sum += i;
        }
      );

      expect(profile.executionDurationMs).toBeGreaterThanOrEqual(0);
      expect(profile.rollbackDurationMs).toBeGreaterThanOrEqual(0);
      expect(profile.throughputRowsPerSec).toBeGreaterThan(0);
    });
  });

  describe('Partial Failure Chaos Simulator', () => {
    it('halts on injected failure and cleanly rolls back previous actions', () => {
      const result = simulatePartialFailure(sampleActions, [
        {
          system: 'PostgreSQL',
          failureStage: 'pre_execute',
          errorType: 'network_timeout',
        },
      ]);

      expect(result.aborted).toBe(true);
      expect(result.failedAtAction).toBe('act-1');
      expect(result.recoveryStatus).toBe('fully_recovered');
    });
  });

  describe('Synthetic Fixture Generator', () => {
    it('generates consistent relational customer fixture', () => {
      const fixture = generateSyntheticFixture('CUST-1042');
      expect(fixture.customer.id).toBe('CUST-1042');
      expect(fixture.addresses[0].customer_id).toBe('CUST-1042');
      expect(fixture.orders[0].customer_id).toBe('CUST-1042');
      expect(fixture.orderItems[0].order_id).toBe(fixture.orders[0].id);
      expect(fixture.uploads[0].key).toContain('CUST-1042');
    });
  });

  describe('Rehearsal Telemetry & SLA Estimator', () => {
    it('computes production SLA duration and safe gate timeout', () => {
      const telemetry = computeRehearsalTelemetry(sampleActions, undefined, true);
      expect(telemetry.totalActions).toBe(2);
      expect(telemetry.totalRecords).toBe(6);
      expect(telemetry.confidence).toBe('high');
      expect(telemetry.slaBreachRisk).toBe(false);
      expect(telemetry.recommendedTimeoutSeconds).toBeGreaterThanOrEqual(60);
    });
  });
});
