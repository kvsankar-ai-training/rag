/**
 * Fixed-size character chunking with overlap (FR-6..FR-8).
 */

export interface Chunk {
  /** Source document id (FR-8). */
  docId: string;
  /** Zero-based character offset where this chunk begins (FR-8). */
  start: number;
  text: string;
}

/**
 * Split text into chunks of at most chunkSize characters (FR-6), with each
 * consecutive pair overlapping by `overlap` characters (FR-7). Each chunk
 * records its source id and start offset (FR-8).
 *
 * Caller is responsible for validating that overlap < chunkSize (FR-9).
 */
export function chunkText(
  docId: string,
  text: string,
  chunkSize: number,
  overlap: number,
): Chunk[] {
  if (text.length === 0) return [];

  const step = chunkSize - overlap;
  const chunks: Chunk[] = [];
  let pos = 0;

  while (pos < text.length) {
    const end = Math.min(pos + chunkSize, text.length);
    chunks.push({ docId, start: pos, text: text.slice(pos, end) });
    if (end >= text.length) break;
    pos += step;
  }

  return chunks;
}
