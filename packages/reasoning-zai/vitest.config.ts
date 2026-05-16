import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    name: "reasoning-zai",
    include: ["src/**/*.test.ts"],
  },
});
