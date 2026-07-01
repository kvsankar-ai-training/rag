/**
 * Optional `rag.config.json` loader so learners can tweak settings without code
 * (FR-31). Reads from the current working directory; absent file yields {} so
 * defaults apply. Uses only Node.js built-ins (NFR-1).
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { RagConfig } from "./config.js";

export function loadConfigFromFile(
  file: string = path.join(process.cwd(), "rag.config.json"),
): Partial<RagConfig> {
  let raw: string;
  try {
    raw = readFileSync(file, "utf-8");
  } catch {
    return {};
  }
  const parsed = JSON.parse(raw) as Partial<RagConfig>;
  return parsed ?? {};
}
