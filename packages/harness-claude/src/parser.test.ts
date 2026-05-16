import { describe, expect, it } from "vitest";
import { parseClaudeEvent } from "./parser.js";

describe("parseClaudeEvent", () => {
  it("extracts session_id from init event", () => {
    const line = JSON.stringify({
      type: "system",
      subtype: "init",
      session_id: "abc-123",
      model: "claude-opus-4-6",
    });
    const result = parseClaudeEvent("a1", line);
    expect(result.sessionId).toBe("abc-123");
    expect(result.isDone).toBe(false);
    expect(result.sessionEvents).toHaveLength(0);
  });

  it("extracts text_output from assistant event", () => {
    const line = JSON.stringify({
      type: "assistant",
      message: {
        content: [{ type: "text", text: "Hello world" }],
      },
      session_id: "abc-123",
    });
    const result = parseClaudeEvent("a1", line);
    expect(result.sessionEvents).toHaveLength(1);
    const evt = result.sessionEvents[0];
    expect(evt?.type).toBe("text_output");
    if (evt?.type === "text_output") {
      expect(evt.content).toBe("Hello world");
      expect(evt.agentId).toBe("a1");
    }
  });

  it("extracts tool_call from assistant event", () => {
    const line = JSON.stringify({
      type: "assistant",
      message: {
        content: [{ type: "tool_use", id: "tu1", name: "Write", input: { path: "x.ts" } }],
      },
      session_id: "abc-123",
    });
    const result = parseClaudeEvent("a1", line);
    const evt = result.sessionEvents[0];
    expect(evt?.type).toBe("tool_call");
    if (evt?.type === "tool_call") {
      expect(evt.toolName).toBe("Write");
    }
  });

  it("marks done on result event", () => {
    const line = JSON.stringify({
      type: "result",
      subtype: "success",
      is_error: false,
      result: "done",
      session_id: "abc-123",
    });
    const result = parseClaudeEvent("a1", line);
    expect(result.isDone).toBe(true);
    const last = result.sessionEvents.at(-1);
    expect(last?.type).toBe("agent_completed");
    if (last?.type === "agent_completed") {
      expect(last.exitCode).toBe(0);
    }
  });

  it("emits error event on error result", () => {
    const line = JSON.stringify({
      type: "result",
      subtype: "error_during_execution",
      is_error: true,
      result: "something broke",
      session_id: "abc-123",
    });
    const result = parseClaudeEvent("a1", line);
    expect(result.isDone).toBe(true);
    expect(result.sessionEvents[0]?.type).toBe("error");
    expect(result.sessionEvents[1]?.type).toBe("agent_completed");
    if (result.sessionEvents[1]?.type === "agent_completed") {
      expect(result.sessionEvents[1].exitCode).toBe(1);
    }
  });

  it("ignores unknown events without crashing", () => {
    const line = JSON.stringify({ type: "rate_limit_event", info: {} });
    const result = parseClaudeEvent("a1", line);
    expect(result.sessionEvents).toHaveLength(0);
    expect(result.isDone).toBe(false);
  });

  it("ignores malformed JSON without crashing", () => {
    const result = parseClaudeEvent("a1", "not json {{");
    expect(result.sessionEvents).toHaveLength(0);
  });
});
