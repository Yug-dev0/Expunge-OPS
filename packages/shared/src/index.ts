import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';

export const Stage = z.enum(['intake','discovery','footprint','dependencies','classification','plan','sandbox','backup','blast_radius','policy','approval','execution','rescan','report']);
export type Stage = z.infer<typeof Stage>;
export const WorkflowState = z.enum(['REQUEST_CREATED','DISCOVERING','DISCOVERY_COMPLETE','ANALYZING_DEPENDENCIES','DEPENDENCY_ANALYSIS_COMPLETE','GENERATING_PLAN','PLAN_READY','VERIFYING_IN_SANDBOX','SANDBOX_FAILED','SANDBOX_PASSED','CALCULATING_BLAST_RADIUS','BACKING_UP','READY_FOR_APPROVAL','AWAITING_HUMAN_APPROVAL','APPROVED','REJECTED','EXECUTING','EXECUTION_FAILED','VERIFYING_DELETION','VERIFICATION_FAILED','COMPLETED','ROLLED_BACK']);
export type WorkflowState = z.infer<typeof WorkflowState>;
const transitions:Record<WorkflowState,WorkflowState[]>={REQUEST_CREATED:['DISCOVERING'],DISCOVERING:['DISCOVERY_COMPLETE'],DISCOVERY_COMPLETE:['ANALYZING_DEPENDENCIES'],ANALYZING_DEPENDENCIES:['DEPENDENCY_ANALYSIS_COMPLETE'],DEPENDENCY_ANALYSIS_COMPLETE:['GENERATING_PLAN'],GENERATING_PLAN:['PLAN_READY'],PLAN_READY:['VERIFYING_IN_SANDBOX'],VERIFYING_IN_SANDBOX:['SANDBOX_FAILED','SANDBOX_PASSED'],SANDBOX_FAILED:['ROLLED_BACK'],SANDBOX_PASSED:['CALCULATING_BLAST_RADIUS'],CALCULATING_BLAST_RADIUS:['BACKING_UP'],BACKING_UP:['READY_FOR_APPROVAL'],READY_FOR_APPROVAL:['AWAITING_HUMAN_APPROVAL'],AWAITING_HUMAN_APPROVAL:['APPROVED','REJECTED'],APPROVED:['EXECUTING'],REJECTED:['ROLLED_BACK'],EXECUTING:['EXECUTION_FAILED','VERIFYING_DELETION'],EXECUTION_FAILED:['ROLLED_BACK'],VERIFYING_DELETION:['VERIFICATION_FAILED','COMPLETED'],VERIFICATION_FAILED:['ROLLED_BACK'],COMPLETED:[],ROLLED_BACK:[]};
export const canTransition=(from:WorkflowState,to:WorkflowState)=>transitions[from].includes(to);
export const assertTransition=(from:WorkflowState,to:WorkflowState)=>{if(!canTransition(from,to)) throw new Error(`Invalid workflow transition: ${from} -> ${to}`); return to;};
export const Classification = z.enum(['deletable','anonymize','retain']);
export type Classification = z.infer<typeof Classification>;

// --- Statutory Compliance Frameworks ---
export const ComplianceFramework = z.enum(['GDPR', 'CCPA', 'CPRA', 'LGPD', 'HIPAA', 'PIPEDA']);
export type ComplianceFramework = z.infer<typeof ComplianceFramework>;

export type ComplianceMetadata = {
  framework: ComplianceFramework;
  jurisdiction: string;
  statutoryReference: string;
  maxResponseDays: number;
};

export const COMPLIANCE_REGIMES: Record<ComplianceFramework, ComplianceMetadata> = {
  GDPR: { framework: 'GDPR', jurisdiction: 'EU / EEA', statutoryReference: 'GDPR Art. 17 (Right to Erasure)', maxResponseDays: 30 },
  CCPA: { framework: 'CCPA', jurisdiction: 'California, US', statutoryReference: 'Cal. Civ. Code § 1798.105', maxResponseDays: 45 },
  CPRA: { framework: 'CPRA', jurisdiction: 'California, US', statutoryReference: 'Cal. Civ. Code § 1798.106', maxResponseDays: 45 },
  LGPD: { framework: 'LGPD', jurisdiction: 'Brazil', statutoryReference: 'Lei Geral de Proteção de Dados Art. 18, VI', maxResponseDays: 15 },
  HIPAA: { framework: 'HIPAA', jurisdiction: 'United States', statutoryReference: '45 CFR § 164.526 / Privacy Rule Exemptions', maxResponseDays: 60 },
  PIPEDA: { framework: 'PIPEDA', jurisdiction: 'Canada', statutoryReference: 'PIPEDA Schedule 1, Principle 4.9', maxResponseDays: 30 },
};

export const getComplianceMetadata = (framework: ComplianceFramework): ComplianceMetadata => {
  return COMPLIANCE_REGIMES[framework] ?? COMPLIANCE_REGIMES.GDPR;
};

export type LegalHold = {
  id: string;
  customerId: string;
  reason: string;
  statutoryBasis: string;
  scope: string[];
  createdAt: string;
  expiresAt?: string;
  active: boolean;
};
export const requestSchema = z.object({ customerId:z.string().regex(/^CUST-\d{4}$/), reason:z.string().min(8), requestedBy:z.string().min(1).max(120).default('operator'), scope:z.enum(['customer_personal_data','customer_all_data']).default('customer_personal_data'), createdAt:z.string().datetime().optional(), status:z.enum(['REQUEST_CREATED','DISCOVERING','COMPLETED','REJECTED']).default('REQUEST_CREATED'), dryRun:z.boolean().default(true) });
export type DeletionRequest = z.infer<typeof requestSchema>;
export const workflowResponseSchema=z.object({requestId:z.string().uuid(),customerId:z.string(),dryRun:z.boolean(),stage:Stage,state:WorkflowState.optional(),status:z.enum(['awaiting_approval','ready','executed','blocked']),plan:z.object({hash:z.string().length(64),status:z.string()}),assets:z.array(z.object({id:z.string(),system:z.string(),table:z.string(),label:z.string(),classification:Classification,fields:z.array(z.string()),dependencyIds:z.array(z.string()),risk:z.enum(['low','medium','high']),count:z.number()})),events:z.array(z.unknown()),persistence:z.object({status:z.enum(['pending','persisted','failed']),error:z.string().optional()}).optional()});
export type DataSystem={id:string;name:string;type:'postgresql'|'minio';connectionStatus:'mock'|'connected'|'blocked';capabilities:string[]};
export type Dependency={source:string;target:string;relationshipType:string;constraintType:'foreign_key'|'retention'|'business';required:boolean;risk:'low'|'medium'|'high'};
export type Asset = { id:string; system:string; table:string; label:string; classification:Classification; fields:string[]; dependencyIds:string[]; risk:'low'|'medium'|'high'; count:number; recordIds?:string[]; basis?:string };
export type DeletionAction={id:string;system:string;resource:string;actionType:'delete'|'anonymize'|'retain';selector:string;reason:string;recordCount:number;reversible:boolean;risk:'low'|'medium'|'high';dependencies:string[];verification:string};
export type PlanItem = Asset & { action:string };
export type DeletionPlan = { id:string; requestId:string; customerId:string; createdAt:string; items:PlanItem[]; canonical:string; hash:string; status:'pending_approval'|'approved'|'executed'|'rejected' };
export type SimulationReport={system:string;mode:'dataset-clone'|'transaction-rollback'|'object-listing';checks:string[];failures:string[];warnings:string[];affected:number;residualAfter:number};
export type SandboxVerification={id:string;planHash:string;status:'passed'|'failed';tests:string[];warnings:string[];failures:string[];executedAt:string};
export type Approval={id:string;planHash:string;approvedBy:string;approvedAt:string;expiresAt:string;status:'pending'|'approved'|'used'|'expired'|'rejected';singleUse:true};

// --- Dual-Control Multi-Signatory Governance ---
export const SignatoryRole = z.enum(['privacy_officer', 'security_lead', 'legal_counsel', 'system_admin']);
export type SignatoryRole = z.infer<typeof SignatoryRole>;

export type SignatureVote = {
  signatoryId: string;
  role: SignatoryRole;
  decision: 'approve' | 'reject';
  timestamp: string;
  signatureHash: string;
  comment?: string;
};

export type DualControlQuorum = {
  requiredSignatures: number;
  mandatoryRoles: SignatoryRole[];
  votes: SignatureVote[];
  quorumSatisfied: boolean;
};

export const verifyQuorum = (quorum: DualControlQuorum): { satisfied: boolean; missingRoles: SignatoryRole[]; approvedCount: number } => {
  const approvals = quorum.votes.filter(v => v.decision === 'approve');
  const distinctApprovedRoles = new Set(approvals.map(v => v.role));
  const missingRoles = quorum.mandatoryRoles.filter(role => !distinctApprovedRoles.has(role));
  const satisfied = approvals.length >= quorum.requiredSignatures && missingRoles.length === 0;
  return { satisfied, missingRoles, approvedCount: approvals.length };
};
export type ExecutionResult={actionId:string;status:'completed'|'failed'|'skipped';startedAt:string;completedAt:string;affectedRecords:number;error?:string};
export type VerificationResult={system:string;remainingMatches:number;verified:boolean;details:string};
export type AuditEvent = { id:string; at:string; stage:Stage; sequence:number; actor:'system'|'operator'|'policy-engine'|'connector'; message:string; requestId:string; planHash?:string; details?:Record<string,unknown>; previousHash:string; eventHash:string };
export type Workflow = { requestId:string; customerId:string; dryRun:boolean; stage:Stage; state?:WorkflowState; status:'awaiting_approval'|'ready'|'executed'|'blocked'; plan:DeletionPlan; assets:Asset[]; blastRadius:{systems:number; records:number; retained:number; anonymized:number; deletable:number}; events:AuditEvent[]; persistence?:{status:'pending'|'persisted'|'failed';error?:string}; approval?:{token:string; expiresAt:string; used:boolean; planHash:string; approvedBy?:string; approvedAt?:string}; request?:{reason:string;requestedBy:string;createdAt:string;scope:string}; dependencies?:Dependency[]; sandbox?:SandboxVerification & {fixtureHash?:string;simulations?:SimulationReport[]}; sandboxPassed?:boolean; backup?:unknown; backupVerified?:boolean; backupChecks?:{system:string;verified:boolean;reason:string;checked:number}[]; backupFailures?:string[]; executionStartedAt?:string; executionCompletedAt?:string; executionResults?:ExecutionResult[]; verification?:{postgres:boolean;minio:boolean;remainingMatches:number;results?:VerificationResult[]}; rejection?:{rejectedBy:string;rejectedAt:string;reason?:string} };
// --- Canonical JSON (RFC 8785 Compatible) ---
export const canonicalJson = (value: unknown): string => {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const sortedKeys = Object.keys(obj).sort();
  const entries: string[] = [];
  for (const key of sortedKeys) {
    const val = obj[key];
    if (val !== undefined && typeof val !== 'function' && typeof val !== 'symbol') {
      entries.push(`${JSON.stringify(key)}:${canonicalJson(val)}`);
    }
  }
  return `{${entries.join(',')}}`;
};

export const hashCanonical = (value: unknown): string => {
  return createHash('sha256').update(canonicalJson(value), 'utf8').digest('hex');
};

export const canonicalPlan = (p:Pick<DeletionPlan,'requestId'|'customerId'|'items'>) => JSON.stringify({requestId:p.requestId,customerId:p.customerId,items:p.items.map(({id,system,table,classification,fields,dependencyIds,action})=>({id,system,table,classification,fields,dependencyIds,action}))});
export const hashPlan = (canonical:string) => createHash('sha256').update(canonical).digest('hex');
export const event = (stage:Stage, requestId:string, message:string, extra:Partial<AuditEvent>={ }, previousHash='GENESIS'):AuditEvent => {const id=randomUUID(),at=new Date().toISOString(),sequence=extra.sequence??0; const body=JSON.stringify({id,at,stage,sequence,actor:extra.actor??'system',message,requestId,planHash:extra.planHash??null,previousHash}); return {id,at,stage,sequence,actor:extra.actor??'system',message,requestId,planHash:extra.planHash,details:extra.details,previousHash,eventHash:hashPlan(body)};};

// --- Merkle Cryptographic Primitives ---
export const hashLeaf = (data: unknown): string => {
  const content = typeof data === 'string' ? data : JSON.stringify(data);
  return createHash('sha256').update(Buffer.concat([Buffer.from([0x00]), Buffer.from(content, 'utf8')])).digest('hex');
};

export const hashInternal = (left: string, right: string): string => {
  return createHash('sha256').update(Buffer.concat([Buffer.from([0x01]), Buffer.from(left, 'hex'), Buffer.from(right, 'hex')])).digest('hex');
};

export type MerkleProof = {
  leaf: string;
  leafIndex: number;
  totalLeaves: number;
  proof: string[];
  root: string;
};

// --- RFC-7807 Structured Problem Details & Error Hierarchy ---
export type ProblemDetails = {
  type: string;
  title: string;
  status: number;
  detail: string;
  instance?: string;
  code: string;
  timestamp: string;
  invalidParams?: Array<{ name: string; reason: string }>;
};

export class ExpungeError extends Error {
  readonly status: number;
  readonly code: string;
  readonly detail: string;
  readonly instance?: string;
  readonly timestamp: string;

  constructor(status: number, code: string, message: string, instance?: string) {
    super(message);
    this.name = this.constructor.name;
    this.status = status;
    this.code = code;
    this.detail = message;
    this.instance = instance;
    this.timestamp = new Date().toISOString();
  }

  toProblemDetails(): ProblemDetails {
    return {
      type: `https://expungeops.dev/errors/${this.code.toLowerCase().replace(/_/g, '-')}`,
      title: this.name,
      status: this.status,
      detail: this.detail,
      instance: this.instance,
      code: this.code,
      timestamp: this.timestamp,
    };
  }
}

export class PlanIntegrityError extends ExpungeError {
  constructor(message = 'Plan hash does not match canonical payload', instance?: string) {
    super(409, 'PLAN_INTEGRITY_MISMATCH', message, instance);
  }
}

export class ApprovalExpiredError extends ExpungeError {
  constructor(message = 'Approval token has expired or is invalid', instance?: string) {
    super(401, 'APPROVAL_TOKEN_EXPIRED', message, instance);
  }
}

export class LegalHoldConflictError extends ExpungeError {
  constructor(message = 'Active legal hold prevents erasure of protected records', instance?: string) {
    super(422, 'LEGAL_HOLD_CONFLICT', message, instance);
  }
}

export class RehearsalFailedError extends ExpungeError {
  constructor(message = 'Sandbox rehearsal detected constraint or cascade violations', instance?: string) {
    super(422, 'REHEARSAL_HARMFUL', message, instance);
  }
}

export class VerificationMismatchError extends ExpungeError {
  constructor(message = 'Post-execution rescan detected lingering customer data', instance?: string) {
    super(500, 'VERIFICATION_RESIDUAL_DETECTED', message, instance);
  }
}

export class RateLimitExceededError extends ExpungeError {
  constructor(message = 'Destructive rate limit exceeded for execution window', instance?: string) {
    super(429, 'RATE_LIMIT_EXCEEDED', message, instance);
  }
}

export class MerkleTree {
  private leaves: string[];
  private layers: string[][] = [];

  constructor(leaves: string[]) {
    this.leaves = leaves.length > 0 ? leaves : [hashLeaf('EMPTY_TREE')];
    this.build();
  }

  private build(): void {
    let current = [...this.leaves];
    this.layers = [current];
    while (current.length > 1) {
      const next: string[] = [];
      for (let i = 0; i < current.length; i += 2) {
        if (i + 1 < current.length) {
          next.push(hashInternal(current[i], current[i + 1]));
        } else {
          next.push(hashInternal(current[i], current[i]));
        }
      }
      current = next;
      this.layers.push(current);
    }
  }

  getRoot(): string {
    return this.layers[this.layers.length - 1][0];
  }

  getProof(leafIndex: number): MerkleProof {
    if (leafIndex < 0 || leafIndex >= this.leaves.length) {
      throw new Error(`Leaf index ${leafIndex} out of bounds (total: ${this.leaves.length})`);
    }
    const proof: string[] = [];
    let idx = leafIndex;
    for (let layerIdx = 0; layerIdx < this.layers.length - 1; layerIdx++) {
      const layer = this.layers[layerIdx];
      const isRightNode = idx % 2 === 1;
      const pairIdx = isRightNode ? idx - 1 : idx + 1;
      if (pairIdx < layer.length) {
        proof.push(layer[pairIdx]);
      } else {
        proof.push(layer[idx]);
      }
      idx = Math.floor(idx / 2);
    }
    return {
      leaf: this.leaves[leafIndex],
      leafIndex,
      totalLeaves: this.leaves.length,
      proof,
      root: this.getRoot(),
    };
  }

  static verifyProof(proofData: MerkleProof): boolean {
    let current = proofData.leaf;
    let idx = proofData.leafIndex;
    for (const sibling of proofData.proof) {
      if (idx % 2 === 1) {
        current = hashInternal(sibling, current);
      } else {
        current = hashInternal(current, sibling);
      }
      idx = Math.floor(idx / 2);
    }
    return current === proofData.root;
  }
}

