/**
 * Pi coding-agent extension that injects retrieved context before each turn
 * (FR-23..FR-30).
 *
 * The Pi host calls the default export with its ExtensionAPI. To stay offline
 * with no third-party runtime dependency (NFR-1), we describe the small slice
 * of that API we use with local structural interfaces instead of importing the
 * `@earendil-works/pi-coding-agent` types. The shapes match Pi's documented API:
 *   - `before_agent_start` carries `event.prompt` and may return `{ message }`.
 *   - `pi.registerCommand(name, spec)` registers a slash command.
 */
import { RagConfig, resolveConfig } from "./config.js";
import { Embedder, EmbedderRegistry } from "./embedder.js";
import { shellRegistry } from "./registry.js";
import { formatContext, formatRetrieval, formatStats } from "./format.js";
import { IndexResult, buildIndex, retrieve } from "./pipeline.js";
import { loadConfigFromFile } from "./loadConfig.js";
import { createStore } from "./storeFactory.js";

/** Persistent context message injected into a Pi turn (matches Pi's shape). */
export interface InjectedMessage {
  customType: string;
  content: string;
  display: boolean;
}

export interface BeforeAgentStartEvent {
  prompt: string;
}

export interface BeforeAgentStartResult {
  message?: InjectedMessage;
}

export interface CommandResult {
  content: string;
}

export interface CommandSpec {
  description: string;
  handler: (args: string) => Promise<CommandResult> | CommandResult;
}

/** Minimal structural view of Pi's ExtensionAPI (only what this extension uses). */
export interface PiExtensionApi {
  on(event: string, handler: (event: any, ctx?: any) => any): void;
  registerCommand(name: string, spec: CommandSpec): void;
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
  beforeAgentStart(event: BeforeAgentStartEvent): Promise<BeforeAgentStartResult>;
  statsCommand(): Promise<CommandResult>;
  queryCommand(query: string): Promise<CommandResult>;
}

/**
 * Create a RAG extension instance. Returns both the Pi `register` hook and the
 * underlying behavior so each piece is testable without a running Pi (NFR-4).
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

  async function beforeAgentStart(
    event: BeforeAgentStartEvent,
  ): Promise<BeforeAgentStartResult> {
    const { result, embedder } = await ensureIndex();
    const hits = await retrieve(result.store, config, embedder, event.prompt); // FR-25
    if (hits.length === 0) return {}; // FR-28: no injection, turn proceeds unchanged
    return {
      message: {
        customType: "rag-context",
        content: formatContext(hits), // FR-26, FR-27
        display: true,
      },
    };
  }

  async function statsCommand(): Promise<CommandResult> {
    const { result } = await ensureIndex();
    return { content: formatStats(result, config) }; // FR-29
  }

  async function queryCommand(query: string): Promise<CommandResult> {
    const { result, embedder } = await ensureIndex();
    const hits = await retrieve(result.store, config, embedder, query); // FR-30 (no model call)
    return { content: formatRetrieval(query, hits) };
  }

  function register(pi: PiExtensionApi): void {
    pi.on("session_start", async () => {
      await rebuild(); // FR-24: build once per session
    });
    pi.on("before_agent_start", (event: BeforeAgentStartEvent) => beforeAgentStart(event));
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
    beforeAgentStart,
    statsCommand,
    queryCommand,
  };
}

/** Default export: the Pi extension factory (FR-23). */
export default function ragExtension(pi: PiExtensionApi): void {
  createRagExtension({ config: loadConfigFromFile() }).register(pi);
}
