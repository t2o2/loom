import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    name: "harness-oss",
    include: ["src/**/*.test.ts"],
  },
});
