import { randomUUID } from "crypto";
import { mkdirSync } from "fs";
import { resolve } from "path";
import {
  runOrchestrator,
  type OrchestratorDeps,
  type RunOptions,
  type HarnessAdapter,
  type RoleStore,
  type SessionStore,
  type ContextStore,
  type ReasoningEngine,
  type SourceControl,
  type CommandRunner,
  type CustomToolHandler,
  type CreateRole,
} from "@loom/core";
import { DEFAULT_ROLES } from "@loom/presets";
import { GitSourceControl } from "@loom/source-git";
import { SqliteSessionStore, SqliteRoleStore } from "@loom/store-sqlite";
import { LanceContextStore, type EmbedFn } from "@loom/store-lance";

export interface LoomOptions {
  /** Directory for persisted sessions, roles, and context. Defaults to .loom/ in the current working directory. */
  dataDir?: string;
  /** Fallback model ID for agents that don't specify one */
  defaultModelId?: string;
  /** If set, only these model IDs may be used by agents. */
  allowedModelIds?: string[];
  /** If set, only these harness types may be used by agents. */
  allowedHarnessTypes?: string[];
  /** Registered harness adapters. Built-in adapters are NOT included — supply all you need. */
  harnessAdapters?: Map<string, HarnessAdapter> | Record<string, HarnessAdapter>;
  /** Reasoning engine. Must be provided. */
  reasoning: ReasoningEngine;
  /** Source control for agent workspace isolation. Defaults to GitSourceControl. */
  sourceControl?: SourceControl | null;
  /** Custom embedding function for the context store. */
  embed?: EmbedFn;
  /** Custom stores — override any of the three persistence layers. */
  stores?: {
    session?: SessionStore;
    context?: ContextStore;
    role?: RoleStore;
  };
  /** Pre-seeded roles. Defaults to DEFAULT_ROLES from @loom/presets if using the built-in RoleStore. */
  roles?: CreateRole[];
  /** Maximum orchestrator loop iterations. */
  maxIterations?: number;
  /** Command runner for run_tests tool. */
  commandRunner?: CommandRunner;
  /** Custom tool handlers for extending the orchestrator. */
  customToolHandlers?: Map<string, CustomToolHandler>;
  /** Override ID generation. Defaults to crypto.randomUUID. */
  generateId?: () => string;
}

export interface LoomInstance {
  /** Run a task to completion and return the summary. */
  run(task: string, opts?: Omit<RunOptions, "maxIterations">): Promise<string>;
  /** The underlying deps, exposed for advanced use (e.g. querying sessions). */
  readonly deps: OrchestratorDeps;
  /** Role store (if using the built-in SQLite store). */
  readonly roleStore: RoleStore | undefined;
  /** Session store. */
  readonly sessionStore: SessionStore;
}

/**
 * Create a Loom orchestrator instance.
 *
 * Minimal example:
 * ```ts
 * import { createLoom } from "@loom/sdk";
 * import { ClaudeCodeAdapter } from "@loom/harness-claude";
 * import { ClaudeCliReasoningEngine } from "@loom/reasoning-claude";
 *
 * const loom = await createLoom({
 *   reasoning: new ClaudeCliReasoningEngine("claude", process.cwd(), []),
 *   harnessAdapters: { "claude-code": new ClaudeCodeAdapter() },
 *   defaultModelId: "claude-sonnet-4-6",
 * });
 *
 * const summary = await loom.run("Build a REST API for managing todos");
 * ```
 */
export async function createLoom(opts: LoomOptions): Promise<LoomInstance> {
  const dataDir = opts.dataDir ?? resolve(process.cwd(), ".loom");
  mkdirSync(dataDir, { recursive: true });

  const generateId = opts.generateId ?? randomUUID;

  const sessionStore = opts.stores?.session ?? new SqliteSessionStore(resolve(dataDir, "sessions.db"));
  const contextStore = opts.stores?.context ?? new LanceContextStore(resolve(dataDir, "context.lance"), opts.embed);

  let roleStore: RoleStore | undefined = opts.stores?.role;
  if (!roleStore) {
    const sqliteRoleStore = new SqliteRoleStore(resolve(dataDir, "roles.db"));
    await sqliteRoleStore.seedDefaults(opts.roles ?? DEFAULT_ROLES);
    roleStore = sqliteRoleStore;
  }

  const sourceControl = opts.sourceControl !== undefined ? opts.sourceControl : new GitSourceControl();

  const adaptersInput = opts.harnessAdapters;
  const harnessAdapters: Map<string, HarnessAdapter> = adaptersInput instanceof Map
    ? adaptersInput
    : new Map(Object.entries(adaptersInput ?? {}));

  const deps: OrchestratorDeps = {
    reasoning: opts.reasoning,
    sessionStore,
    contextStore,
    harnessAdapters,
    roleStore,
    generateId,
    ...(opts.commandRunner !== undefined && { commandRunner: opts.commandRunner }),
    ...(sourceControl !== null && { sourceControl }),
    ...(opts.customToolHandlers !== undefined && { customToolHandlers: opts.customToolHandlers }),
    ...(opts.defaultModelId !== undefined && { defaultModelId: opts.defaultModelId }),
    ...(opts.allowedModelIds && { allowedModelIds: opts.allowedModelIds }),
    ...(opts.allowedHarnessTypes && { allowedHarnessTypes: opts.allowedHarnessTypes }),
  };

  const maxIterations = opts.maxIterations;

  return {
    deps,
    roleStore,
    sessionStore,
    run(task, runOpts) {
      return runOrchestrator(task, deps, { ...runOpts, ...(maxIterations !== undefined && { maxIterations }) });
    },
  };
}
