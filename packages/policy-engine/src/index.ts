import { createHash } from 'node:crypto';
import {type DeletionAction,type WorkflowState, type LegalHold, LegalHoldConflictError} from '../../../packages/shared/src/index.js';

export class LegalHoldRegistry {
  private holds: Map<string, LegalHold> = new Map();

  addHold(hold: LegalHold): void {
    this.holds.set(hold.id, { ...hold, active: true });
  }

  releaseHold(holdId: string): boolean {
    const hold = this.holds.get(holdId);
    if (!hold) return false;
    hold.active = false;
    return true;
  }

  getActiveHoldsForCustomer(customerId: string): LegalHold[] {
    const now = new Date();
    return Array.from(this.holds.values()).filter(h => {
      if (!h.active || h.customerId !== customerId) return false;
      if (h.expiresAt && new Date(h.expiresAt) < now) return false;
      return true;
    });
  }

  isResourceUnderHold(customerId: string, resource: string): { underHold: boolean; activeHolds: LegalHold[] } {
    const customerHolds = this.getActiveHoldsForCustomer(customerId);
    const matching = customerHolds.filter(h => h.scope.includes('*') || h.scope.includes(resource));
    return {
      underHold: matching.length > 0,
      activeHolds: matching,
    };
  }

  assertNoLegalHold(customerId: string, resource: string): void {
    const check = this.isResourceUnderHold(customerId, resource);
    if (check.underHold) {
      const reasons = check.activeHolds.map(h => `${h.reason} (${h.statutoryBasis})`).join(', ');
      throw new LegalHoldConflictError(`Resource '${resource}' is locked under legal hold for ${customerId}: ${reasons}`);
    }
  }

  clear(): void {
    this.holds.clear();
  }
}

export const globalLegalHoldRegistry = new LegalHoldRegistry();

// --- Policy Conflict Resolution & Precedence Matrix ---
export type PolicyCandidate = {
  classification: 'deletable' | 'anonymize' | 'retain';
  basis: string;
  precedence?: number;
};

export type ConflictResolution = {
  resolvedClassification: 'deletable' | 'anonymize' | 'retain';
  winningBasis: string;
  overridingPrecedence: number;
  conflictingRules: PolicyCandidate[];
};

export const DEFAULT_PRECEDENCE: Record<string, number> = {
  legal_hold: 100,
  statutory_tax: 80,
  dispute_lock: 70,
  accounting_obligation: 60,
  contractual_necessity: 50,
  anonymization_anchor: 40,
  consent_erasure: 10,
};

export function resolvePolicyConflict(candidates: PolicyCandidate[]): ConflictResolution {
  if (candidates.length === 0) {
    return {
      resolvedClassification: 'retain',
      winningBasis: 'Default safe fallback (no rules matched)',
      overridingPrecedence: 0,
      conflictingRules: [],
    };
  }

  // Assign precedence based on classification if not explicitly given
  const normalized = candidates.map(c => {
    let prec = c.precedence ?? 0;
    if (prec === 0) {
      if (c.basis.toLowerCase().includes('legal hold')) prec = 100;
      else if (c.basis.toLowerCase().includes('tax') || c.basis.toLowerCase().includes('accounting')) prec = 80;
      else if (c.basis.toLowerCase().includes('financial')) prec = 75;
      else if (c.classification === 'retain') prec = 60;
      else if (c.classification === 'anonymize') prec = 40;
      else prec = 10;
    }
    return { ...c, precedence: prec };
  });

  normalized.sort((a, b) => (b.precedence ?? 0) - (a.precedence ?? 0));
  const winner = normalized[0];

  return {
    resolvedClassification: winner.classification,
    winningBasis: winner.basis,
    overridingPrecedence: winner.precedence ?? 0,
    conflictingRules: normalized,
  };
}


export type PolicyInput={state:WorkflowState;dryRun?:boolean;discoveryComplete:boolean;dependenciesComplete:boolean;planExists:boolean;sandboxPassed:boolean;backupPassed:boolean;blastRadiusCalculated:boolean;policyApproved:boolean;humanApproved:boolean;planHashMatches:boolean;approvalValid:boolean};
export function assertReadyForExecution(i:PolicyInput){const failures:string[]=[];if(i.dryRun)failures.push('dry-run request cannot execute destructive operations');if(i.state!=='APPROVED')failures.push('workflow is not APPROVED');if(!i.discoveryComplete)failures.push('discovery incomplete');if(!i.dependenciesComplete)failures.push('dependency analysis incomplete');if(!i.planExists)failures.push('deletion plan missing');if(!i.sandboxPassed)failures.push('sandbox verification failed');if(!i.backupPassed)failures.push('backup verification failed');if(!i.blastRadiusCalculated)failures.push('blast radius missing');if(!i.policyApproved)failures.push('policy engine has not approved');if(!i.humanApproved)failures.push('human approval missing');if(!i.planHashMatches)failures.push('plan hash mismatch');if(!i.approvalValid)failures.push('approval invalid, expired, or used');if(failures.length)throw new Error(`Execution blocked: ${failures.join('; ')}`);return true;}
export function validateAction(action:DeletionAction){if(!action.selector||/[;']/.test(action.selector))throw new Error('Structured selector required; arbitrary SQL is forbidden');if(action.actionType==='delete'&&!action.reversible&&action.risk==='high'&&!action.verification)throw new Error('High-risk deletion requires verification criteria');return action;}
export type DestructiveExecutionRequest={requestId:string;approvalId:string;planHash:string;authoritativeRequestId:string;authoritativeApprovalId:string;authoritativePlanHash:string};
export function assertDestructiveExecutionRequest(input:DestructiveExecutionRequest){const failures:string[]=[];if(!input.requestId||input.requestId!==input.authoritativeRequestId)failures.push('request ID mismatch');if(!input.approvalId||input.approvalId!==input.authoritativeApprovalId)failures.push('approval ID mismatch');if(!/^[a-f0-9]{64}$/.test(input.planHash)||input.planHash!==input.authoritativePlanHash)failures.push('plan hash mismatch');if(failures.length)throw new Error(`Destructive execution blocked: ${failures.join('; ')}`);return true;}
// --- Field-Level Masking & Anonymization Engine ---
export type MaskingStrategy = 'sha256_hash' | 'redact_character' | 'tokenize' | 'zero_number' | 'nullify' | 'pseudonymize';

export function maskValue(value: unknown, strategy: MaskingStrategy, salt = ''): unknown {
  if (value === null || value === undefined) return value;
  const str = String(value);

  switch (strategy) {
    case 'sha256_hash': {
      return createHash('sha256').update(`${salt}:${str}`).digest('hex');
    }
    case 'redact_character': {
      if (str.includes('@')) {
        const [local, domain] = str.split('@');
        return `${local.charAt(0)}${'•'.repeat(Math.max(1, local.length - 1))}@${domain}`;
      }
      return str.length > 2 ? `${str.charAt(0)}${'•'.repeat(str.length - 2)}${str.slice(-1)}` : '••••';
    }
    case 'tokenize': {
      const hash = createHash('sha256').update(`${salt}:${str}`).digest('hex').substring(0, 12);
      return `TOK_${hash.toUpperCase()}`;
    }
    case 'zero_number': {
      return typeof value === 'number' ? 0 : '0';
    }
    case 'nullify': {
      return null;
    }
    case 'pseudonymize': {
      const hash = createHash('sha256').update(`${salt}:${str}`).digest('hex').substring(0, 8);
      return `ANON-USER-${hash}`;
    }
    default:
      return '[REDACTED]';
  }
}

export function maskRecord(
  record: Record<string, unknown>,
  fieldStrategies: Record<string, MaskingStrategy>,
  salt = ''
): Record<string, unknown> {
  const result: Record<string, unknown> = { ...record };
  for (const [field, strategy] of Object.entries(fieldStrategies)) {
    if (field in result) {
      result[field] = maskValue(result[field], strategy, salt);
    }
  }
  return result;
}

