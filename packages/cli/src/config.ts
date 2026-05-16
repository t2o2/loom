import { join } from "path";
import { readFile } from "fs/promises";
import type { HarnessAdapter, CreateRole, ReasoningEngine, Role } from "@loom/core";
import type { EmbedFn } from "@loom/store-lance";

/**
 * Declarative reasoning engine descriptor for JSON config files.
 * The engine name is resolved at runtime via the reasoning registry.
 */
export interface ReasoningJsonConfig {
  /** Engine identifier, resolved by the reasoning registry (e.g. "claude-cli"). */
  engine: string;
  /** Path to the CLI binary (engine-specific). */
  cliPath?: string;
  /** Deprecated alias for models.advisor. */
  defaultModelId?: string;
  /** Model used by the orchestrator/reasoning engine. Prefer models.advisor. */
  advisorModelId?: string;
  /** All advisor models (first is primary, rest are fallbacks). Derived from models.advisor array. */
  advisorModels?: string[];
  /** Default model for launched implementation agents. Prefer models.implementer. */
  defaultAgentModelId?: string;
  /** Default harness type. */
  defaultHarnessType?: string;
  /** Test command override. */
  testCommand?: string;
  /** Max orchestrator iterations. */
  maxIterations?: number;
  /** Timeout for a single CLI invocation in ms. Default 180_000 (3 min). */
  timeoutMs?: number;
}

export interface ModelCategoryConfig {
  /** Model(s) used for smart orchestration/advice decisions. First is primary, rest are fallbacks. */
  advisor?: string | string[];
  /** Model(s) for implementation agents. First is default, all become allowedModelIds. */
  implementer?: string | string[];
}

export interface LoomConfig {
  dataDir?: string;
  /** Canonical two-category model configuration. */
  models?: ModelCategoryConfig;
  /** Deprecated alias for models.implementer. */
  defaultModelId?: string;
  defaultHarnessType?: string;
  /** If set, only these model IDs may be used by agents. */
  allowedModelIds?: string[];
  /** If set, only these harness types may be used by agents. */
  allowedHarnessTypes?: string[];
  testCommand?: string;
  maxIterations?: number;
  seedFiles?: string[];
  roles?: CreateRole[];
  harnessAdapters?: Record<string, HarnessAdapter>;
  embed?: EmbedFn;
  /**
   * The reasoning engine that drives the orchestrator.
   *
   * Accepts a `ReasoningJsonConfig` object:
   *   `{ "engine": "claude-cli" }`
   *
   * Required — Loom has no built-in default.
   */
  reasoning: ReasoningJsonConfig | ReasoningEngine | ((roles: Role[]) => ReasoningEngine);
}

async function tryReadJson(filePath: string): Promise<Partial<LoomConfig>> {
  try {
    const raw = await readFile(filePath, "utf-8");
    return (JSON.parse(raw) as Partial<LoomConfig>) ?? {};
  } catch {
    return {};
  }
}

/**
 * Load config from up to two locations, merged in order:
 *   1. <workingDir>/loom.config.json  — committed project config
 *   2. <workingDir>/.loom/loom.config.json — local override (gitignored)
 *
 * The local override wins on any key it defines.
 */
export async function loadConfig(workingDir: string): Promise<Partial<LoomConfig>> {
  const projectCfg = await tryReadJson(join(workingDir, "loom.config.json"));
  const localCfg = await tryReadJson(join(workingDir, ".loom", "loom.config.json"));
  return { ...projectCfg, ...localCfg };
}
