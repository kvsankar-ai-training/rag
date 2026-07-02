/**
 * Persistent pgvector-backed vector store (COMP-PGVECTORSTORE) implementing the
 * async IFACE-VECTORSTORE against PostgreSQL + pgvector: connect, ensure the
 * extension/schema, guard the embedder + dimension, replace the corpus
 * transactionally, upsert vectors, and query by cosine similarity
 * (`score = 1 - (embedding <=> $1)`). Rows persist across runs.
 * Requirements: FR-STORE-CONNECT/ENSURESCHEMA/DIMCHECK/UPSERT/QUERYSIMILARITY/
 * PERSISTACROSSRUNS, NFR-STORE-PARITY.
 */
import pg from "pg";
import pgvector from "pgvector/pg";
import { ConfigError } from "./config.js";
import { SearchHit, StoreMeta, StoredChunk, VectorStore } from "./vectorStore.js";

const CHUNK_TABLE = "rag_chunks";
const META_TABLE = "rag_store_meta";

/** A vector store backed by PostgreSQL + pgvector (an IFACE-VECTORSTORE implementer). */
export class PgVectorStore implements VectorStore {
  private readonly client: pg.Client;
  private connected = false;

  constructor(connectionString: string) {
    this.client = new pg.Client({ connectionString, connectionTimeoutMillis: 5000 });
  }

  /**
   * Connect, ensure the extension and schema, and record or verify the
   * embedder/dimension guard. Existing rows are preserved so a later run can
   * query without rebuilding (FR-STORE-ENSURESCHEMA, FR-STORE-DIMCHECK).
   */
  async init(meta: StoreMeta): Promise<void> {
    await this.client.connect(); // FR-STORE-CONNECT (throws on an unreachable database)
    this.connected = true;
    await this.client.query("CREATE EXTENSION IF NOT EXISTS vector");
    await pgvector.registerTypes(this.client);

    await this.client.query(
      `CREATE TABLE IF NOT EXISTS ${META_TABLE} (
         id int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
         embedder_name text NOT NULL,
         dimensions int NOT NULL
       )`,
    );

    const existing = await this.client.query(
      `SELECT embedder_name, dimensions FROM ${META_TABLE} WHERE id = 1`,
    );
    if (existing.rows.length > 0) {
      const row = existing.rows[0];
      if (row.embedder_name !== meta.embedderName || row.dimensions !== meta.dimensions) {
        // FR-STORE-DIMCHECK: refuse to mix vectors from a different embedder/dimension.
        throw new ConfigError(
          `pgvector store already holds embedder "${row.embedder_name}" ` +
            `(dimension ${row.dimensions}) but this run uses "${meta.embedderName}" ` +
            `(dimension ${meta.dimensions}); use a matching embedder or reset the store`,
        );
      }
    } else {
      await this.client.query(
        `INSERT INTO ${META_TABLE} (id, embedder_name, dimensions) VALUES (1, $1, $2)`,
        [meta.embedderName, meta.dimensions],
      );
    }

    await this.client.query(
      `CREATE TABLE IF NOT EXISTS ${CHUNK_TABLE} (
         id text PRIMARY KEY,
         doc_id text NOT NULL,
         start_offset int NOT NULL,
         chunk_text text NOT NULL,
         embedding vector(${meta.dimensions}) NOT NULL
       )`,
    );
  }

  /** Replace the full corpus in one transaction so stale rows do not linger. */
  async replaceCorpus(records: StoredChunk[]): Promise<void> {
    try {
      await this.client.query("BEGIN");
      await this.client.query(`DELETE FROM ${CHUNK_TABLE}`);
      await this.insertRows(records);
      await this.client.query("COMMIT");
    } catch (error) {
      await this.client.query("ROLLBACK");
      throw error;
    }
  }

  /** Insert new chunks or replace existing ones by id (FR-STORE-UPSERT). */
  async upsert(records: StoredChunk[]): Promise<void> {
    await this.insertRows(records);
  }

  private async insertRows(records: StoredChunk[]): Promise<void> {
    for (const record of records) {
      await this.client.query(
        `INSERT INTO ${CHUNK_TABLE} (id, doc_id, start_offset, chunk_text, embedding)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (id) DO UPDATE SET
           doc_id = EXCLUDED.doc_id,
           start_offset = EXCLUDED.start_offset,
           chunk_text = EXCLUDED.chunk_text,
           embedding = EXCLUDED.embedding`,
        [record.id, record.docId, record.start, record.text, pgvector.toSql(record.vector)],
      );
    }
  }

  /**
   * Return at most `topK` chunks scoring at or above `minScore`, ordered by
   * descending cosine similarity with a Unicode-codepoint id tie-break
   * (`id COLLATE "C"`), matching InMemoryVectorStore exactly (NFR-STORE-PARITY).
   * A zero-magnitude query yields [].
   */
  async query(vector: number[], topK: number, minScore: number): Promise<SearchHit[]> {
    let norm = 0;
    for (const value of vector) norm += value * value;
    if (norm === 0) return []; // parity with FR-RETR-ZEROVECTOR

    const embedding = pgvector.toSql(vector);
    const result = await this.client.query(
      `SELECT id, doc_id, start_offset, chunk_text, 1 - (embedding <=> $1) AS score
       FROM ${CHUNK_TABLE}
       WHERE 1 - (embedding <=> $1) >= $2
       ORDER BY embedding <=> $1 ASC, id COLLATE "C" ASC
       LIMIT $3`,
      [embedding, minScore, topK],
    );
    return result.rows.map((row) => ({
      id: row.id,
      docId: row.doc_id,
      start: row.start_offset,
      text: row.chunk_text,
      score: Number(row.score),
    }));
  }

  /** Close the database connection. */
  async close(): Promise<void> {
    if (this.connected) {
      this.connected = false;
      await this.client.end();
    }
  }
}
