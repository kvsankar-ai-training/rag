/**
 * Minimal, dependency-free `.env` loader (keeps NFR-1: no third-party runtime
 * packages, no network). Reads `KEY=VALUE` lines and populates `process.env`
 * for any variable not already set, so real environment variables always win.
 *
 * Precedence (highest first): existing process.env > local ./.env > ~/.env.
 * This lets a project-local override sit alongside the home-level default that
 * holds shared secrets such as OPENAI_API_KEY.
 */
import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/** Parse `.env` text into key/value pairs (ignores comments and blanks). */
export function parseEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === "" || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    if (!key) continue;
    let value = line.slice(eq + 1).trim();
    // Strip a single layer of matching surrounding quotes.
    if (value.length >= 2 && (value[0] === '"' || value[0] === "'") && value.at(-1) === value[0]) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

/** Apply pairs to process.env without overwriting variables already set. */
function applyIfAbsent(pairs: Record<string, string>): void {
  for (const [key, value] of Object.entries(pairs)) {
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

/**
 * Load `./.env` then `~/.env` into process.env, filling only absent variables.
 * Missing files are ignored. Safe to call once at startup.
 */
export function loadDotenv(): void {
  const candidates = [path.resolve(process.cwd(), ".env"), path.join(os.homedir(), ".env")];
  for (const file of candidates) {
    try {
      applyIfAbsent(parseEnv(readFileSync(file, "utf-8")));
    } catch {
      // No file (or unreadable) — skip silently; env vars remain as-is.
    }
  }
}
