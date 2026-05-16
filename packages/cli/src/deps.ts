import { resolve } from "path";
import { homedir } from "os";
import { mkdirSync } from "fs";
import { randomUUID } from "crypto";
import type { HarnessAdapter, OrchestratorDeps } from "@loom/core";
import { ClaudeCodeAdapter } from "@loom/harness-claude";
import { CodexAdapter, OpenCodeAdapter, PiAdapter } from "@loom/harness-oss";
import { ClaudeCliReasoningEngine } from "@loom/reasoning-claude";
import { SqliteSessionStore, SqliteRoleStore } from "@loom/store-sqlite";
import { LanceContextStore } from "@loom/store-lance";
import { GitSourceControl } from "@loom/source-git";
import { DEFAULT_ROLES } from "@loom/presets";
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

  const reasoning = config.reasoning ?? new ClaudeCliReasoningEngine("claude", workingDir, roles, {
    ...(config.testCommand !== undefined && { testCommand: config.testCommand }),
    ...(config.maxIterations !== undefined && { maxIterations: config.maxIterations }),
    ...(config.defaultModelId !== undefined && { defaultModelId: config.defaultModelId }),
    ...(config.defaultHarnessType !== undefined && { defaultHarnessType: config.defaultHarnessType }),
  });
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
    },
  };
}
