import {createHash} from 'node:crypto';
import type {DeletionAction, SimulationReport} from '../../../packages/shared/src/index.js';

export type SandboxResult = {id: string; planHash: string; status: 'passed' | 'failed'; tests: string[]; warnings: string[]; failures: string[]; executedAt: string; fixtureHash: string; simulations: SimulationReport[]};

/**
 * Combines static plan checks with simulation reports from each connector. A connector
 * simulation applies the plan to an isolated copy, so its failures are evidence, not guesses.
 */
export function verifyPlanInSandbox(input: {customerId: string; planHash: string; actions: DeletionAction[]; simulations?: SimulationReport[]}): SandboxResult {
  const tests = ['Selectors are parameterized', 'Every action targets only the requested customer', 'Every destructive action has verification criteria'];
  const failures: string[] = [];
  const warnings: string[] = [];
  for (const action of input.actions) {
    if (!action.selector || /[;']/.test(action.selector)) failures.push(`${action.id}: invalid structured selector`);
    if (!action.verification) failures.push(`${action.id}: missing post-action verification`);
    const foreignIds = [...`${action.selector} ${action.id}`.matchAll(/CUST-\d{4}/g)].map(match => match[0]).filter(id => id !== input.customerId);
    if (foreignIds.length) failures.push(`${action.id}: cross-customer target ${[...new Set(foreignIds)].join(', ')}`);
  }
  if (!input.actions.length) warnings.push('Plan contains no actions');
  const simulations = input.simulations ?? [];
  for (const simulation of simulations) {
    tests.push(...simulation.checks.map(check => `${simulation.system}: ${check}`));
    failures.push(...simulation.failures.map(failure => `${simulation.system}: ${failure}`));
    warnings.push(...simulation.warnings.map(warning => `${simulation.system}: ${warning}`));
  }
  if (!simulations.length) warnings.push('No connector simulation was available; only static checks ran');
  const fixtureHash = createHash('sha256').update(JSON.stringify({customerId: input.customerId, actions: input.actions, simulations})).digest('hex');
  return {id: `sandbox-${fixtureHash.slice(0, 12)}`, planHash: input.planHash, status: failures.length ? 'failed' : 'passed', tests, warnings, failures, executedAt: new Date().toISOString(), fixtureHash, simulations};
}

// --- Constraint Violation Predictor & Pre-Execution Schema Validator ---
export type SchemaConstraint = {
  name: string;
  table: string;
  column: string;
  type: 'foreign_key' | 'not_null' | 'check';
  referencesTable?: string;
  onCascade?: 'cascade' | 'restrict' | 'set_null' | 'no_action';
};

export type PredictedViolation = {
  actionId: string;
  table: string;
  constraintName: string;
  type: 'foreign_key' | 'not_null' | 'check';
  reason: string;
  severity: 'fatal' | 'warning';
};

export function predictConstraintViolations(
  actions: DeletionAction[],
  constraints: SchemaConstraint[]
): PredictedViolation[] {
  const violations: PredictedViolation[] = [];
  const deletedTables = new Set(actions.filter(a => a.actionType === 'delete').map(a => a.resource));

  for (const action of actions) {
    if (action.actionType === 'delete') {
      // Find constraints referencing this table from outside
      const foreignKeys = constraints.filter(
        c => c.type === 'foreign_key' && c.referencesTable === action.resource
      );

      for (const fk of foreignKeys) {
        if (!deletedTables.has(fk.table) && (fk.onCascade === 'restrict' || fk.onCascade === 'no_action')) {
          violations.push({
            actionId: action.id,
            table: action.resource,
            constraintName: fk.name,
            type: 'foreign_key',
            reason: `Foreign key constraint '${fk.name}' on '${fk.table}(${fk.column})' restricts deletion of referenced rows in '${action.resource}'`,
            severity: 'fatal',
          });
        }
      }
    } else if (action.actionType === 'anonymize') {
      // Check for NOT NULL violations on redacted fields
      const notNulls = constraints.filter(
        c => c.type === 'not_null' && c.table === action.resource
      );
      for (const nn of notNulls) {
        if (action.selector.includes(nn.column) && action.reason.toLowerCase().includes('nullify')) {
          violations.push({
            actionId: action.id,
            table: action.resource,
            constraintName: nn.name,
            type: 'not_null',
            reason: `Column '${nn.column}' in table '${nn.table}' is NOT NULL and cannot be nullified during anonymization`,
            severity: 'fatal',
          });
        }
      }
    }
  }

  return violations;
}

// --- Rollback Latency & Memory Consumption Profiler ---
export type SimulationProfile = {
  executionDurationMs: number;
  rollbackDurationMs: number;
  totalDurationMs: number;
  heapDeltaBytes: number;
  throughputRowsPerSec: number;
};

export function profileSimulation(
  recordCount: number,
  task: () => void,
  rollbackTask: () => void = () => {}
): SimulationProfile {
  const memBefore = process.memoryUsage().heapUsed;
  const startExec = performance.now();
  task();
  const endExec = performance.now();

  const startRollback = performance.now();
  rollbackTask();
  const endRollback = performance.now();

  const memAfter = process.memoryUsage().heapUsed;
  const executionDurationMs = Math.round((endExec - startExec) * 100) / 100;
  const rollbackDurationMs = Math.round((endRollback - startRollback) * 100) / 100;
  const totalDurationMs = Math.round((executionDurationMs + rollbackDurationMs) * 100) / 100;
  const safeTotalMs = Math.max(1, totalDurationMs);
  const throughputRowsPerSec = Math.round((recordCount / (safeTotalMs / 1000)) * 10) / 10;

  return {
    executionDurationMs,
    rollbackDurationMs,
    totalDurationMs,
    heapDeltaBytes: Math.max(0, memAfter - memBefore),
    throughputRowsPerSec,
  };
}


