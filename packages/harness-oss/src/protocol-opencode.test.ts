import { describe, it, expect } from "vitest";
import { OpenCodeProtocol } from "./protocol-opencode.js";

const ID = "agent-1";

describe("OpenCodeProtocol", () => {
  const protocol = new OpenCodeProtocol();

  it("returns text_output preserving whitespace", () => {
    const line = JSON.stringify({
      type: "text",
      sessionID: "s1",
      part: { type: "text", text: "  Hello world  " },
    });
    const result = protocol.processLine(ID, line);
    expect(result.events[0]).toMatchObject({ type: "text_output", content: "  Hello world  " });
    expect(result.isDone).toBe(false);
  });

  it("skips text event with only whitespace", () => {
    const line = JSON.stringify({ type: "text", part: { text: "   " } });
    const result = protocol.processLine(ID, line);
    expect(result.events).toHaveLength(0);
  });

  it("returns tool_call for tool_use event", () => {
    const line = JSON.stringify({
      type: "tool_use",
      part: { tool: "bash", state: { status: "pending", input: { command: "ls" } } },
    });
    const result = protocol.processLine(ID, line);
    expect(result.events).toHaveLength(1);
    expect(result.events[0]).toMatchObject({ type: "tool_call", toolName: "bash" });
  });

  it("emits tool_call and tool_result for completed tool_use", () => {
    const line = JSON.stringify({
      type: "tool_use",
      part: { tool: "bash", state: { status: "completed", input: { command: "ls" }, output: "file.txt" } },
    });
    const result = protocol.processLine(ID, line);
    expect(result.events).toHaveLength(2);
    expect(result.events[0]).toMatchObject({ type: "tool_call", toolName: "bash" });
    expect(result.events[1]).toMatchObject({
      type: "tool_result",
      toolName: "bash",
      output: "file.txt",
      isError: false,
    });
  });

  it("signals isDone on step_finish with reason=stop", () => {
    const line = JSON.stringify({ type: "step_finish", part: { reason: "stop" } });
    const result = protocol.processLine(ID, line);
    expect(result.isDone).toBe(true);
  });

  it("does not signal isDone on step_finish with reason=tool-calls", () => {
    const line = JSON.stringify({ type: "step_finish", part: { reason: "tool-calls" } });
    const result = protocol.processLine(ID, line);
    expect(result.isDone).toBe(false);
  });

  it("ignores unknown event types", () => {
    const line = JSON.stringify({ type: "session_start", sessionID: "s1" });
    const result = protocol.processLine(ID, line);
    expect(result.events).toHaveLength(0);
    expect(result.isDone).toBe(false);
  });

  it("ignores malformed JSON", () => {
    const result = protocol.processLine(ID, "{{bad}}");
    expect(result.events).toHaveLength(0);
  });
});
