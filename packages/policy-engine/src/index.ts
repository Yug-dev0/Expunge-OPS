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
export function assertRescanVerified(results: Array<{system: string; verified?: boolean; remainingMatches?: number}>): boolean {
  const failed = results.filter(r => !r.verified || (r.remainingMatches !== undefined && r.remainingMatches > 0));
  if (failed.length > 0) {
    throw new Error(`Execution blocked: remaining matches detected in ${failed.map(f => `${f.system}=${f.remainingMatches ?? 1}`).join(', ')}`);
  }
  return true;
}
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

// --- Statutory Retention Expiration Calculator ---
export type ExpiryCalculation = {
  expiresAt: string | null;
  isExpired: boolean;
  remainingDays: number | null;
  durationString: string;
};

export function calculateRetentionExpiry(
  createdAtInput: string | Date,
  durationString = '7 years',
  referenceDateInput: string | Date = new Date()
): ExpiryCalculation {
  const createdAt = new Date(createdAtInput);
  const refDate = new Date(referenceDateInput);

  if (isNaN(createdAt.getTime())) {
    throw new Error(`Invalid createdAt timestamp: ${String(createdAtInput)}`);
  }

  const normalized = durationString.trim().toLowerCase();
  if (normalized === 'indefinite' || normalized === 'permanent' || normalized === 'never') {
    return {
      expiresAt: null,
      isExpired: false,
      remainingDays: null,
      durationString,
    };
  }

  const expires = new Date(createdAt.getTime());
  const match = normalized.match(/^(\d+)\s*(year|years|month|months|day|days)$/);

  if (!match) {
    // Default fallback to 7 years
    expires.setFullYear(expires.getFullYear() + 7);
  } else {
    const amount = parseInt(match[1], 10);
    const unit = match[2];
    if (unit.startsWith('year')) {
      expires.setFullYear(expires.getFullYear() + amount);
    } else if (unit.startsWith('month')) {
      expires.setMonth(expires.getMonth() + amount);
    } else if (unit.startsWith('day')) {
      expires.setDate(expires.getDate() + amount);
    }
  }

  const diffMs = expires.getTime() - refDate.getTime();
  const remainingDays = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
  const isExpired = remainingDays <= 0;

  return {
    expiresAt: expires.toISOString(),
    isExpired,
    remainingDays: isExpired ? 0 : remainingDays,
    durationString,
  };
}

export function isRetentionActive(createdAt: string | Date, duration?: string): boolean {
  if (!duration) return false;
  const calc = calculateRetentionExpiry(createdAt, duration);
  return !calc.isExpired;
}

// --- Policy Evaluation Simulator ---
export type ResourceEvaluationRequest = {
  system: 'PostgreSQL' | 'MinIO';
  resource: string;
  recordCount: number;
  createdAt?: string;
};

export type PolicyEvaluationSummary = {
  customerId: string;
  framework: string;
  totalResources: number;
  totalRecords: number;
  deletableRecords: number;
  anonymizeRecords: number;
  retainedRecords: number;
  activeLegalHolds: number;
  evaluations: Array<{
    system: string;
    resource: string;
    classification: 'deletable' | 'anonymize' | 'retain';
    action: 'delete' | 'redact' | 'retain';
    basis: string;
    risk: 'low' | 'medium' | 'high';
    isUnderLegalHold: boolean;
    retentionExpiry?: ExpiryCalculation;
  }>;
};

export function simulatePolicyEvaluation(
  customerId: string,
  resources: ResourceEvaluationRequest[],
  options: {
    framework?: string;
    legalHoldRegistry?: LegalHoldRegistry;
  } = {}
): PolicyEvaluationSummary {
  const registry = options.legalHoldRegistry ?? globalLegalHoldRegistry;
  const holds = registry.getActiveHoldsForCustomer(customerId);

  let deletableRecords = 0;
  let anonymizeRecords = 0;
  let retainedRecords = 0;
  let totalRecords = 0;

  const evaluations = resources.map(res => {
    totalRecords += res.recordCount;
    const holdCheck = registry.isResourceUnderHold(customerId, res.resource);
    let classification: 'deletable' | 'anonymize' | 'retain' = 'deletable';
    let basis = '';
    let risk: 'low' | 'medium' | 'high' = 'medium';

    if (holdCheck.underHold) {
      classification = 'retain';
      basis = `Locked under active legal hold: ${holdCheck.activeHolds.map(h => h.reason).join(', ')}`;
      risk = 'high';
    } else {
      // Evaluate standard statutory rules
      if (['orders', 'payments', 'order_items', 'audit_records'].includes(res.resource)) {
        classification = 'retain';
        basis = 'Tax and accounting statutory record-keeping obligation (7 years)';
        risk = res.resource === 'payments' ? 'high' : 'medium';
      } else if (['customers', 'support_tickets', 'support_messages'].includes(res.resource)) {
        classification = 'anonymize';
        basis = 'Redact personally identifying fields while retaining aggregate integrity';
        risk = 'high';
      } else {
        classification = 'deletable';
        basis = 'GDPR Art. 17 / statutory erasure right (consent withdrawn)';
        risk = res.system === 'MinIO' ? 'high' : 'medium';
      }
    }

    if (classification === 'deletable') deletableRecords += res.recordCount;
    else if (classification === 'anonymize') anonymizeRecords += res.recordCount;
    else retainedRecords += res.recordCount;

    const action: 'delete' | 'redact' | 'retain' =
      classification === 'deletable' ? 'delete' : classification === 'anonymize' ? 'redact' : 'retain';

    const retentionExpiry = res.createdAt ? calculateRetentionExpiry(res.createdAt, '7 years') : undefined;

    return {
      system: res.system,
      resource: res.resource,
      classification,
      action,
      basis,
      risk,
      isUnderLegalHold: holdCheck.underHold,
      retentionExpiry,
    };
  });

  return {
    customerId,
    framework: options.framework ?? 'GDPR',
    totalResources: resources.length,
    totalRecords,
    deletableRecords,
    anonymizeRecords,
    retainedRecords,
    activeLegalHolds: holds.length,
    evaluations,
  };
}



