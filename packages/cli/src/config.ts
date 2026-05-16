import { join } from "path";
import type { HarnessAdapter, CreateRole, ReasoningEngine, Role } from "@loom/core";
import type { EmbedFn } from "@loom/store-lance";

export interface LoomConfig {
  dataDir?: string;
  defaultModelId?: string;
  defaultHarnessType?: string;
  testCommand?: string;
  maxIterations?: number;
  seedFiles?: string[];
  roles?: CreateRole[];
  harnessAdapters?: Record<string, HarnessAdapter>;
  embed?: EmbedFn;
  /**
   * The reasoning engine that drives the orchestrator.
   *
   * Pass a ReasoningEngine instance directly, or a factory function that
   * receives the loaded roles (useful for role-aware engines like
   * ClaudeCliReasoningEngine). Required — Loom has no built-in default.
   *
   * @example
   * import { ClaudeCliReasoningEngine } from "@loom/reasoning-claude";
   * export default {
   *   reasoning: (roles) => new ClaudeCliReasoningEngine("claude", process.cwd(), roles, {
   *     defaultModelId: "claude-sonnet-4-6",
   *   }),
   * };
   */
  reasoning: ReasoningEngine | ((roles: Role[]) => ReasoningEngine);
}

export async function loadConfig(workingDir: string): Promise<Partial<LoomConfig>> {
  const configPath = join(workingDir, "loom.config.js");
  try {
    const mod = (await import(configPath)) as { default?: Partial<LoomConfig> } | Partial<LoomConfig>;
    const cfg = "default" in mod && mod.default ? mod.default : (mod as Partial<LoomConfig>);
    return cfg ?? {};
  } catch {
    // No config file found
    return {};
  }
}
