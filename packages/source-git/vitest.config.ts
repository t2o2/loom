import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    name: "source-git",
    include: ["src/**/*.test.ts"],
  },
});
