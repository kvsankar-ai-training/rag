/**
 * Command-line entry point so learners can run the pipeline outside Pi
 * (supports NFR-9 documented usage).
 *
 *   npm run index                       -> build the index and print statistics
 *   npm run index -- --corpus <dir>     -> build from a specific corpus folder
 *   npm run query -- "text"             -> retrieve and print chunks for a query
 *   npm run query -- --corpus <dir> "text"
 *   convert-pdf --out <dir> <file.pdf...> -> convert PDFs to Markdown
 */
import { resolveConfig } from "./config.js";
import { shellRegistry } from "./registry.js";
import { formatRetrieval, formatStats } from "./format.js";
import { buildIndex, retrieve } from "./pipeline.js";
import { loadConfigFromFile } from "./loadConfig.js";
import { loadDotenv } from "./loadEnv.js";
import { convertPdfs } from "./pdfConvert.js";
import { createStore } from "./storeFactory.js";

/** Pull `--corpus <path>` out of an argument list, returning it and the rest. */
function extractCorpusOption(args: string[]): { corpusPath?: string; rest: string[] } {
  const rest: string[] = [];
  let corpusPath: string | undefined;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--corpus" && i + 1 < args.length) {
      corpusPath = args[++i];
    } else {
      rest.push(args[i]);
    }
  }
  return { corpusPath, rest };
}

/** Split a `convert-pdf` argument list into an optional --out dir and inputs. */
function parseConvertArgs(args: string[]): { outDir?: string; inputs: string[] } {
  const inputs: string[] = [];
  let outDir: string | undefined;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--out") {
      outDir = args[++i];
    } else {
      inputs.push(args[i]);
    }
  }
  return { outDir, inputs };
}

async function main(): Promise<void> {
  loadDotenv();
  const [command, ...rest] = process.argv.slice(2);
  const config = resolveConfig(loadConfigFromFile());
  const registry = shellRegistry();

  if (command === "index") {
    const { corpusPath } = extractCorpusOption(rest);
    const activeConfig = corpusPath ? { ...config, corpusPath } : config;
    const embedder = registry.get(activeConfig.embedderName);
    const store = await createStore(activeConfig, {
      embedderName: embedder.name,
      dimensions: embedder.dimensions,
    });
    const result = await buildIndex(activeConfig, registry, store);
    console.log(formatStats(result, activeConfig));
    for (const warning of result.warnings) console.warn(`warning: ${warning}`);
    for (const error of result.errors) console.error(`error: ${error}`);
    if (result.skipped.length > 0) {
      console.log(`skipped (unsupported): ${result.skipped.join(", ")}`);
    }
    return;
  }

  if (command === "query") {
    const { corpusPath, rest: queryParts } = extractCorpusOption(rest);
    const activeConfig = corpusPath ? { ...config, corpusPath } : config;
    const query = queryParts.join(" ").trim();
    if (!query) {
      console.error('usage: npm run query -- [--corpus <dir>] "your question here"');
      process.exitCode = 1;
      return;
    }
    const embedder = registry.get(activeConfig.embedderName);
    const store = await createStore(activeConfig, {
      embedderName: embedder.name,
      dimensions: embedder.dimensions,
    });
    const result = await buildIndex(activeConfig, registry, store);
    const hits = await retrieve(result.store, activeConfig, embedder, query);
    console.log(formatRetrieval(query, hits));
    return;
  }

  if (command === "convert-pdf") {
    const { outDir, inputs } = parseConvertArgs(rest);
    if (inputs.length === 0) {
      console.error("usage: convert-pdf [--out <dir>] <file.pdf> [more.pdf ...]");
      process.exitCode = 1;
      return;
    }
    const target = outDir ?? config.corpusPath;
    const results = await convertPdfs(inputs, target);
    for (const result of results) {
      if (result.markdownPath) {
        console.log(`converted ${result.input} -> ${result.markdownPath}`);
      } else {
        console.log(`skipped ${result.input}: ${result.reason}`);
      }
    }
    return;
  }

  console.error('usage: npm run index [-- --corpus <dir>] | npm run query -- [--corpus <dir>] "your question"');
  process.exitCode = 1;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
