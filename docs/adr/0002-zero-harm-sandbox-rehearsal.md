# ADR 0002: Zero-Harm Sandbox Rehearsal Prior to Execution

## Status
Accepted

## Context
Destructive data deletions in relational databases frequently trigger cascading foreign key failures, deadlock timeouts, or leave orphaned child records. Testing deletion logic directly in production without simulation is unsafe.

## Decision
Every deletion plan must execute against an isolated sandbox simulation before entering the human approval gate:
- On PostgreSQL: Runs inside an explicit transaction with `ROLLBACK`, testing foreign key integrity, triggers, and lock contention without committing changes.
- On MinIO / S3: Lists target objects and verifies delete markers without issuing destructive requests.
- On multi-tenant models: Verifies that no shared organizational anchors or co-tenant references are orphaned.

## Consequences
- **Positive**: Eliminates cascading constraint errors in production, predicts execution time, and provides hard mathematical evidence.
- **Negative**: Requires connection pooling capacity and read locks during the rehearsal window.
