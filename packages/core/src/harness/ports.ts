import type { HarnessSpec, AgentHandle } from "./types.js";
import type { ModelConfig } from "../model/types.js";

export interface HarnessAdapter {
  readonly harnessType: string;
  launch(agentId: string, task: string, harness: HarnessSpec, model: ModelConfig): Promise<AgentHandle>;
}
