export interface AgentSnapshot {
  agentId: string;
  status: string;
  modelId: string;
  harnessType: string;
  task: string;
}

export interface SessionEvent {
  type: string;
  timestamp: number;
  [key: string]: unknown;
}

export interface OrchestratorSnapshot {
  sessionId: string;
  task: string;
  iterationCount: number;
  activeAgents: AgentSnapshot[];
  recentEvents: SessionEvent[];
}

export type WsMessage =
  | { type: "snapshot"; snapshot: OrchestratorSnapshot }
  | { type: "event"; event: SessionEvent }
  | { type: "ready" };

export type ClientCommand =
  | { type: "send_message"; agentId: string; content: string }
  | { type: "kill_agent"; agentId: string }
  | { type: "user_message"; sessionId: string; content: string }
  | { type: "new_task"; content: string };
