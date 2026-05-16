import type { SessionEvent } from "@loom/core";

/**
 * Claude Code stream-json event shapes we care about.
 * https://docs.anthropic.com/claude-code stream-json format.
 */
interface ClaudeSystemInitEvent {
  type: "system";
  subtype: "init";
  session_id: string;
  model: string;
}

interface ClaudeAssistantEvent {
  type: "assistant";
  message: {
    content: Array<
      | { type: "text"; text: string }
      | { type: "tool_use"; id: string; name: string; input: Record<string, unknown> }
    >;
  };
  session_id: string;
}

interface ClaudeResultEvent {
  type: "result";
  subtype: "success" | "error_max_turns" | "error_during_execution";
  is_error: boolean;
  result: string;
  session_id: string;
}

type ClaudeStreamEvent = ClaudeSystemInitEvent | ClaudeAssistantEvent | ClaudeResultEvent | Record<string, unknown>;

export interface ParsedResult {
  sessionEvents: SessionEvent[];
  sessionId?: string;
  isDone: boolean;
}

export function parseClaudeEvent(
  agentId: string,
  rawLine: string,
): ParsedResult {
  let parsed: ClaudeStreamEvent;
  try {
    parsed = JSON.parse(rawLine) as ClaudeStreamEvent;
  } catch {
    return { sessionEvents: [], isDone: false };
  }

  const type = (parsed as Record<string, unknown>)["type"];
  const now = Date.now();

  if (type === "system") {
    const sub = (parsed as Record<string, unknown>)["subtype"];
    if (sub === "init") {
      const e = parsed as ClaudeSystemInitEvent;
      return {
        sessionEvents: [],
        sessionId: e.session_id,
        isDone: false,
      };
    }
    return { sessionEvents: [], isDone: false };
  }

  if (type === "assistant") {
    const e = parsed as ClaudeAssistantEvent;
    const events: SessionEvent[] = [];

    for (const block of e.message.content) {
      if (block.type === "text" && block.text.trim()) {
        events.push({ type: "text_output", agentId, content: block.text, timestamp: now });
      } else if (block.type === "tool_use") {
        events.push({
          type: "tool_call",
          agentId,
          toolName: block.name,
          toolInput: block.input,
          timestamp: now,
        });
      }
    }

    return { sessionEvents: events, isDone: false };
  }

  if (type === "result") {
    const e = parsed as ClaudeResultEvent;
    const events: SessionEvent[] = [];

    if (e.is_error) {
      events.push({ type: "error", agentId, message: e.result, timestamp: now });
    }

    events.push({ type: "agent_completed", agentId, exitCode: e.is_error ? 1 : 0, timestamp: now });

    return { sessionEvents: events, isDone: true };
  }

  return { sessionEvents: [], isDone: false };
}
