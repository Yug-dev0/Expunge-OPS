# ADR 0005: Read-Only AI Agent Boundary

## Status
Accepted

## Context
Generative AI agents (e.g. OpenAI gpt-5.5 or Anthropic Claude) can hallucinate, experience prompt injection attacks, or make unpredictable tool calls. Exposing destructive deletion tools to LLMs creates catastrophic risk.

## Decision
LangGraph AI agents operate under a strict read-only boundary:
- Agents have access only to read-only MCP catalog tools (`discover_*`, `inspect_*`, `count_*`, `calculate_dependencies`).
- No agent schema contains a delete, redact, or drop tool.
- Destructive operations are strictly parameterized and executed only by the core deterministic engine after cryptographic human approval.

## Consequences
- **Positive**: Prompt injections or agent hallucinations cannot execute destructive data erasures.
- **Negative**: Agents cannot independently "fix" customer records without operator approval.
