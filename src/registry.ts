/**
 * Shell registry composition (LAYER-SHELL, DEC-REGISTRY). The pure core
 * (src/embedder.ts) seeds a registry with only the deterministic embedder; this
 * module adds the network-backed OpenAI adapter (COMP-OPENAI) so entry points
 * get both without the core ever importing any transport (C-CORE-PURE).
 */
import { EmbedderRegistry, defaultRegistry } from "./embedder.js";
import { OpenAIEmbedder } from "./openaiEmbedder.js";

/** A registry holding the deterministic core embedder plus the OpenAI adapter. */
export function shellRegistry(): EmbedderRegistry {
  return defaultRegistry().register(new OpenAIEmbedder());
}
