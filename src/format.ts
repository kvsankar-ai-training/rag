/**
 * Formatting helpers for retrieved context and inspection output
 * (FR-27, FR-29, FR-30).
 */
import { IndexResult } from "./pipeline.js";
import { RagConfig } from "./config.js";
import { Hit, SearchHit } from "./vectorStore.js";

/** A rendered tool result: the text the model reads plus the raw structured hits. */
export interface RenderedHits {
  /** Model-facing text block placed in the tool `content` (FR-AGENT-TOOLHITS). */
  content: string;
  /** Raw structured hits placed in the tool `details` (FR-AGENT-TOOLHITS, FR-AGENT-TOOLEMPTY). */
  hits: Hit[];
}

/**
 * Render retrieved hits for the agent search tool: the model-facing text block
 * (source and score per hit, or an explicit no-results message when empty) plus
 * the raw structured hits the extension places in the tool `details`
 * (FR-AGENT-TOOLHITS, FR-AGENT-TOOLEMPTY).
 */
export function renderHits(query: string, hits: Hit[]): RenderedHits {
  return { content: formatRetrieval(query, hits), hits };
}

/** Format retrieved chunks for injection into a Pi turn (FR-27). */
export function formatContext(hits: SearchHit[]): string {
  const blocks = hits.map(
    (hit, i) =>
      `[${i + 1}] source=${hit.docId} score=${hit.score.toFixed(4)}\n${hit.text}`,
  );
  return (
    `Retrieved context for this turn (${hits.length} chunk(s)):\n\n` +
    blocks.join("\n\n---\n\n")
  );
}

/** Render index statistics and the active configuration (FR-29). */
export function formatStats(result: IndexResult, config: RagConfig): string {
  const lines = [
    "RAG index statistics",
    `  documents indexed : ${result.stats.documents}`,
    `  chunks indexed    : ${result.stats.chunks}`,
    `  skipped files     : ${result.skipped.length}`,
    `  warnings          : ${result.warnings.length}`,
    `  errors            : ${result.errors.length}`,
    "Active configuration",
    `  corpusPath   : ${config.corpusPath}`,
    `  chunkSize    : ${config.chunkSize}`,
    `  chunkOverlap : ${config.chunkOverlap}`,
    `  topK         : ${config.topK}`,
    `  minScore     : ${config.minScore}`,
    `  embedderName : ${config.embedderName}`,
  ];
  return lines.join("\n");
}

/** Render the chunks retrieved for a query (FR-30). */
export function formatRetrieval(query: string, hits: SearchHit[]): string {
  if (hits.length === 0) {
    return `No chunks retrieved for query: ${query}`;
  }
  const blocks = hits.map(
    (hit, i) =>
      `#${i + 1}  source=${hit.docId}  score=${hit.score.toFixed(4)}\n${hit.text}`,
  );
  return `Retrieved ${hits.length} chunk(s) for query: ${query}\n\n` + blocks.join("\n\n");
}
