import { resolve } from "path";
import { homedir } from "os";
import { mkdirSync } from "fs";
import type { OrchestratorDeps } from "@loom/core";
import { ClaudeCodeAdapter } from "@loom/harness-claude";
import { ClaudeCliReasoningEngine } from "@loom/reasoning-claude";
import { SqliteSessionStore, SqliteRoleStore } from "@loom/store-sqlite";
import { LanceContextStore } from "@loom/store-lance";
import { ProcessCommandRunner } from "./command-runner.js";
import { loadConfig } from "./config.js";

export interface LoomDeps {
  orchestratorDeps: OrchestratorDeps;
  sessionStore: SqliteSessionStore;
  roleStore: SqliteRoleStore;
  dataDir: string;
}

export async function makeLoomDeps(workingDir = process.cwd()): Promise<LoomDeps> {
  const dataDir = resolve(homedir(), ".loom");
  mkdirSync(dataDir, { recursive: true });

  const config = await loadConfig(workingDir);

  const sessionStore = new SqliteSessionStore(resolve(dataDir, "sessions.db"));
  const contextStore = new LanceContextStore(resolve(dataDir, "context.lance"), config.embed);
  const roleStore = new SqliteRoleStore(resolve(dataDir, "roles.db"));
  await roleStore.seedDefaults();

  const roles = await roleStore.list();

  // Merge built-in adapters with any adapters from loom.config.js
  const builtinAdapters: [string, ClaudeCodeAdapter][] = [["claude-code", new ClaudeCodeAdapter()]];
  const configAdapters = config.harnessAdapters ? Object.entries(config.harnessAdapters) : [];
  const harnessAdapters = new Map([...builtinAdapters, ...configAdapters]);

  const reasoning = new ClaudeCliReasoningEngine("claude", workingDir, roles);
  const commandRunner = new ProcessCommandRunner();

  return {
    sessionStore,
    roleStore,
    dataDir,
    orchestratorDeps: { reasoning, sessionStore, contextStore, harnessAdapters, roleStore, commandRunner },
  };
}
