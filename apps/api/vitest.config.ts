import { readFileSync } from "node:fs";
import { defineConfig } from "vitest/config";

// The worker imports prompt files as strings (wrangler rule for *.md); mirror that here.
const markdownAsText = {
  name: "markdown-as-text",
  enforce: "pre" as const,
  load(id: string) {
    const path = id.split("?")[0]!;
    if (path.endsWith(".md")) return `export default ${JSON.stringify(readFileSync(path, "utf8"))};`;
    return null;
  },
};

export default defineConfig({
  plugins: [markdownAsText],
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    testTimeout: 30_000,
  },
});
