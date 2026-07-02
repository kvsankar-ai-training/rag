# ADR-AGENTTOOL: On-demand agent search tool instead of auto-injection

- Status: Accepted
- Decision id: DEC-AGENTTOOL
- Related: srs-rag.md FR-AGENT-REGISTERTOOL, FR-AGENT-TOOLHITS, FR-AGENT-NOAUTOINJECT

## Context

Version 1.0 of the extension injected retrieved context into every Pi turn via
the `before_agent_start` hook. This hid retrieval from the learner and forced
context on the model whether or not it was relevant. The teaching goal is to
show Retrieval-Augmented Generation as a deliberate step the agent takes.

The Pi host (`@earendil-works/pi-coding-agent`) exposes `registerTool(def)`,
where `def.execute(...)` returns an `AgentToolResult` of the shape
`{ content: (TextContent | ImageContent)[], details, terminate? }`. The model
only observes `content`; `details` is structured data for the TUI. Throwing
inside `execute` signals a tool error.

## Decision

Register a `rag_search` tool that the agent invokes on demand with a query.
Serialise the ranked hits into the result `content` as a text block (what the
model reads) and keep the raw structured hits (source id, score, text) in
`details` for the TUI. Remove the automatic `before_agent_start` injection.
Validate the query argument and throw on malformed input; return an explicit
empty-result message when nothing clears min-score.

## Consequences

- The learner sees the agent choose to retrieve, which is the pedagogical point.
- The model never receives fabricated or forced context.
- Risk: the agent may not call the tool, leaving a turn without context. Mitigated
  by a clear tool description/prompt guidance and an explicit empty-result path
  (RISK-TOOLADOPTION). The tool contract is small, limiting Pi API drift exposure.
