/**
 * Document loading from the corpus directory (FR-1..FR-5).
 * Uses only Node.js built-in modules to stay offline (NFR-1).
 */
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";

/** Supported text extensions (OOS-2: only plain text and Markdown). */
export const SUPPORTED_EXTENSIONS = [".txt", ".md"];

/** Raised when the corpus directory does not exist (FR-4). */
export class CorpusNotFoundError extends Error {
  constructor(public readonly corpusPath: string) {
    super(`corpus directory not found: ${corpusPath}`);
    this.name = "CorpusNotFoundError";
  }
}

export interface LoadedDocument {
  /** Stable id derived from the path relative to the corpus directory (FR-2). */
  id: string;
  text: string;
}

export interface LoadResult {
  documents: LoadedDocument[];
  /** Relative paths of files skipped for an unsupported extension (FR-3). */
  skipped: string[];
  /** Non-fatal warnings, e.g. an empty corpus (FR-5). */
  warnings: string[];
}

function toPosix(relativePath: string): string {
  return relativePath.split(path.sep).join("/");
}

async function walk(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await walk(full)));
    } else if (entry.isFile()) {
      files.push(full);
    }
  }
  return files;
}

/** Load every supported document under corpusPath (FR-1..FR-5). */
export async function loadCorpus(corpusPath: string): Promise<LoadResult> {
  let info;
  try {
    info = await stat(corpusPath);
  } catch {
    throw new CorpusNotFoundError(corpusPath);
  }
  if (!info.isDirectory()) {
    throw new CorpusNotFoundError(corpusPath);
  }

  const files = (await walk(corpusPath)).sort();
  const documents: LoadedDocument[] = [];
  const skipped: string[] = [];

  for (const file of files) {
    const rel = toPosix(path.relative(corpusPath, file));
    const ext = path.extname(file).toLowerCase();
    if (!SUPPORTED_EXTENSIONS.includes(ext)) {
      skipped.push(rel); // FR-3
      continue;
    }
    const text = await readFile(file, "utf-8");
    documents.push({ id: rel, text }); // FR-1, FR-2
  }

  const warnings: string[] = [];
  if (documents.length === 0) {
    warnings.push(`no supported documents found in ${corpusPath}`); // FR-5
  }

  return { documents, skipped, warnings };
}
