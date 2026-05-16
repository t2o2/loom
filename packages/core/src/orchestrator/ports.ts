import type { OrchestratorTool } from "./tools.js";
import type { SessionEvent } from "../session/types.js";

export interface OrchestratorObservation {
  sessionId: string;
  task: string;
  activeAgents: Array<{ agentId: string; status: string }>;
  recentEvents: SessionEvent[];
  contextSnippets?: string[];
  iterationCount: number;
}

export interface AgentSnapshot {
  agentId: string;
  status: string;
  modelId: string;
  harnessType: string;
  task: string;
}

export interface OrchestratorSnapshot {
  sessionId: string;
  task: string;
  iterationCount: number;
  activeAgents: AgentSnapshot[];
  recentEvents: SessionEvent[];
}

export interface OrchestratorCommandBus {
  drainCommands(): OrchestratorTool[];
  drainUserMessages?(): Array<{ sessionId: string; content: string }>;
  isPaused?(): boolean;
}

// Open return type — built-in tools satisfy it; custom tools pass through as-is
export type AnyTool = { tool: string } & Record<string, unknown>;

export interface ReasoningEngine {
  decide(observation: OrchestratorObservation): Promise<AnyTool[]>;
  /** Generate free-form text from a prompt. Used for conflict resolution and similar ad-hoc tasks. Optional — if not provided, conflicts fall back to -X theirs. */
  generateText?(prompt: string): Promise<string>;
}

export type CustomToolHandler = (
  params: Record<string, unknown>,
  emit: (event: SessionEvent) => Promise<void>,
) => Promise<void>;

export interface CommandRunner {
  run(command: string, cwd: string, timeoutMs: number): Promise<{ exitCode: number; output: string }>;
}

// Opaque handle to an isolated workspace created for an agent.
// The underlying implementation (git worktree, container, etc.) is hidden.
export interface IsolationHandle {
  readonly path: string;
  remove(): Promise<void>;
}

export interface MergeResult {
  merged: boolean;
  output: string;
  /** Absolute paths to files with unresolved conflict markers (present when merged=false due to conflicts). */
  conflicts?: string[];
}

export interface SourceControl {
  createIsolation(baseDir: string, agentId: string): Promise<IsolationHandle | null>;
  mergeIsolation(
    baseDir: string,
    handle: IsolationHandle,
    commitMessage?: string,
  ): Promise<MergeResult>;
  /** Complete a pending merge after external conflict resolution. Commits all staged changes. */
  completeMerge(baseDir: string, commitMessage?: string): Promise<{ merged: boolean; output: string }>;
  /** Abort a pending merge and restore the pre-merge state. */
  abortMerge(baseDir: string): Promise<void>;
}

// Re-export for consumers who only import from ports
export type { OrchestratorTool };
