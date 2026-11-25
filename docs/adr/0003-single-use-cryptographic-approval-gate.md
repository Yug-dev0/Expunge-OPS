# ADR 0003: Single-Use Cryptographic Human Approval Gate

## Status
Accepted

## Context
Autonomous AI agents must never have unchecked destructive deletion authority. System security requires dual authorization where a human operator explicitly signs off on an exact plan.

## Decision
Approval is bound to the exact canonical SHA-256 hash of the deletion plan:
1. The operator confirms approval by typing the exact customer ID (e.g., `CUST-1042`).
2. An approval ticket is issued with a 15-minute time-to-live (TTL) and a single-use nonce.
3. If the plan, actions, or underlying data change between planning and execution, the plan hash changes, immediately invalidating the approval ticket.
4. Tickets can only be consumed once; replays are rejected.

## Consequences
- **Positive**: Guaranteed human-in-the-loop protection; zero risk of stale or substituted deletion execution.
- **Negative**: Operators must act within the 15-minute approval window or re-trigger planning.
