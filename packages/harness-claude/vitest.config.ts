import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    name: "harness-claude",
    include: ["src/**/*.test.ts"],
  },
});
