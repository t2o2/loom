import { describe, it, expect } from "vitest";
import { CodexProtocol } from "./protocol-codex.js";

const ID = "agent-1";

describe("CodexProtocol", () => {
  const protocol = new CodexProtocol();

  it("returns text_output for agent_message item", () => {
    const line = JSON.stringify({
      type: "item.completed",
      item: { id: "i1", type: "agent_message", text: "Done!" },
    });
    const result = protocol.processLine(ID, line);
    expect(result.events).toHaveLength(1);
    expect(result.events[0]).toMatchObject({ type: "text_output", content: "Done!" });
    expect(result.isDone).toBe(false);
  });

  it("returns tool_call for command_execution item", () => {
    const line = JSON.stringify({
      type: "item.completed",
      item: { id: "i2", type: "command_execution", command: "ls -la" },
    });
    const result = protocol.processLine(ID, line);
    expect(result.events[0]).toMatchObject({ type: "tool_call", toolName: "command_execution" });
  });

  it("emits tool_call and tool_result for command_execution with output", () => {
    const line = JSON.stringify({
      type: "item.completed",
      item: { id: "i3", type: "command_execution", command: "echo hi", output: "hi\n", status: "completed" },
    });
    const result = protocol.processLine(ID, line);
    expect(result.events).toHaveLength(2);
    expect(result.events[0]).toMatchObject({ type: "tool_call", toolName: "command_execution" });
    expect(result.events[1]).toMatchObject({
      type: "tool_result",
      toolName: "command_execution",
      output: "hi\n",
      isError: false,
    });
  });

  it("marks tool_result as error when status is error", () => {
    const line = JSON.stringify({
      type: "item.completed",
      item: { id: "i4", type: "command_execution", command: "exit 1", output: "failed", status: "error" },
    });
    const result = protocol.processLine(ID, line);
    expect(result.events[1]).toMatchObject({ type: "tool_result", isError: true });
  });

  it("signals isDone on turn.completed", () => {
    const line = JSON.stringify({ type: "turn.completed", usage: { input_tokens: 100, output_tokens: 50 } });
    const result = protocol.processLine(ID, line);
    expect(result.isDone).toBe(true);
    expect(result.events).toHaveLength(0);
  });

  it("signals isDone and emits error on turn.failed", () => {
    const line = JSON.stringify({ type: "turn.failed" });
    const result = protocol.processLine(ID, line);
    expect(result.isDone).toBe(true);
    expect(result.events[0]).toMatchObject({ type: "error" });
  });

  it("ignores unknown event types", () => {
    const line = JSON.stringify({ type: "thread.started", thread_id: "abc" });
    const result = protocol.processLine(ID, line);
    expect(result.events).toHaveLength(0);
    expect(result.isDone).toBe(false);
  });

  it("ignores malformed JSON", () => {
    const result = protocol.processLine(ID, "not json {{");
    expect(result.events).toHaveLength(0);
    expect(result.isDone).toBe(false);
  });
});
