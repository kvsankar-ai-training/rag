/** Shared fixtures and helpers for the acceptance tests. */
import { mkdtemp, mkdir, writeFile, readdir, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Absolute path to the repository root (the test dir's parent). */
export const repoRoot = fileURLToPath(new URL("..", import.meta.url));

/** Absolute path to the shipped teaching corpus. */
export const corpusDir = path.join(repoRoot, "corpus");

/** Create a throwaway corpus directory populated with the given files. */
export async function makeCorpus(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "rag-test-"));
  for (const [name, content] of Object.entries(files)) {
    const full = path.join(dir, name);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, content, "utf-8");
  }
  return dir;
}

/** Create an empty throwaway directory. */
export async function makeEmptyDir(): Promise<string> {
  return mkdtemp(path.join(os.tmpdir(), "rag-empty-"));
}

/** Read every TypeScript source file under src/ as { name, text }. */
export async function readSrcFiles(): Promise<{ name: string; text: string }[]> {
  const dir = path.join(repoRoot, "src");
  const names = (await readdir(dir)).filter((n) => n.endsWith(".ts"));
  return Promise.all(
    names.map(async (name) => ({
      name,
      text: await readFile(path.join(dir, name), "utf-8"),
    })),
  );
}
