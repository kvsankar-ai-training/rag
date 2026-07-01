/**
 * End-to-end RAG: retrieve chunks, then ask the Pi coding agent (in
 * non-interactive print mode) to answer the question grounded in those chunks.
 *
 *   npm run ask -- "who won the Nottingham test?"
 *   npm run ask -- --model openai-codex/gpt-5.5 "who won the Nottingham test?"
 *   npm run ask -- --timeout 300 "who won the Nottingham test?"
 *
 * This is the full RAG loop: retrieval (this project) + generation (Pi as the
 * upstream agent). The `rag-query` / `npm run query` path shows only retrieval;
 * this path feeds the retrieved context to a real model and prints its answer.
 *
 * By default this asks Pi to use the Codex provider (ChatGPT subscription),
 * which is far faster than a large local Ollama model. Override with --model
 * (canonical `provider/modelId` reference) or the PI_RAG_MODEL env var.
 */
import { spawn } from "node:child_process";
import { writeFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { resolveConfig } from "./config.js";
import { defaultRegistry } from "./embedder.js";
import { buildIndex, retrieve } from "./pipeline.js";
import { loadConfigFromFile } from "./loadConfig.js";
import { loadDotenv } from "./loadEnv.js";
import { SearchHit } from "./vectorStore.js";

/** Default Pi model reference: Codex (ChatGPT subscription). */
const DEFAULT_MODEL = "openai-codex/gpt-5.5";
/** Default time (seconds) to wait for Pi before giving up. */
const DEFAULT_TIMEOUT_SECONDS = 240;

interface AskArgs {
  query: string;
  model: string;
  timeoutSeconds: number;
}

/** Parse --model / --timeout flags out of argv; the rest is the question. */
function parseArgs(argv: string[]): AskArgs {
  let model = process.env.PI_RAG_MODEL?.trim() || DEFAULT_MODEL;
  let timeoutSeconds = DEFAULT_TIMEOUT_SECONDS;
  const rest: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--model" && i + 1 < argv.length) {
      model = argv[++i];
    } else if (arg === "--timeout" && i + 1 < argv.length) {
      const parsed = Number(argv[++i]);
      if (Number.isFinite(parsed) && parsed > 0) timeoutSeconds = parsed;
    } else {
      rest.push(arg);
    }
  }

  return { query: rest.join(" ").trim(), model, timeoutSeconds };
}

/** Build the grounded prompt sent to Pi (the upstream agent). */
function buildPrompt(query: string, hits: SearchHit[]): string {
  const context = hits
    .map((h, i) => `[${i + 1}] source=${h.docId} score=${h.score.toFixed(4)}\n${h.text}`)
    .join("\n\n---\n\n");
  return [
    "Answer the question using ONLY the retrieved news context below.",
    "If the answer is not present in the context, say you don't know.",
    "Be concise and cite the source file name(s) you used.",
    "",
    "# Retrieved context",
    context,
    "",
    "# Question",
    query,
    "",
    "# Answer",
  ].join("\n");
}

async function main(): Promise<void> {
  loadDotenv();
  const { query, model, timeoutSeconds } = parseArgs(process.argv.slice(2));
  if (!query) {
    console.error('usage: npm run ask -- [--model <provider/model>] [--timeout <seconds>] "your question here"');
    process.exitCode = 1;
    return;
  }

  const config = resolveConfig(loadConfigFromFile());
  const registry = defaultRegistry();

  // --- Retrieval (this project) ---
  const result = await buildIndex(config, registry);
  for (const error of result.errors) console.error(`error: ${error}`);
  const embedder = registry.get(config.embedderName);
  const hits = await retrieve(result.store, config, embedder, query);

  if (hits.length === 0) {
    console.log("No relevant context was retrieved, so no question was sent to the model.");
    return;
  }

  console.log(`Retrieved ${hits.length} chunk(s): ${hits.map((h) => h.docId).join(", ")}`);
  console.log(`Asking Pi (print mode, model=${model}, timeout=${timeoutSeconds}s)...\n`);

  // --- Generation (Pi as the upstream agent) ---
  const prompt = buildPrompt(query, hits);
  const tmpFile = path.join(os.tmpdir(), `rag-ask-${Date.now()}.md`);
  writeFileSync(tmpFile, prompt, "utf-8");

  // `@file` loads the file contents as the prompt; -p is non-interactive;
  // --no-session keeps the run ephemeral; --model selects the provider/model.
  // shell:true lets Windows resolve pi.cmd.
  const command = `pi -p --no-session --model "${model}" "@${tmpFile}"`;
  const child = spawn(command, {
    shell: true,
    stdio: ["ignore", "inherit", "inherit"],
    env: { ...process.env, PI_SKIP_VERSION_CHECK: "1", PI_TELEMETRY: "0" },
  });

  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    child.kill();
  }, timeoutSeconds * 1000);

  await new Promise<void>((resolve) => {
    child.on("error", (err) => {
      console.error(
        `Failed to launch pi: ${err.message}\n` +
          "Ensure Pi is installed and you are authenticated (run `pi` then `/login`).",
      );
      process.exitCode = 1;
      resolve();
    });
    child.on("close", (code) => {
      if (timedOut) {
        console.error(
          `\nPi did not respond within ${timeoutSeconds}s and was stopped.\n` +
            "Try a faster model with --model, or raise the limit with --timeout <seconds>.",
        );
        process.exitCode = 1;
      } else if (code !== 0) {
        process.exitCode = code ?? 1;
      }
      resolve();
    });
  });

  clearTimeout(timer);
  rmSync(tmpFile, { force: true });
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
