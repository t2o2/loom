import type { SessionEvent } from "@loom/core";
import type { AgentProtocol, NormalizedResult } from "./protocol.js";

interface OpenCodeToolState {
  status?: string;
  input?: unknown;
  output?: string;
}

interface OpenCodePart {
  type?: string;
  text?: string;
  reason?: string;
  tool?: string;
  state?: OpenCodeToolState;
}

interface OpenCodeEvent {
  type: string;
  sessionID?: string;
  part?: OpenCodePart;
}

export class OpenCodeProtocol implements AgentProtocol {
  processLine(agentId: string, line: string): NormalizedResult {
    let raw: OpenCodeEvent;
    try {
      raw = JSON.parse(line) as OpenCodeEvent;
    } catch {
      return { events: [], isDone: false };
    }
    return this.normalize(agentId, raw);
  }

  private normalize(agentId: string, raw: OpenCodeEvent): NormalizedResult {
    const now = Date.now();

    switch (raw.type) {
      case "text": {
        const text = raw.part?.text;
        if (!text?.trim()) return { events: [], isDone: false };
        return {
          events: [{ type: "text_output", agentId, content: text, timestamp: now }],
          isDone: false,
        };
      }

      case "tool_use": {
        const toolName = raw.part?.tool ?? "unknown";
        const toolInput = (raw.part?.state?.input ?? {}) as Record<string, unknown>;
        const events: SessionEvent[] = [];

        events.push({ type: "tool_call", agentId, toolName, toolInput, timestamp: now });

        if (raw.part?.state?.status === "completed" && raw.part.state.output !== undefined) {
          events.push({
            type: "tool_result",
            agentId,
            toolName,
            output: raw.part.state.output,
            isError: false,
            timestamp: now,
          });
        }

        return { events, isDone: false };
      }

      case "step_finish":
        return { events: [], isDone: raw.part?.reason === "stop" };

      default:
        return { events: [], isDone: false };
    }
  }
}
