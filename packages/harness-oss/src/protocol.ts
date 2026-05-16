import type { SessionEvent } from "@loom/core";

export interface NormalizedResult {
  events: SessionEvent[];
  isDone: boolean;
}

export interface AgentProtocol {
  processLine(agentId: string, line: string): NormalizedResult;
  encodeMessage?(content: string): string;
}
