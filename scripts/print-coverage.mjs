// Reads coverage/coverage-summary.json (written by vitest's json-summary
// reporter) and prints a single labeled line that the SDLC code checker can
// parse, e.g. "Coverage: 92.3%". Run after `vitest run --coverage`.
import { readFile } from "node:fs/promises";
import path from "node:path";

const summaryPath = path.join("coverage", "coverage-summary.json");

try {
  const raw = await readFile(summaryPath, "utf-8");
  const summary = JSON.parse(raw);
  const pct = summary.total?.lines?.pct;
  if (typeof pct !== "number") {
    console.error(`No total.lines.pct found in ${summaryPath}`);
    process.exit(1);
  }
  console.log(`Coverage: ${pct}%`);
} catch (err) {
  console.error(`Failed to read coverage summary: ${err.message}`);
  process.exit(1);
}
