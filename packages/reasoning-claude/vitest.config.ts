import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    name: "reasoning-claude",
    include: ["src/**/*.test.ts"],
  },
});
