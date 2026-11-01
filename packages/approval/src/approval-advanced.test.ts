import { describe, it, expect } from 'vitest';
import {
  issueQuorumApproval,
  recordQuorumVote,
  issueSignedApprovalTicket,
  verifySignedApprovalTicket,
  issueWebAuthnChallenge,
  verifyWebAuthnResponse,
  issueEmergencyOverride,
  validateEmergencyOverride,
  DelegationRegistry,
} from './index.js';

describe('Advanced Approval Gate & Dual-Control Quorum', () => {
  const planHash = 'a'.repeat(64);

  describe('M-of-N Quorum Governance', () => {
    it('reaches quorum when required signatures and mandatory roles are met', () => {
      const quorum = issueQuorumApproval(planHash, 2, ['privacy_officer']);

      const step1 = recordQuorumVote(quorum, {
        signatoryId: 'user-sec',
        role: 'security_lead',
        decision: 'approve',
        timestamp: new Date().toISOString(),
      });
      expect(step1.quorumReached).toBe(false);
      expect(quorum.status).toBe('pending');

      const step2 = recordQuorumVote(quorum, {
        signatoryId: 'user-dpo',
        role: 'privacy_officer',
        decision: 'approve',
        timestamp: new Date().toISOString(),
      });
      expect(step2.quorumReached).toBe(true);
      expect(quorum.status).toBe('quorum_reached');
    });

    it('rejects quorum immediately if any signatory dissents', () => {
      const quorum = issueQuorumApproval(planHash, 2, ['privacy_officer']);
      const step = recordQuorumVote(quorum, {
        signatoryId: 'user-dpo',
        role: 'privacy_officer',
        decision: 'reject',
        timestamp: new Date().toISOString(),
        reason: 'Unresolved active litigation discovered',
      });

      expect(step.quorumReached).toBe(false);
      expect(quorum.status).toBe('rejected');
    });
  });

  describe('HMAC-SHA256 Signed Approval Tickets', () => {
    const secret = 'super-secret-hmac-key-123456';

    it('issues and verifies a cryptographic signed ticket', () => {
      const ticket = issueSignedApprovalTicket(planHash, 'operator-yug', secret);
      const usedNonces = new Set<string>();

      const check = verifySignedApprovalTicket(ticket, planHash, secret, usedNonces);
      expect(check.valid).toBe(true);

      // Record nonce
      usedNonces.add(ticket.nonce);

      // Second check should detect replay
      const replayCheck = verifySignedApprovalTicket(ticket, planHash, secret, usedNonces);
      expect(replayCheck.valid).toBe(false);
      expect(replayCheck.reason).toContain('Replay detected');
    });

    it('rejects tickets with altered plan hash or forged signature', () => {
      const ticket = issueSignedApprovalTicket(planHash, 'operator-yug', secret);
      const forged = { ...ticket, signature: 'bad-signature' };
      const check = verifySignedApprovalTicket(forged, planHash, secret, new Set());
      expect(check.valid).toBe(false);
      expect(check.reason).toContain('Invalid cryptographic HMAC signature');
    });
  });

  describe('Hardware WebAuthn Token Verification', () => {
    it('verifies token challenge response', () => {
      const challenge = issueWebAuthnChallenge(planHash, 'admin-1');
      const response = {
        clientDataHex: `client_data_prefix_${challenge.challengeHex}_suffix`,
        signatureHex: 'ecdsa_signature_hex_data',
      };
      const result = verifyWebAuthnResponse(challenge, response);
      expect(result.verified).toBe(true);
    });
  });

  describe('Statutory Emergency Override Gate', () => {
    it('issues valid emergency override with proper ticket and justification', () => {
      const override = issueEmergencyOverride(
        planHash,
        'ciso-1',
        'security_lead',
        'Mandatory court order issued under Case 2026-CV-9918 for immediate compliance',
        'CASE-2026-CV-9918'
      );
      expect(override.role).toBe('security_lead');
      expect(override.auditSignature).toHaveLength(64);

      const check = validateEmergencyOverride(override, planHash);
      expect(check.valid).toBe(true);
    });

    it('rejects emergency override with insufficient justification', () => {
      expect(() => {
        issueEmergencyOverride(planHash, 'ciso-1', 'security_lead', 'too short', 'CASE-123');
      }).toThrow(/minimum 30 characters/);
    });
  });

  describe('Approver Delegation Registry', () => {
    it('grants temporary proxy signing authority and revokes properly', () => {
      const registry = new DelegationRegistry();
      const grant = registry.grantDelegation('officer-1', 'deputy-1', 'privacy_officer', 12);

      const checkActive = registry.canSignAs('deputy-1', 'privacy_officer');
      expect(checkActive.authorized).toBe(true);
      expect(checkActive.viaDelegation?.delegationId).toBe(grant.delegationId);

      registry.revokeDelegation(grant.delegationId);
      const checkRevoked = registry.canSignAs('deputy-1', 'privacy_officer');
      expect(checkRevoked.authorized).toBe(false);
    });
  });
});
