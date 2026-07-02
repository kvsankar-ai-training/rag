# ADR-PIAPI: Model the Pi host API structurally, not via SDK import

- Status: Accepted
- Decision id: DEC-PIAPI
- Related: srs-rag.md NFR-PORT-OFFLINE, FR-PI-REGISTER

## Context

The extension runs inside the Pi coding agent
(`@earendil-works/pi-coding-agent`). Importing the SDK at runtime would couple
the code to a specific SDK version and could pull network or environment
assumptions into the default offline path. The extension only needs a small,
stable slice of the host API.

## Decision

Model the Pi host surface structurally (IFACE-PIHOST) — `registerTool`,
`registerCommand`, and `on("start", ...)` — as a typed shape the extension
programs against, rather than importing the SDK as a runtime dependency. Tool
parameter schemas are declared with TypeBox (`Type`) provided by the host.

## Consequences

- The default path stays offline and free of an SDK runtime dependency.
- The tested Pi version is pinned in documentation; API drift is contained to a
  small interface (RISK-PIDRIFT).
- The extension remains straightforward to unit-test with a host double.

## Drift control (mandatory)

Re-declaring a vendor contract locally creates drift risk: the mirror can diverge
from the real API and unit tests against a host double will still pass. Two
integration defects shipped this way — `rag_search` returned `content` as a
string instead of Pi's required content-block array (crashing the host with
`content.filter is not a function`), and the extension omitted the `.env` load
the host does not perform itself. Both were invisible because every test used a
self-authored `FakePiHost`. Therefore this decision is only acceptable together
with the following controls:

1. **Type-conformance check** (TEST-PIHOST-CONFORMANCE): a type-only test asserts
   the local `ToolDefinition` / `AgentToolResult` are assignable to the SDK's
   real types. This is compile-time and offline, so it keeps DEC-PIAPI's
   no-runtime-dependency goal while catching shape drift (e.g. `content: string`
   vs content-block array).
2. **Real-host smoke test** (TEST-EXTENSION-PISMOKE): load the extension into an
   actual `pi -p -e` process, invoke the tool, and assert it renders without
   crashing and that the env-dependent embedder path works.

Passing unit tests against `FakePiHost` do NOT satisfy Pi-contract verification.
