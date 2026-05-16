import { resolve } from "path";
import { mkdirSync, existsSync, readFileSync, writeFileSync } from "fs";
import { randomUUID } from "crypto";
import type { HarnessAdapter, OrchestratorDeps, ReasoningEngine } from "@loom/core";
import { ClaudeCodeAdapter } from "@loom/harness-claude";
import { CodexAdapter, OpenCodeAdapter, PiAdapter } from "@loom/harness-oss";
import { SqliteSessionStore, SqliteRoleStore } from "@loom/store-sqlite";
import { LanceContextStore, simpleEmbedding } from "@loom/store-lance";
import { GitSourceControl } from "@loom/source-git";
import { DEFAULT_ROLES } from "@loom/presets";
import { ProcessCommandRunner } from "./command-runner.js";
import { loadConfig, type LoomConfig, type ReasoningJsonConfig } from "./config.js";
import { resolveReasoning } from "./reasoning-registry.js";

function ensureLoomGitignore(projectRoot: string): void {
  if (!existsSync(resolve(projectRoot, ".git"))) return;
  const gitignorePath = resolve(projectRoot, ".gitignore");
  let content = "";
  try {
    content = readFileSync(gitignorePath, "utf-8");
  } catch {
    // File doesn't exist yet
  }
  const lines = content.split("\n");
  if (lines.some((l) => l.trim() === ".loom/")) return;
  const suffix = content === "" || content.endsWith("\n") ? ".loom/\n" : "\n.loom/\n";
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
  const contextStore = new LanceContextStore(resolve(dataDir, "context.lance"), config.embed ?? simpleEmbedding);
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
      "Add a loom.config.json to your project:\n\n" +
      '  {\n' +
      '    "models": {\n' +
      '      "advisor": "claude-opus-4-6",\n' +
      '      "implementer": "claude-sonnet-4-6"\n' +
      '    },\n' +
      '    "reasoning": { "engine": "claude-cli" }\n' +
      '  }\n' +
      "\nOr use loom.config.js for advanced setups:\n\n" +
      "  import { ClaudeCliReasoningEngine } from \"@loom/reasoning-claude\";\n" +
      "  export default {\n" +
      "    models: { advisor: \"claude-opus-4-6\", implementer: \"claude-sonnet-4-6\" },\n" +
      "    reasoning: (roles) => new ClaudeCliReasoningEngine(\"claude\", process.cwd(), roles, {\n" +
      "      advisorModelId: \"claude-opus-4-6\",\n" +
      "      defaultAgentModelId: \"claude-sonnet-4-6\",\n" +
      "    }),\n" +
      "  };\n",
    );
  }

  const reasoningJsonConfig = typeof reasoningConfig === "object"
    && reasoningConfig !== null
    && "engine" in reasoningConfig
    && typeof reasoningConfig.engine === "string"
    ? reasoningConfig as ReasoningJsonConfig
    : undefined;

  const legacyReasoningModelId = reasoningJsonConfig?.defaultModelId;
  const advisorModelId = config.models?.advisor
    ?? reasoningJsonConfig?.advisorModelId
    ?? legacyReasoningModelId;
  const implementerModelId = config.models?.implementer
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
      ...(config.allowedModelIds && { allowedModelIds: config.allowedModelIds }),
      ...(config.allowedHarnessTypes && { allowedHarnessTypes: config.allowedHarnessTypes }),
    },
  };
}
