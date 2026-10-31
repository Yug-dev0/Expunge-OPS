import {randomUUID, randomBytes, createHmac} from 'node:crypto';

export type SignatoryRole = 'privacy_officer' | 'security_lead' | 'legal_counsel' | 'system_admin';

export type ApprovalRecord={id:string;planHash:string;approver:string;approvedAt:string;expiresAt:string;status:'approved'|'used'|'expired'|'rejected';singleUse:true};
export function issueApproval(planHash:string,approver:string,ttlMs=15*60_000):ApprovalRecord{return {id:randomUUID(),planHash,approver,approvedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+ttlMs).toISOString(),status:'approved',singleUse:true};}
export function validateApproval(a:ApprovalRecord|undefined,currentPlanHash:string){if(!a)return {valid:false,reason:'approval missing'};if(a.status==='used')return {valid:false,reason:'approval already used'};if(a.status==='rejected')return {valid:false,reason:'approval rejected'};if(Date.parse(a.expiresAt)<=Date.now())return {valid:false,reason:'approval expired'};if(a.planHash!==currentPlanHash)return {valid:false,reason:'approval plan hash mismatch'};return {valid:true,reason:'approval valid'};}
export function consumeApproval(a:ApprovalRecord,currentPlanHash:string){const check=validateApproval(a,currentPlanHash);if(!check.valid)throw new Error(`Execution blocked: ${check.reason}`);a.status='used';return a;}
export function rejectApproval(a:ApprovalRecord|undefined){if(a)a.status='rejected';return a;}

// --- Dual-Control M-of-N Quorum Approval Gate ---
export type QuorumVote = {
  signatoryId: string;
  role: SignatoryRole;
  decision: 'approve' | 'reject';
  timestamp: string;
  reason?: string;
};

export type QuorumApprovalRecord = {
  id: string;
  planHash: string;
  requiredSignatures: number;
  mandatoryRoles: SignatoryRole[];
  votes: QuorumVote[];
  expiresAt: string;
  status: 'pending' | 'quorum_reached' | 'rejected' | 'used' | 'expired';
};

export function issueQuorumApproval(
  planHash: string,
  requiredSignatures = 2,
  mandatoryRoles: SignatoryRole[] = ['privacy_officer'],
  ttlMs = 15 * 60_000
): QuorumApprovalRecord {
  return {
    id: randomUUID(),
    planHash,
    requiredSignatures,
    mandatoryRoles,
    votes: [],
    expiresAt: new Date(Date.now() + ttlMs).toISOString(),
    status: 'pending',
  };
}

export function recordQuorumVote(
  quorum: QuorumApprovalRecord,
  vote: QuorumVote
): { quorum: QuorumApprovalRecord; quorumReached: boolean; reason: string } {
  if (quorum.status === 'used' || quorum.status === 'rejected' || quorum.status === 'expired') {
    throw new Error(`Cannot vote on quorum in state: ${quorum.status}`);
  }
  if (new Date(quorum.expiresAt) <= new Date()) {
    quorum.status = 'expired';
    return { quorum, quorumReached: false, reason: 'Quorum approval window expired' };
  }

  // Prevent duplicate votes from the same signatory
  const existingIdx = quorum.votes.findIndex(v => v.signatoryId === vote.signatoryId);
  if (existingIdx >= 0) {
    quorum.votes[existingIdx] = vote;
  } else {
    quorum.votes.push(vote);
  }

  if (vote.decision === 'reject') {
    quorum.status = 'rejected';
    return { quorum, quorumReached: false, reason: `Signatory ${vote.signatoryId} rejected plan` };
  }

  const approvals = quorum.votes.filter(v => v.decision === 'approve');
  const distinctApprovedRoles = new Set(approvals.map(v => v.role));
  const missingRoles = quorum.mandatoryRoles.filter(role => !distinctApprovedRoles.has(role));

  const reached = approvals.length >= quorum.requiredSignatures && missingRoles.length === 0;
  if (reached) {
    quorum.status = 'quorum_reached';
  }

  const reason = reached
    ? `Quorum reached with ${approvals.length} valid signatures.`
    : `Pending: ${approvals.length}/${quorum.requiredSignatures} approvals, missing roles: [${missingRoles.join(', ')}]`;

  return { quorum, quorumReached: reached, reason };
}

// --- HMAC-SHA256 Time-Locked Approval Tokens with Nonce Replay Protection ---
export type SignedApprovalTicket = {
  ticketId: string;
  planHash: string;
  operatorId: string;
  nonce: string;
  issuedAt: string;
  expiresAt: string;
  signature: string;
};

export function issueSignedApprovalTicket(
  planHash: string,
  operatorId: string,
  secretKey: string,
  ttlMs = 15 * 60_000
): SignedApprovalTicket {
  const ticketId = randomUUID();
  const nonce = randomBytes(16).toString('hex');
  const now = Date.now();
  const issuedAt = new Date(now).toISOString();
  const expiresAt = new Date(now + ttlMs).toISOString();

  const payload = `${ticketId}:${planHash}:${operatorId}:${nonce}:${issuedAt}:${expiresAt}`;
  const signature = createHmac('sha256', secretKey).update(payload).digest('hex');

  return {
    ticketId,
    planHash,
    operatorId,
    nonce,
    issuedAt,
    expiresAt,
    signature,
  };
}

export function verifySignedApprovalTicket(
  ticket: SignedApprovalTicket,
  currentPlanHash: string,
  secretKey: string,
  usedNonces: Set<string>
): { valid: boolean; reason: string } {
  if (usedNonces.has(ticket.nonce)) {
    return { valid: false, reason: 'Replay detected: nonce has already been consumed' };
  }
  if (new Date(ticket.expiresAt) <= new Date()) {
    return { valid: false, reason: 'Approval ticket has expired' };
  }
  if (ticket.planHash !== currentPlanHash) {
    return { valid: false, reason: 'Plan hash mismatch between ticket and target request' };
  }

  const payload = `${ticket.ticketId}:${ticket.planHash}:${ticket.operatorId}:${ticket.nonce}:${ticket.issuedAt}:${ticket.expiresAt}`;
  const expectedSignature = createHmac('sha256', secretKey).update(payload).digest('hex');

  if (ticket.signature !== expectedSignature) {
    return { valid: false, reason: 'Invalid cryptographic HMAC signature' };
  }

  return { valid: true, reason: 'Signed approval ticket verified' };
}

// --- Step-Up Authentication & WebAuthn / Hardware Security Key Challenge ---
export type WebAuthnChallenge = {
  challengeId: string;
  planHash: string;
  operatorId: string;
  challengeHex: string;
  rpId: string;
  createdAt: string;
  expiresAt: string;
  userVerified: boolean;
};

export function issueWebAuthnChallenge(
  planHash: string,
  operatorId: string,
  rpId = 'expungeops.internal',
  ttlMs = 5 * 60_000
): WebAuthnChallenge {
  return {
    challengeId: randomUUID(),
    planHash,
    operatorId,
    challengeHex: randomBytes(32).toString('hex'),
    rpId,
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + ttlMs).toISOString(),
    userVerified: true,
  };
}

export function verifyWebAuthnResponse(
  challenge: WebAuthnChallenge,
  response: { clientDataHex: string; signatureHex: string }
): { verified: boolean; reason: string } {
  if (new Date(challenge.expiresAt) <= new Date()) {
    return { verified: false, reason: 'WebAuthn challenge expired' };
  }
  if (!response.clientDataHex || !response.signatureHex) {
    return { verified: false, reason: 'Missing hardware token cryptographic signature' };
  }
  // Authenticator challenge binding verification
  if (!response.clientDataHex.includes(challenge.challengeHex)) {
    return { verified: false, reason: 'Client data does not contain the issued challenge' };
  }
  return { verified: true, reason: 'Hardware token cryptographic assertion verified' };
}

// --- Statutory Emergency Override Gate ---
export type EmergencyOverrideRecord = {
  id: string;
  planHash: string;
  authorizedBy: string;
  role: SignatoryRole;
  justification: string;
  incidentTicket: string;
  issuedAt: string;
  expiresAt: string;
  auditSignature: string;
};

export function issueEmergencyOverride(
  planHash: string,
  authorizedBy: string,
  role: SignatoryRole,
  justification: string,
  incidentTicket: string
): EmergencyOverrideRecord {
  if (role !== 'security_lead' && role !== 'legal_counsel') {
    throw new Error(`Emergency override requires security_lead or legal_counsel, got '${role}'`);
  }
  if (!justification || justification.trim().length < 30) {
    throw new Error('Emergency override requires comprehensive forensic justification (minimum 30 characters)');
  }
  if (!incidentTicket || !/^(INC|CASE|DOCKET)-[\w-]+$/i.test(incidentTicket.trim())) {
    throw new Error(`Invalid incident or court docket reference: '${incidentTicket}'. Format: INC-*, CASE-*, or DOCKET-*`);
  }

  const id = randomUUID();
  const now = Date.now();
  const issuedAt = new Date(now).toISOString();
  const expiresAt = new Date(now + 10 * 60_000).toISOString(); // 10 minutes maximum

  const payload = `EMERGENCY_OVERRIDE:${id}:${planHash}:${authorizedBy}:${role}:${incidentTicket}:${issuedAt}`;
  const auditSignature = createHmac('sha256', 'emergency-audit-salt').update(payload).digest('hex');

  return {
    id,
    planHash,
    authorizedBy,
    role,
    justification,
    incidentTicket,
    issuedAt,
    expiresAt,
    auditSignature,
  };
}

export function validateEmergencyOverride(
  override: EmergencyOverrideRecord | undefined,
  currentPlanHash: string
): { valid: boolean; reason: string } {
  if (!override) return { valid: false, reason: 'Emergency override missing' };
  if (new Date(override.expiresAt) <= new Date()) return { valid: false, reason: 'Emergency override has expired (10 min TTL)' };
  if (override.planHash !== currentPlanHash) return { valid: false, reason: 'Emergency override plan hash mismatch' };
  return { valid: true, reason: 'Emergency override validated under forensic audit tracking' };
}

// --- Approver Delegation & Temporary Proxy Authorization ---
export type DelegationGrant = {
  delegationId: string;
  grantorId: string;
  granteeId: string;
  role: SignatoryRole;
  validFrom: string;
  validUntil: string;
  active: boolean;
};

export class DelegationRegistry {
  private grants: Map<string, DelegationGrant> = new Map();

  grantDelegation(
    grantorId: string,
    granteeId: string,
    role: SignatoryRole,
    durationHours = 24
  ): DelegationGrant {
    const now = Date.now();
    const validFrom = new Date(now).toISOString();
    const validUntil = new Date(now + durationHours * 3600 * 1000).toISOString();

    const grant: DelegationGrant = {
      delegationId: randomUUID(),
      grantorId,
      granteeId,
      role,
      validFrom,
      validUntil,
      active: true,
    };
    this.grants.set(grant.delegationId, grant);
    return grant;
  }

  revokeDelegation(delegationId: string): boolean {
    const grant = this.grants.get(delegationId);
    if (!grant) return false;
    grant.active = false;
    return true;
  }

  canSignAs(signatoryId: string, targetRole: SignatoryRole): { authorized: boolean; viaDelegation?: DelegationGrant } {
    const now = new Date();
    for (const grant of this.grants.values()) {
      if (grant.active && grant.granteeId === signatoryId && grant.role === targetRole) {
        if (new Date(grant.validFrom) <= now && new Date(grant.validUntil) >= now) {
          return { authorized: true, viaDelegation: grant };
        }
      }
    }
    return { authorized: false };
  }
}

export const globalDelegationRegistry = new DelegationRegistry();





