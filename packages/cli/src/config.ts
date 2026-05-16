import { join } from "path";
import type { HarnessAdapter } from "@loom/core";
import type { EmbedFn } from "@loom/store-lance";

export interface LoomConfig {
  harnessAdapters?: Record<string, HarnessAdapter>;
  embed?: EmbedFn;
}

export async function loadConfig(workingDir: string): Promise<LoomConfig> {
  const configPath = join(workingDir, "loom.config.js");
  try {
    const mod = (await import(configPath)) as { default?: LoomConfig } | LoomConfig;
    const cfg = "default" in mod && mod.default ? mod.default : (mod as LoomConfig);
    return cfg ?? {};
  } catch {
    // No config file found — use defaults
    return {};
  }
}
