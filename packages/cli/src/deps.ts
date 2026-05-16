import { resolve } from "path";
import { mkdirSync, existsSync, readFileSync, writeFileSync } from "fs";
import { randomUUID } from "crypto";
import type { HarnessAdapter, OrchestratorDeps, ReasoningEngine } from "@loom/core";
import { ClaudeCodeAdapter } from "@loom/harness-claude";
import { CodexAdapter, OpenCodeAdapter, PiAdapter } from "@loom/harness-oss";
import { SqliteSessionStore, SqliteRoleStore } from "@loom/store-sqlite";
import { LanceContextStore, simpleEmbedding, localEmbedding } from "@loom/store-lance";
import { GitSourceControl } from "@loom/source-git";
import { DEFAULT_ROLES } from "@loom/presets";
import { ProcessCommandRunner } from "./command-runner.js";
import { loadConfig, type LoomConfig, type ReasoningJsonConfig, type ModelCategoryConfig } from "./config.js";
import { resolveReasoning } from "./reasoning-registry.js";

/** Extract the first model from a string-or-array config value. */
function firstModel(v: string | string[] | undefined): string | undefined {
  if (!v) return undefined;
  return Array.isArray(v) ? v[0] : v;
}

/** Extract all models from a string-or-array config value. */
function allModels(v: string | string[] | undefined): string[] {
  if (!v) return [];
  return Array.isArray(v) ? v : [v];
}

function ensureLoomGitignore(projectRoot: string): void {
  if (!existsSync(resolve(projectRoot, ".git"))) return;
  const gitignorePath = resolve(projectRoot, ".gitignore");
  let content = "";
  try {
    content = readFileSync(gitignorePath, "utf-8");
  } catch {
    // File doesn't exist yet
  }
  const lines = content.split("\n").map((l) => l.trim());
  // Ignore all of .loom/ except loom.config.json (which should be committable).
  const needsIgnore = !lines.includes(".loom/");
  const needsException = !lines.includes("!.loom/loom.config.json");
  if (!needsIgnore && !needsException) return;
  let suffix = content === "" || content.endsWith("\n") ? "" : "\n";
  if (needsIgnore) suffix += ".loom/\n";
  if (needsException) suffix += "!.loom/loom.config.json\n";
  writeFileSync(gitignorePath, content + suffix);
}

export interface LoomDeps {
  orchestratorDeps: OrchestratorDeps;
  sessionStore: SqliteSessionStore;
  roleStore: SqliteRoleStore;
  dataDir: string;
  config: Partial<LoomConfig>;
}

export async function makeLoomDeps(workingDir = process.cwd()): Promise<LoomDeps> {
  const config = await loadConfig(workingDir);

  const dataDir = process.env.LOOM_DATA_DIR
    ?? config.dataDir
    ?? resolve(workingDir, ".loom");
  mkdirSync(dataDir, { recursive: true });
  ensureLoomGitignore(workingDir);

  const sessionStore = new SqliteSessionStore(resolve(dataDir, "sessions.db"));

  // Probe the real semantic embedding model; fall back to the naive hash-based
  // one if native modules (e.g. sharp) aren't available in this environment.
  let defaultEmbed = config.embed;
  if (!defaultEmbed) {
    try {
      await localEmbedding("probe");
      defaultEmbed = localEmbedding;
    } catch {
      process.stderr.write(
        "[loom] Warning: localEmbedding unavailable (missing native modules such as sharp); "
        + "falling back to simpleEmbedding — vector search quality will be reduced.\n"
        + "Run 'npm rebuild sharp' (or 'pnpm rebuild sharp') to enable semantic search.\n",
      );
      defaultEmbed = simpleEmbedding;
    }
  }

  const contextStore = new LanceContextStore(resolve(dataDir, "context.lance"), defaultEmbed);
  const roleStore = new SqliteRoleStore(resolve(dataDir, "roles.db"));
  await roleStore.seedDefaults(DEFAULT_ROLES);

  const roles = await roleStore.list();

  const builtinAdapters: [string, HarnessAdapter][] = [
    ["claude-code", new ClaudeCodeAdapter()],
    ["codex", new CodexAdapter()],
    ["opencode", new OpenCodeAdapter()],
    ["pi", new PiAdapter()],
  ];
  const configAdapters = config.harnessAdapters ? Object.entries(config.harnessAdapters) : [];
  const harnessAdapters = new Map([...builtinAdapters, ...configAdapters]);

  const reasoningConfig = config.reasoning;
  if (!reasoningConfig) {
    throw new Error(
      "No reasoning engine configured.\n\n" +
      "Create .loom/loom.config.json in your project:\n\n" +
      '  {\n' +
      '    "models": {\n' +
      '      "advisor": "claude-opus-4-6",\n' +
      '      "implementer": "claude-sonnet-4-6"\n' +
      '    },\n' +
      '    "reasoning": { "engine": "claude-cli" }\n' +
      '  }\n',
    );
  }

  const reasoningJsonConfig = typeof reasoningConfig === "object"
    && reasoningConfig !== null
    && "engine" in reasoningConfig
    && typeof reasoningConfig.engine === "string"
    ? reasoningConfig as ReasoningJsonConfig
    : undefined;

  const advisorModels = allModels(config.models?.advisor);
  const implementerModels = allModels(config.models?.implementer);

  const legacyReasoningModelId = reasoningJsonConfig?.defaultModelId;
  const advisorModelId = firstModel(config.models?.advisor)
    ?? reasoningJsonConfig?.advisorModelId
    ?? legacyReasoningModelId;
  const implementerModelId = firstModel(config.models?.implementer)
    ?? config.defaultModelId
    ?? reasoningJsonConfig?.defaultAgentModelId
    ?? legacyReasoningModelId;

  let reasoning: ReasoningEngine;
  if (typeof reasoningConfig === "function") {
    reasoning = reasoningConfig(roles);
  } else if (reasoningJsonConfig) {
    // JSON config: resolve via registry, with the canonical models.* aliases normalized.
    const effectiveReasoningConfig: ReasoningJsonConfig = {
      ...reasoningJsonConfig,
      ...(advisorModelId !== undefined && { advisorModelId }),
      ...(implementerModelId !== undefined && { defaultAgentModelId: implementerModelId }),
      // Pass all advisor models for fallback support
      ...(advisorModels.length > 1 && { advisorModels }),
    };
    reasoning = resolveReasoning(effectiveReasoningConfig, roles);
  } else {
    // Already a ReasoningEngine instance
    reasoning = reasoningConfig as ReasoningEngine;
  }
  const commandRunner = new ProcessCommandRunner();
  const sourceControl = new GitSourceControl();

  return {
    sessionStore,
    roleStore,
    dataDir,
    config,
    orchestratorDeps: {
      reasoning,
      sessionStore,
      contextStore,
      harnessAdapters,
      roleStore,
      commandRunner,
      sourceControl,
      generateId: randomUUID,
      ...(implementerModelId !== undefined && { defaultModelId: implementerModelId }),
      // Merge implementer models into allowedModelIds (config.allowedModelIds takes precedence)
      ...((implementerModels.length > 0 && !config.allowedModelIds) && { allowedModelIds: implementerModels }),
      ...(config.allowedModelIds && { allowedModelIds: config.allowedModelIds }),
      ...(config.allowedHarnessTypes && { allowedHarnessTypes: config.allowedHarnessTypes }),
    },
  };
}
