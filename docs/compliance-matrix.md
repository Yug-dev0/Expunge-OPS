# Expunge-OPS Statutory Compliance Matrix & Legal Mapping Guide

This matrix details how Expunge-OPS maps statutory data privacy mandates and retention schedules across international jurisdictions into automated technical controls, sandbox verification, and cryptographically provable erasure.

---

## 1. Statutory Frameworks Supported

| Jurisdiction / Standard | Governing Statute | Statutory SLA | Legal Hold Override | Mandatory Minimum Retention |
|---|---|---|---|---|
| **European Union (EU)** | **GDPR** (Regulation (EU) 2016/679, Art. 17) | 30 calendar days (extensible +60) | Yes (Art. 17(3)(e) legal claims) | Financial/Tax: 7-10 years; Audit logs: 3-5 years |
| **California, USA** | **CCPA / CPRA** (Cal. Civ. Code § 1798.105) | 45 calendar days (extensible +45) | Yes (§ 1798.105(d) compliance) | Commercial records: 3 years |
| **Brazil** | **LGPD** (Lei Geral de Proteção de Dados, Art. 18, VI) | 15 calendar days | Yes (Art. 16 legal obligation) | Fiscal/Labor: 5 years |
| **United States (Healthcare)** | **HIPAA** (45 CFR § 164.530(j)(2)) | 30 calendar days | Yes (Pending litigation/audit) | PHI records: 6 years from creation date |
| **Canada** | **PIPEDA** (Principle 4.9 & Schedule 1) | 30 calendar days | Yes (Formal dispute resolution) | As long as required for identified purpose |

---

## 2. Technical Control Mapping

Expunge-OPS translates statutory requirements into concrete, zero-trust software controls across packages:

### 2.1 Pre-Execution Blast Radius & Cycle Detection (`packages/blast-radius`)
* **Mandate**: Ensure that data subject erasure does not compromise dependent business records or trigger unbounded cascade deletes.
* **Technical Control**: Tarjan's Strongly Connected Components algorithm detects circular foreign key references; cascading depth and severity scoring calculates downstream record impact prior to dispatch.

### 2.2 Zero-Harm Rehearsal & Sandbox (`packages/sandbox`)
* **Mandate**: Avoid accidental production data corruption, deadlocks, or constraint violations during mass deletion.
* **Technical Control**: Dry-run simulation using synthetic mock records, foreign-key constraint violation prediction, and transaction rollback latency profiling.

### 2.3 Quorum Dual-Control Approval (`packages/approval`)
* **Mandate**: Prevent unauthorized or rogue data purging; satisfy strict separation-of-duties audits (SOC 2, ISO 27001).
* **Technical Control**: $M$-of-$N$ cryptographic signature gate, HMAC-SHA256 time-locked single-use tokens with replay-preventing nonces, and WebAuthn challenge verification stubs.

### 2.4 Multi-Store Atomicity & Circuit Breakers (`packages/execution`, `packages/connectors`)
* **Mandate**: Guarantee complete erasure across heterogeneous data stores (PostgreSQL, Redis caches, MongoDB document collections, Kafka event streams, S3 buckets).
* **Technical Control**: Two-Phase Commit (2PC) coordinator with distributed token bucket rate limiting and an anomaly circuit breaker that halts execution if error rates exceed statutory thresholds.

### 2.5 Cryptographic Non-Repudiation (`packages/audit`, `packages/report`)
* **Mandate**: Provide tamper-evident proof to regulatory authorities (DPA, CNIL, FTC, ANPD) that data was destroyed without revealing raw PII in audit logs.
* **Technical Control**: Merkle audit log trees with cryptographic proof inclusion, HMAC-SHA256 hash chains, W3C Verifiable Credentials in JSON-LD format, and signed QR code verification payloads.

---

## 3. Statutory Dispute Freezes & Retention Precedence

When statutory retention or active legal holds conflict with a Data Subject Erasure Request, Expunge-OPS applies a deterministic **precedence hierarchy**:

```
Active Legal Hold / Statutory Freeze (Priority 100)
    └── OVERRIDES ALL ERASURE REQUESTS
Tax / Financial Statutory Retention (Priority 80)
    └── OVERRIDES ERASURE FOR INVOICES, TRANSACTIONS, LEDGERS
Healthcare / HIPAA PHI Retention (Priority 75)
    └── MANDATES 6-YEAR SECURE STORAGE WITH RESTRICTED ACCESS
Regulatory Audit Logging (Priority 60)
    └── IMMUTABLE HASH CHAINS PRESERVED (NO RAW PII STORED)
Right to Erasure / GDPR Art. 17 / CCPA § 1798.105 (Priority 50)
    └── EXECUTES ERASURE ON ALL NON-EXEMPT TARGETS
```

---

## 4. Post-Erasure Verification & Continuous Monitoring

To prevent "ghost records" (records re-introduced via delayed replication, caching, or uncommitted background queues):
1. **Immediate Rescan**: Post-execution entropy and fuzzy-string search verifies that primary identifiers and hashes are absent.
2. **Re-Audit Scheduler**: Automated recurring scans at $T+24$ hours, $T+7$ days, and $T+30$ days verify persistent erasure across replicated nodes and backups.
3. **Cryptographic Shredding**: Backup snapshots older than retention windows are cryptographically shredded by purging and rotating their AES-256-GCM envelope encryption keys.
