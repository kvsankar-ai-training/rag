/**
 * Opt-in, network-backed embedder using OpenAI's embeddings API (e.g.
 * `text-embedding-3-small`). This module is deliberately separate from the
 * default offline pipeline: it is selected only when configuration names it
 * (`embedderName: "openai-3-small"`), so the default pipeline keeps operating
 * without network access (G-3, NFR-1). Embedding vectors are scaled to unit
 * length to satisfy FR-12, matching the deterministic embedder.
 *
 * Requires an API key in `OPENAI_API_KEY` (a platform key, distinct from any
 * Pi/Codex login). The key is read lazily, so constructing or registering this
 * embedder never touches the network.
 */
import { ConfigError } from "./config.js";
import { Embedder, normalize } from "./embedder.js";

export interface OpenAIEmbedderOptions {
  apiKey?: string;
  model?: string;
  dimensions?: number;
  baseUrl?: string;
  /** Injectable fetch, primarily for offline testing. */
  fetchImpl?: typeof fetch;
}

export class OpenAIEmbedder implements Embedder {
  readonly name = "openai-3-small";
  readonly dimensions: number;
  private readonly model: string;
  private readonly baseUrl: string;
  private readonly explicitKey?: string;
  private readonly fetchImpl: typeof fetch;
  /** OpenAI accepts many inputs per request; cap each batch for safety. */
  private static readonly BATCH_SIZE = 100;

  constructor(options: OpenAIEmbedderOptions = {}) {
    this.model = options.model ?? "text-embedding-3-small";
    this.dimensions = options.dimensions ?? 1536;
    this.baseUrl = options.baseUrl ?? "https://api.openai.com/v1";
    this.explicitKey = options.apiKey;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
  }

  private apiKey(): string {
    const key = this.explicitKey ?? process.env.OPENAI_API_KEY;
    if (!key) {
      throw new ConfigError(
        `embedder "${this.name}" requires an OpenAI API key; set OPENAI_API_KEY in the environment`,
      );
    }
    return key;
  }

  async embed(text: string): Promise<number[]> {
    const [vector] = await this.embedMany([text]);
    return vector;
  }

  async embedMany(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    const vectors: number[][] = [];
    for (let i = 0; i < texts.length; i += OpenAIEmbedder.BATCH_SIZE) {
      const batch = texts.slice(i, i + OpenAIEmbedder.BATCH_SIZE);
      vectors.push(...(await this.requestBatch(batch)));
    }
    return vectors;
  }

  private async requestBatch(batch: string[]): Promise<number[][]> {
    const response = await this.fetchImpl(`${this.baseUrl}/embeddings`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${this.apiKey()}`,
      },
      body: JSON.stringify({
        model: this.model,
        input: batch,
        dimensions: this.dimensions,
        encoding_format: "float",
      }),
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw new Error(
        `OpenAI embeddings request failed (${response.status} ${response.statusText}): ${detail.slice(0, 300)}`,
      );
    }
    const payload = (await response.json()) as {
      data: { embedding: number[]; index: number }[];
    };
    // Preserve input order, then unit-normalize each vector (FR-12).
    return [...payload.data]
      .sort((a, b) => a.index - b.index)
      .map((item) => normalize(item.embedding));
  }
}
