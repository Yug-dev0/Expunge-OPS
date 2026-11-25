# ADR 0001: Immutable Cryptographic Audit Hash Chains & Merkle Trees

## Status
Accepted

## Context
Under GDPR Article 17, CCPA § 1798.105, and ISO/IEC 27001, enterprises must prove data erasure was executed legally without leaving unverified or unmonitored residual records. Traditional application database logs are mutable and vulnerable to administrative tampering, truncation, or omission.

## Decision
Expunge-OPS binds every event across the 7-stage workflow pipeline into a cryptographic SHA-256 hash chain:
1. Each event embeds `previousHash` matching the SHA-256 digest of the immediately preceding event (`GENESIS` for the initial event).
2. The complete event log is hashed into a binary Merkle tree, emitting a root hash that uniquely and permanently seals the entire execution history.
3. Inclusion proofs (`MerkleProof`) allow auditors to cryptographically verify individual actions without disclosing full audit logs.

## Consequences
- **Positive**: Cryptographically immutable audit trail, tamper detection in O(N), verifiable inclusion in O(log N).
- **Negative**: Event structures cannot be modified post-issuance; event schema evolution requires strict backward-compatible versioning.
