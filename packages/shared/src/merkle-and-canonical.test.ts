import { describe, it, expect } from 'vitest';
import {
  hashLeaf,
  hashInternal,
  MerkleTree,
  canonicalJson,
  hashCanonical,
  COMPLIANCE_REGIMES,
  getComplianceMetadata,
  verifyQuorum,
  ExpungeError,
  PlanIntegrityError,
  LegalHoldConflictError,
} from './index.js';

describe('Merkle Cryptographic Primitives', () => {
  it('generates domain-separated leaf hashes', () => {
    const leafA = hashLeaf('record-1');
    const leafB = hashLeaf('record-2');
    expect(leafA).toHaveLength(64);
    expect(leafB).toHaveLength(64);
    expect(leafA).not.toBe(leafB);
  });

  it('builds a Merkle tree and verifies inclusion proofs', () => {
    const leaves = ['leaf-1', 'leaf-2', 'leaf-3', 'leaf-4'].map(hashLeaf);
    const tree = new MerkleTree(leaves);
    const root = tree.getRoot();
    expect(root).toHaveLength(64);

    for (let i = 0; i < leaves.length; i++) {
      const proof = tree.getProof(i);
      expect(MerkleTree.verifyProof(proof)).toBe(true);
    }
  });

  it('rejects tampered Merkle proofs', () => {
    const leaves = ['a', 'b', 'c', 'd'].map(hashLeaf);
    const tree = new MerkleTree(leaves);
    const proof = tree.getProof(1);

    // Tamper with leaf
    const tamperedProof = { ...proof, leaf: hashLeaf('tampered') };
    expect(MerkleTree.verifyProof(tamperedProof)).toBe(false);

    // Tamper with root
    const tamperedRoot = { ...proof, root: '0'.repeat(64) };
    expect(MerkleTree.verifyProof(tamperedRoot)).toBe(false);
  });
});

describe('Canonical JSON and Hashing', () => {
  it('serializes objects identically regardless of key ordering', () => {
    const objA = { z: 1, a: 'test', m: { b: 2, a: 1 } };
    const objB = { a: 'test', m: { a: 1, b: 2 }, z: 1 };
    expect(canonicalJson(objA)).toBe(canonicalJson(objB));
    expect(hashCanonical(objA)).toBe(hashCanonical(objB));
  });

  it('handles arrays, primitives and undefined correctly', () => {
    const obj = { arr: [3, 2, 1], val: null, skipped: undefined, active: true };
    const serialized = canonicalJson(obj);
    expect(serialized).toBe('{"active":true,"arr":[3,2,1],"val":null}');
  });
});

describe('Compliance Regimes and Quorum', () => {
  it('returns statutory metadata for all supported regimes', () => {
    expect(getComplianceMetadata('GDPR').maxResponseDays).toBe(30);
    expect(getComplianceMetadata('LGPD').maxResponseDays).toBe(15);
    expect(getComplianceMetadata('CCPA').statutoryReference).toContain('1798.105');
    expect(getComplianceMetadata('HIPAA').statutoryReference).toContain('164.526');
  });

  it('evaluates dual-control quorum satisfaction', () => {
    const quorum = {
      requiredSignatures: 2,
      mandatoryRoles: ['privacy_officer' as const],
      votes: [
        {
          signatoryId: 'user-1',
          role: 'privacy_officer' as const,
          decision: 'approve' as const,
          timestamp: new Date().toISOString(),
          signatureHash: 'hash1',
        },
        {
          signatoryId: 'user-2',
          role: 'security_lead' as const,
          decision: 'approve' as const,
          timestamp: new Date().toISOString(),
          signatureHash: 'hash2',
        },
      ],
      quorumSatisfied: false,
    };
    const result = verifyQuorum(quorum);
    expect(result.satisfied).toBe(true);
    expect(result.missingRoles).toHaveLength(0);
    expect(result.approvedCount).toBe(2);
  });

  it('flags missing mandatory roles in quorum', () => {
    const quorum = {
      requiredSignatures: 1,
      mandatoryRoles: ['legal_counsel' as const],
      votes: [
        {
          signatoryId: 'user-2',
          role: 'security_lead' as const,
          decision: 'approve' as const,
          timestamp: new Date().toISOString(),
          signatureHash: 'hash2',
        },
      ],
      quorumSatisfied: false,
    };
    const result = verifyQuorum(quorum);
    expect(result.satisfied).toBe(false);
    expect(result.missingRoles).toContain('legal_counsel');
  });
});

describe('RFC-7807 Structured Errors', () => {
  it('formats problem details properly', () => {
    const err = new PlanIntegrityError('Plan hash corrupted', '/requests/req-123');
    const problem = err.toProblemDetails();
    expect(problem.status).toBe(409);
    expect(problem.code).toBe('PLAN_INTEGRITY_MISMATCH');
    expect(problem.detail).toBe('Plan hash corrupted');
    expect(problem.instance).toBe('/requests/req-123');
    expect(problem.type).toBe('https://expungeops.dev/errors/plan-integrity-mismatch');
  });
});
