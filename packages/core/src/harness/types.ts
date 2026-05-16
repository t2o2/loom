import { z } from "zod";
import type { SessionEvent } from "../session/types.js";

export const HarnessTypeSchema = z.enum(["claude-code", "codex", "opencode", "pi"]);
export type HarnessType = z.infer<typeof HarnessTypeSchema>;

// Execution environment only — where and how the agent process runs.
// LLM configuration belongs in ModelConfig, not here.
export const HarnessSpecSchema = z.object({
  type: HarnessTypeSchema,
  workingDir: z.string(),
  executablePath: z.string().optional(),
  dockerImage: z.string().optional(),
  env: z.record(z.string()).optional(),
});

export type HarnessSpec = z.infer<typeof HarnessSpecSchema>;

export const AgentStatusSchema = z.enum(["starting", "running", "idle", "completed", "error"]);
export type AgentStatus = z.infer<typeof AgentStatusSchema>;

export interface AgentHandle {
  agentId: string;
  status: AgentStatus;
  sendMessage(content: string): Promise<void>;
  kill(): Promise<void>;
  onEvent(handler: (event: SessionEvent) => void): void;
  waitForIdle(timeoutMs?: number): Promise<void>;
}
