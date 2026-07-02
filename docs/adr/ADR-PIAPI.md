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
