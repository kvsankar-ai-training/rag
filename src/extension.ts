/**
 * Pi coding-agent extension exposing an agent-invocable RAG search tool
 * (FR-PI-REGISTER, FR-PI-BUILDONSTART, FR-AGENT-*). The extension builds the
 * index once on session start and registers a `rag_search` tool the agent calls
 * on demand; it performs no automatic per-turn context injection
 * (FR-AGENT-NOAUTOINJECT, DEC-AGENTTOOL).
 *
 * The Pi host calls the default export with its ExtensionAPI. To stay offline
 * with no third-party runtime dependency (NFR-PORT-OFFLINE, DEC-PIAPI), we
 * describe the small slice of that API we use with local structural interfaces
 * instead of importing the `@earendil-works/pi-coding-agent` SDK. The TypeBox
 * `Type` builder used for the tool parameter schema is provided by the host.
 */
import { RagConfig, resolveConfig } from "./config.js";
import { Embedder, EmbedderRegistry } from "./embedder.js";
import { shellRegistry } from "./registry.js";
import { formatRetrieval, formatStats, renderHits } from "./format.js";
import { IndexResult, buildIndex, retrieve } from "./pipeline.js";
import { loadConfigFromFile } from "./loadConfig.js";
import { loadDotenv } from "./loadEnv.js";
import { createStore } from "./storeFactory.js";
import { Hit } from "./vectorStore.js";

export interface CommandResult {
  content: string;
}

export interface CommandSpec {
  description: string;
  handler: (args: string) => Promise<CommandResult> | CommandResult;
}

/** Minimal TypeBox-like schema builder the Pi host provides (IFACE-PIHOST, DEC-PIAPI). */
export interface TypeBuilder {
  Object(props: Record<string, unknown>): unknown;
  String(): unknown;
  Number(): unknown;
  Optional(schema: unknown): unknown;
}

/** A block of model-facing text content (mirrors Pi's `TextContent`). */
export interface ToolTextContent {
  type: "text";
  text: string;
}

/** Result of a tool invocation: model-facing content plus structured details (FR-AGENT-TOOLHITS). */
export interface AgentToolResult {
  /**
   * Content blocks the model reads. Pi requires an array of content blocks
   * (its renderer calls `content.filter(...)`), not a bare string.
   */
  content: ToolTextContent[];
  /** Raw structured hits for the TUI (source id, score, text). */
  details: Hit[];
}

/** Parameters the agent passes to the search tool (FR-AGENT-TOOLQUERY). */
export interface SearchToolParams {
  query?: unknown;
  topK?: unknown;
}

/** A Pi tool definition registered through IFACE-PIHOST. */
export interface ToolDefinition {
  name: string;
  label: string;
  description: string;
  parameters: unknown;
  execute: (
    toolCallId: string,
    params: SearchToolParams,
    signal?: AbortSignal,
    onUpdate?: (update: unknown) => void,
    ctx?: unknown,
  ) => Promise<AgentToolResult>;
}

/** Minimal structural view of Pi's ExtensionAPI (only what this extension uses). */
export interface PiExtensionApi {
  on(event: string, handler: (event: any, ctx?: any) => any): void;
  registerCommand(name: string, spec: CommandSpec): void;
  registerTool(tool: ToolDefinition): void;
  /** TypeBox builder provided by the host; used to declare the tool schema. */
  Type?: TypeBuilder;
}

export interface RagExtensionOptions {
  config?: Partial<RagConfig>;
  registry?: EmbedderRegistry;
}

export interface RagExtension {
  readonly config: RagConfig;
  readonly registry: EmbedderRegistry;
  register(pi: PiExtensionApi): void;
  ensureIndex(): Promise<{ result: IndexResult; embedder: Embedder }>;
  rebuild(): Promise<void>;
  getBuildCount(): number;
  getState(): { result: IndexResult; embedder: Embedder } | null;
  search(params: SearchToolParams, signal?: AbortSignal): Promise<AgentToolResult>;
  statsCommand(): Promise<CommandResult>;
  queryCommand(query: string): Promise<CommandResult>;
}

/**
 * Create a RAG extension instance. Returns both the Pi `register` hook and the
 * underlying behavior so each piece is testable without a running Pi
 * (NFR-TEST-OFFLINE).
 */
export function createRagExtension(options: RagExtensionOptions = {}): RagExtension {
  const registry = options.registry ?? shellRegistry();
  const config = resolveConfig(options.config);
  let state: { result: IndexResult; embedder: Embedder } | null = null;
  let buildCount = 0;

  async function rebuild(): Promise<void> {
    const embedder = registry.get(config.embedderName);
    const store = await createStore(config, {
      embedderName: embedder.name,
      dimensions: embedder.dimensions,
    });
    const result = await buildIndex(config, registry, store);
    state = { result, embedder };
    buildCount += 1;
  }

  async function ensureIndex(): Promise<{ result: IndexResult; embedder: Embedder }> {
    if (!state) await rebuild();
    return state!;
  }

  /**
   * Validate the query and optional top-k, run retrieval, and return the hits
   * as model-facing text plus structured details (FR-AGENT-TOOLVALIDATE,
   * FR-AGENT-TOOLQUERY, FR-AGENT-TOOLHITS, FR-AGENT-TOOLEMPTY). Observes the
   * abort signal and throws to signal a tool error.
   */
  async function search(params: SearchToolParams, signal?: AbortSignal): Promise<AgentToolResult> {
    const query = params.query;
    if (typeof query !== "string" || query.trim() === "") {
      throw new Error("rag_search: 'query' must be a non-empty string"); // FR-AGENT-TOOLVALIDATE
    }
    if (params.topK !== undefined) {
      const topK = params.topK;
      if (typeof topK !== "number" || !Number.isInteger(topK) || topK <= 0) {
        throw new Error("rag_search: 'topK' must be a positive integer"); // FR-AGENT-TOOLVALIDATE
      }
    }
    if (signal?.aborted) throw new Error("rag_search: aborted before retrieval");

    const { result, embedder } = await ensureIndex();
    const effectiveConfig =
      params.topK !== undefined ? { ...config, topK: params.topK as number } : config;
    const hits = await retrieve(result.store, effectiveConfig, embedder, query); // FR-AGENT-TOOLQUERY
    if (signal?.aborted) throw new Error("rag_search: aborted during retrieval");

    const rendered = renderHits(query, hits); // FR-AGENT-TOOLHITS, FR-AGENT-TOOLEMPTY
    // Wrap the rendered text in Pi's content-block array shape (AgentToolResult).
    return { content: [{ type: "text", text: rendered.content }], details: rendered.hits };
  }

  async function statsCommand(): Promise<CommandResult> {
    const { result } = await ensureIndex();
    return { content: formatStats(result, config) }; // FR-INSPECT-STATS
  }

  async function queryCommand(query: string): Promise<CommandResult> {
    const { result, embedder } = await ensureIndex();
    const hits = await retrieve(result.store, config, embedder, query); // FR-INSPECT-QUERY (no model call)
    return { content: formatRetrieval(query, hits) };
  }

  /** Build the `rag_search` tool parameter schema from the host's TypeBox builder. */
  function buildSchema(pi: PiExtensionApi): unknown {
    const T = pi.Type;
    if (T) {
      return T.Object({ query: T.String(), topK: T.Optional(T.Number()) });
    }
    // Fallback plain schema when the host does not expose a TypeBox builder.
    return {
      type: "object",
      properties: { query: { type: "string" }, topK: { type: "number" } },
      required: ["query"],
    };
  }

  function register(pi: PiExtensionApi): void {
    pi.on("session_start", async () => {
      await rebuild(); // FR-PI-BUILDONSTART: build once per session
      console.log("rag: index built for this session");
    });

    pi.registerTool({
      name: "rag_search",
      label: "RAG search",
      description:
        "Search the indexed corpus for chunks relevant to a query and return them as " +
        "structured hits (source, score, text). Call this to ground answers in the corpus.",
      parameters: buildSchema(pi), // FR-AGENT-REGISTERTOOL
      execute: (_toolCallId, params, signal) => {
        console.log("rag: rag_search invoked");
        return search(params, signal);
      },
    });

    pi.registerCommand("rag-stats", {
      description: "Show RAG index statistics and configuration",
      handler: () => statsCommand(),
    });
    pi.registerCommand("rag-query", {
      description: "Retrieve and print chunks for a query without calling the model",
      handler: (args: string) => queryCommand(args),
    });
  }

  return {
    config,
    registry,
    register,
    ensureIndex,
    rebuild,
    getBuildCount: () => buildCount,
    getState: () => state,
    search,
    statsCommand,
    queryCommand,
  };
}

/** Default export: the Pi extension factory (FR-PI-REGISTER). */
export default function ragExtension(pi: PiExtensionApi): void {
  // Pi does not read ./.env or ~/.env itself, so load them here (like the CLI)
  // to make secrets such as OPENAI_API_KEY available to network embedders.
  loadDotenv();
  createRagExtension({ config: loadConfigFromFile() }).register(pi);
}
