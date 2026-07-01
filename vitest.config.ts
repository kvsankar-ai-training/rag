import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    coverage: {
      provider: "v8",
      reporter: ["text-summary", "json-summary"],
      reportsDirectory: "coverage",
      // Coverage is measured over the core RAG pipeline. The thin CLI entry
      // points (COMP-CLI, COMP-ASK) are exercised manually and via smoke runs
      // per design.md Test Strategy, so they are excluded from the line target.
      include: ["src/**/*.ts"],
      exclude: ["src/cli.ts", "src/ask.ts"],
    },
  },
});
