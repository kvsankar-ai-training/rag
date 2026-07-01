/**
 * Command-line entry point so learners can run the pipeline outside Pi
 * (supports NFR-9 documented usage).
 *
 *   npm run index            -> build the index and print statistics
 *   npm run query -- "text"  -> retrieve and print chunks for a query
 */
import { resolveConfig } from "./config.js";
import { defaultRegistry } from "./embedder.js";
import { formatRetrieval, formatStats } from "./format.js";
import { buildIndex, retrieve } from "./pipeline.js";
import { loadConfigFromFile } from "./loadConfig.js";
import { loadDotenv } from "./loadEnv.js";

async function main(): Promise<void> {
  loadDotenv();
  const [command, ...rest] = process.argv.slice(2);
  const config = resolveConfig(loadConfigFromFile());
  const registry = defaultRegistry();

  if (command === "index") {
    const result = await buildIndex(config, registry);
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
    const result = await buildIndex(config, registry);
    const embedder = registry.get(config.embedderName);
    const hits = await retrieve(result.store, config, embedder, query);
    console.log(formatRetrieval(query, hits));
    return;
  }

  console.error('usage: npm run index | npm run query -- "your question"');
  process.exitCode = 1;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
