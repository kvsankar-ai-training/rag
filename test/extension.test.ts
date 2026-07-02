/**
 * Agent-invocable RAG search tool and Pi host wiring (COMP-EXTENSION,
 * IFACE-PIHOST). The extension builds the index once on start, registers a
 * `rag_search` tool the agent calls on demand, and never injects context
 * automatically.
 */
import { describe, it, expect } from "vitest";
import {
  createRagExtension,
  PiExtensionApi,
  CommandSpec,
  ToolDefinition,
  TypeBuilder,
} from "../src/extension.js";
import { corpusDir } from "./helpers.js";

/** Minimal TypeBox-like builder a Pi host would provide (no runtime dependency). */
const FakeType: TypeBuilder = {
  Object: (props) => ({ kind: "object", props }),
  String: () => ({ kind: "string" }),
  Number: () => ({ kind: "number" }),
  Optional: (schema) => ({ kind: "optional", inner: schema }),
};

/** Records tool, command, and event registrations for assertions (IFACE-PIHOST). */
class FakePiHost implements PiExtensionApi {
  handlers = new Map<string, (event: any, ctx?: any) => any>();
  commands = new Map<string, CommandSpec>();
  tools = new Map<string, ToolDefinition>();
  Type = FakeType;
  on(event: string, handler: (event: any, ctx?: any) => any): void {
    this.handlers.set(event, handler);
  }
  registerCommand(name: string, spec: CommandSpec): void {
    this.commands.set(name, spec);
  }
  registerTool(def: ToolDefinition): void {
    this.tools.set(def.name, def);
  }
}

describe("agent search tool", () => {
  it("registers the search tool with a query and top-k schema and builds the index once on start", async () => {
    // Covers: FR-PI-REGISTER, FR-PI-BUILDONSTART, FR-AGENT-REGISTERTOOL, AT-PI-REGISTER, TEST-EXTENSION-TOOL (PR-AGENT-SEARCHTOOL)
    const ext = createRagExtension({ config: { corpusPath: corpusDir } });
    const pi = new FakePiHost();
    ext.register(pi);

    const tool = pi.tools.get("rag_search");
    expect(tool).toBeDefined();
    const params = tool!.parameters as any;
    expect(params.kind).toBe("object");
    expect(params.props.query.kind).toBe("string");
    expect(params.props.topK.kind).toBe("optional");

    await pi.handlers.get("session_start")!({});
    expect(ext.getBuildCount()).toBe(1);
    expect(pi.commands.has("rag-stats")).toBe(true);
    expect(pi.commands.has("rag-query")).toBe(true);
  });

  it("returns hits in content and structured details, honoring a top-k override", async () => {
    // Covers: FR-AGENT-TOOLQUERY, FR-AGENT-TOOLHITS, UC-AGENT-SEARCH, AT-AGENT-SEARCHHITS (PR-AGENT-SEARCHTOOL)
    const ext = createRagExtension({ config: { corpusPath: corpusDir } });
    const pi = new FakePiHost();
    ext.register(pi);
    const tool = pi.tools.get("rag_search")!;

    const result = await tool.execute("call-1", { query: "embeddings and cosine similarity", topK: 1 });
    expect(result.details).toHaveLength(1);
    expect(result.details[0]).toHaveProperty("docId");
    expect(result.details[0]).toHaveProperty("score");
    expect(result.details[0]).toHaveProperty("text");
    // Pi requires content as an array of { type: "text", text } blocks, not a bare
    // string (its renderer calls content.filter). Guards against a regression that
    // crashed Pi's interactive tool renderer.
    expect(Array.isArray(result.content)).toBe(true);
    expect(result.content.every((c) => c.type === "text")).toBe(true);
    const text = result.content.map((c) => c.text).join("\n");
    expect(text).toContain("source=");
    expect(text).toContain("score=");
  });

  it("rejects an empty query or a non-positive-integer top-k without retrieving", async () => {
    // Covers: FR-AGENT-TOOLVALIDATE, AT-AGENT-TOOLVALIDATE (PR-AGENT-SEARCHTOOL)
    const ext = createRagExtension({ config: { corpusPath: corpusDir } });
    const pi = new FakePiHost();
    ext.register(pi);
    const tool = pi.tools.get("rag_search")!;

    await expect(tool.execute("c", { query: "" })).rejects.toThrow();
    await expect(tool.execute("c", { query: "   " })).rejects.toThrow();
    await expect(tool.execute("c", { query: "x", topK: 0 })).rejects.toThrow();
    await expect(tool.execute("c", { query: "x", topK: 2.5 })).rejects.toThrow();
  });

  it("returns an explicit empty result when no chunk clears the minimum score", async () => {
    // Covers: FR-AGENT-TOOLEMPTY, UC-EMPTY-NOCONTEXT, AT-AGENT-SEARCHEMPTY (PR-AGENT-SEARCHTOOL)
    const ext = createRagExtension({ config: { corpusPath: corpusDir, minScore: 1.1 } });
    const pi = new FakePiHost();
    ext.register(pi);
    const tool = pi.tools.get("rag_search")!;

    const result = await tool.execute("c", { query: "anything at all" });
    expect(result.details).toEqual([]);
    expect(Array.isArray(result.content)).toBe(true);
    expect(result.content.map((c) => c.text).join("\n")).toContain("No chunks retrieved");
  });

  it("never registers an automatic per-turn injection hook", async () => {
    // Covers: FR-AGENT-NOAUTOINJECT, AT-AGENT-NOAUTOINJECT (PR-AGENT-SEARCHTOOL)
    const ext = createRagExtension({ config: { corpusPath: corpusDir } });
    const pi = new FakePiHost();
    ext.register(pi);
    expect(pi.handlers.has("before_agent_start")).toBe(false);
    expect((ext as any).beforeAgentStart).toBeUndefined();
  });
});
