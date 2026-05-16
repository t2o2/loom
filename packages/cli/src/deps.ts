import { resolve } from "path";
import { homedir } from "os";
import { mkdirSync } from "fs";
import { randomUUID } from "crypto";
import type { HarnessAdapter, OrchestratorDeps, ReasoningEngine } from "@loom/core";
import { ClaudeCodeAdapter } from "@loom/harness-claude";
import { CodexAdapter, OpenCodeAdapter, PiAdapter } from "@loom/harness-oss";
import { SqliteSessionStore, SqliteRoleStore } from "@loom/store-sqlite";
import { LanceContextStore } from "@loom/store-lance";
import { GitSourceControl } from "@loom/source-git";
import { DEFAULT_ROLES } from "@loom/presets";
import { ProcessCommandRunner } from "./command-runner.js";
import { loadConfig, type LoomConfig, type ReasoningJsonConfig } from "./config.js";
import { resolveReasoning } from "./reasoning-registry.js";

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
    ?? resolve(homedir(), ".loom");
  mkdirSync(dataDir, { recursive: true });

  const sessionStore = new SqliteSessionStore(resolve(dataDir, "sessions.db"));
  const contextStore = new LanceContextStore(resolve(dataDir, "context.lance"), config.embed);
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
      '    "reasoning": {\n' +
      '      "engine": "claude-cli",\n' +
      '      "defaultModelId": "claude-sonnet-4-6"\n' +
      '    }\n' +
      '  }\n' +
      "\nOr use loom.config.js for advanced setups:\n\n" +
      "  import { ClaudeCliReasoningEngine } from \"@loom/reasoning-claude\";\n" +
      "  export default {\n" +
      "    reasoning: (roles) => new ClaudeCliReasoningEngine(\"claude\", process.cwd(), roles, {\n" +
      "      defaultModelId: \"claude-sonnet-4-6\",\n" +
      "    }),\n" +
      "  };\n",
    );
  }

  let reasoning: ReasoningEngine;
  if (typeof reasoningConfig === "function") {
    reasoning = reasoningConfig(roles);
  } else if ("engine" in reasoningConfig && typeof reasoningConfig.engine === "string") {
    // JSON config: resolve via registry
    reasoning = resolveReasoning(reasoningConfig as ReasoningJsonConfig, roles);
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
      ...(config.defaultModelId !== undefined && { defaultModelId: config.defaultModelId }),
      ...(config.allowedModelIds && { allowedModelIds: config.allowedModelIds }),
      ...(config.allowedHarnessTypes && { allowedHarnessTypes: config.allowedHarnessTypes }),
    },
  };
}
