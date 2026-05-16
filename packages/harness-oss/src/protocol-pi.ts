import type { SessionEvent } from "@loom/core";
import type { AgentProtocol, NormalizedResult } from "./protocol.js";

interface PiAssistantEvent {
  type?: string;
  // Current Pi JSON mode emits text deltas as a string on `delta`.
  // Older content-block shaped events used `{ type: "text_delta", text: "..." }`.
  delta?: string | { type?: string; text?: string };
  content?: string;
}

interface PiTextContent {
  type?: string;
  text?: string;
}

interface PiToolResultObject {
  content?: string | PiTextContent[];
}

interface PiEvent {
  type: string;
  toolCallId?: string;
  toolName?: string;
  args?: unknown;
  result?: unknown;
  isError?: boolean;
  assistantMessageEvent?: PiAssistantEvent;
}

function extractAssistantText(evt: PiAssistantEvent | undefined): string | null {
  if (!evt) return null;

  if (evt.type === "text_delta" && typeof evt.delta === "string") {
    return evt.delta;
  }

  if (evt.type === "content_block_delta" && typeof evt.delta === "object" && evt.delta?.type === "text_delta" && evt.delta.text) {
    return evt.delta.text;
  }

  return null;
}

function extractToolOutput(result: unknown): string {
  if (result == null) return "";
  if (typeof result === "string") return result;

  if (typeof result === "object") {
    const content = (result as PiToolResultObject).content;
    if (typeof content === "string") return content;
    if (Array.isArray(content)) {
      const text = content
        .map((block) => block.text ?? "")
        .join("");
      if (text) return text;
    }
  }

  return JSON.stringify(result);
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
        const text = extractAssistantText(raw.assistantMessageEvent);
        if (text) {
          return {
            events: [{ type: "text_output", agentId, content: text, timestamp: now }],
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
            output: extractToolOutput(raw.result),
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
