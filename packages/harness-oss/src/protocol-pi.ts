import type { SessionEvent } from "@loom/core";
import type { AgentProtocol, NormalizedResult } from "./protocol.js";

interface PiAssistantEvent {
  type?: string;
  delta?: { type?: string; text?: string };
}

interface PiEvent {
  type: string;
  toolCallId?: string;
  toolName?: string;
  args?: unknown;
  result?: string;
  isError?: boolean;
  assistantMessageEvent?: PiAssistantEvent;
}

export class PiProtocol implements AgentProtocol {
  processLine(agentId: string, line: string): NormalizedResult {
    let raw: PiEvent;
    try {
      raw = JSON.parse(line) as PiEvent;
    } catch {
      return { events: [], isDone: false };
    }
    return this.normalize(agentId, raw);
  }

  private normalize(agentId: string, raw: PiEvent): NormalizedResult {
    const now = Date.now();

    switch (raw.type) {
      case "message_update": {
        const evt = raw.assistantMessageEvent;
        if (evt?.type === "content_block_delta" && evt.delta?.type === "text_delta" && evt.delta.text) {
          return {
            events: [{ type: "text_output", agentId, content: evt.delta.text, timestamp: now }],
            isDone: false,
          };
        }
        return { events: [], isDone: false };
      }

      case "message_end":
        return { events: [], isDone: false };

      case "tool_execution_start": {
        const toolName = raw.toolName ?? "unknown";
        const toolInput = (raw.args ?? {}) as Record<string, unknown>;
        return {
          events: [{ type: "tool_call", agentId, toolName, toolInput, timestamp: now }],
          isDone: false,
        };
      }

      case "tool_execution_end": {
        const toolName = raw.toolName ?? "unknown";
        return {
          events: [{
            type: "tool_result",
            agentId,
            toolName,
            output: raw.result ?? "",
            isError: raw.isError ?? false,
            timestamp: now,
          }],
          isDone: false,
        };
      }

      case "agent_end":
        return { events: [], isDone: true };

      default:
        return { events: [], isDone: false };
    }
  }
}
