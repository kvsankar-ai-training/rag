/**
 * Command-line entry point so learners can run the pipeline outside Pi
 * (supports NFR-9 documented usage).
 *
 *   npm run index            -> build the index and print statistics
 *   npm run query -- "text"  -> retrieve and print chunks for a query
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
    const embedder = registry.get(config.embedderName);
    const store = await createStore(config, {
      embedderName: embedder.name,
      dimensions: embedder.dimensions,
    });
    const result = await buildIndex(config, registry, store);
    console.log(formatStats(result, config));
    for (const warning of result.warnings) console.warn(`warning: ${warning}`);
    for (const error of result.errors) console.error(`error: ${error}`);
    if (result.skipped.length > 0) {
      console.log(`skipped (unsupported): ${result.skipped.join(", ")}`);
    }
    return;
  }

  if (command === "query") {
    const query = rest.join(" ").trim();
    if (!query) {
      console.error('usage: npm run query -- "your question here"');
      process.exitCode = 1;
      return;
    }
    const embedder = registry.get(config.embedderName);
    const store = await createStore(config, {
      embedderName: embedder.name,
      dimensions: embedder.dimensions,
    });
    const result = await buildIndex(config, registry, store);
    const hits = await retrieve(result.store, config, embedder, query);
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

  console.error('usage: npm run index | npm run query -- "your question"');
  process.exitCode = 1;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
