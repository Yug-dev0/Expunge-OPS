# ADR 0004: Statutory Retention Precedence Matrix

## Status
Accepted

## Context
A customer's "Right to Erasure" request conflicts with legal obligations to retain financial records (e.g., tax legislation requiring 7 years, AML regulations, or ongoing dispute litigation).

## Decision
Expunge-OPS enforces a deterministic statutory precedence matrix:
1. **Active Legal Hold / Subpoena** (Precedence 100): Overrides all erasure requests; records are locked.
2. **Statutory Tax & Financial Obligations** (Precedence 80): Requires retention of orders, invoices, and payments.
3. **Anonymization Anchor** (Precedence 40): Redacts personally identifying fields (names, emails, phones) while keeping foreign-key integrity for retained financials.
4. **Consent Revocation / Pure Erasure** (Precedence 10): Deletes marketing profiles, analytics events, uploaded files, and sessions.

## Consequences
- **Positive**: Legal compliance guaranteed across conflicting statutory regimes (GDPR, CCPA, HIPAA, LGPD, Tax Law).
- **Negative**: Deletion plans frequently require hybrid delete + redact + retain actions rather than uniform deletion.
