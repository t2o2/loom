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

export interface ReasoningEngine {
  decide(observation: OrchestratorObservation): Promise<OrchestratorTool>;
}

export interface CommandRunner {
  run(command: string, cwd: string, timeoutMs: number): Promise<{ exitCode: number; output: string }>;
}
