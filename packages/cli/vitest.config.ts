import { defineConfig } from "vitest/config";

export default defineConfig({
  esbuild: {
    jsx: "automatic",
    jsxImportSource: "react",
  },
  test: {
    name: "cli",
    include: ["src/**/*.test.{ts,tsx}"],
    environment: "node",
  },
});
