import type { SessionEvent } from "@loom/core";
import type { AgentProtocol, NormalizedResult } from "./protocol.js";

interface CodexItem {
  id: string;
  type: string;
  text?: string;
  command?: string;
  status?: string;
  output?: string;
}

interface CodexEvent {
  type: string;
  thread_id?: string;
  item?: CodexItem;
  usage?: Record<string, number>;
}

export class CodexProtocol implements AgentProtocol {
  processLine(agentId: string, line: string): NormalizedResult {
    let raw: CodexEvent;
    try {
      raw = JSON.parse(line) as CodexEvent;
    } catch {
      return { events: [], isDone: false };
    }
    return this.normalize(agentId, raw);
  }

  private normalize(agentId: string, raw: CodexEvent): NormalizedResult {
    const now = Date.now();

    switch (raw.type) {
      case "item.completed": {
        const item = raw.item;
        if (!item) return { events: [], isDone: false };

        if (item.type === "agent_message" && item.text) {
          return {
            events: [{ type: "text_output", agentId, content: item.text, timestamp: now }],
            isDone: false,
          };
        }

        const events: SessionEvent[] = [];
        const toolName = item.type;
        const toolInput: Record<string, unknown> = item.command ? { command: item.command } : {};

        events.push({ type: "tool_call", agentId, toolName, toolInput, timestamp: now });

        if (item.output !== undefined) {
          events.push({
            type: "tool_result",
            agentId,
            toolName,
            output: item.output,
            isError: item.status === "error",
            timestamp: now,
          });
        }

        return { events, isDone: false };
      }

      case "turn.completed":
        return { events: [], isDone: true };

      case "turn.failed":
        return {
          events: [{ type: "error", agentId, message: "codex turn failed", timestamp: now }],
          isDone: true,
        };

      default:
        return { events: [], isDone: false };
    }
  }
}
