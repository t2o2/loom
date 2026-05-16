import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    name: "store-lance",
    include: ["src/**/*.test.ts"],
  },
});
