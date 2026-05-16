import { resolve } from "path";
import { homedir } from "os";
import { mkdirSync } from "fs";
import type { OrchestratorDeps } from "@loom/core";
import { ClaudeCodeAdapter } from "@loom/harness-claude";
import { ClaudeCliReasoningEngine } from "@loom/reasoning-claude";
import { SqliteSessionStore, SqliteRoleStore } from "@loom/store-sqlite";
import { LanceContextStore } from "@loom/store-lance";
import { ProcessCommandRunner } from "./command-runner.js";
import { loadConfig, type LoomConfig } from "./config.js";

export interface LoomDeps {
  orchestratorDeps: OrchestratorDeps;
  sessionStore: SqliteSessionStore;
  roleStore: SqliteRoleStore;
  dataDir: string;
  config: LoomConfig;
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
  await roleStore.seedDefaults();

  const roles = await roleStore.list();

  const builtinAdapters: [string, ClaudeCodeAdapter][] = [["claude-code", new ClaudeCodeAdapter()]];
  const configAdapters = config.harnessAdapters ? Object.entries(config.harnessAdapters) : [];
  const harnessAdapters = new Map([...builtinAdapters, ...configAdapters]);

  const reasoning = config.reasoning ?? new ClaudeCliReasoningEngine("claude", workingDir, roles, {
    ...(config.testCommand !== undefined && { testCommand: config.testCommand }),
    ...(config.maxIterations !== undefined && { maxIterations: config.maxIterations }),
    ...(config.defaultModelId !== undefined && { defaultModelId: config.defaultModelId }),
  });
  const commandRunner = new ProcessCommandRunner();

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
      ...(config.defaultModelId !== undefined && { defaultModelId: config.defaultModelId }),
    },
  };
}
