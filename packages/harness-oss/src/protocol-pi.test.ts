import { describe, it, expect } from "vitest";
import { PiProtocol } from "./protocol-pi.js";

const ID = "agent-1";

describe("PiProtocol", () => {
  const protocol = new PiProtocol();

  it("returns text_output for current message_update text_delta", () => {
    const line = JSON.stringify({
      type: "message_update",
      assistantMessageEvent: {
        type: "text_delta",
        delta: "Hello!",
      },
    });
    const result = protocol.processLine(ID, line);
    expect(result.events[0]).toMatchObject({ type: "text_output", content: "Hello!" });
    expect(result.isDone).toBe(false);
  });

  it("returns text_output for legacy content-block text_delta", () => {
    const line = JSON.stringify({
      type: "message_update",
      assistantMessageEvent: {
        type: "content_block_delta",
        delta: { type: "text_delta", text: "Hello!" },
      },
    });
    const result = protocol.processLine(ID, line);
    expect(result.events[0]).toMatchObject({ type: "text_output", content: "Hello!" });
    expect(result.isDone).toBe(false);
  });

  it("ignores message_update without text delta", () => {
    const line = JSON.stringify({
      type: "message_update",
      assistantMessageEvent: { type: "content_block_start" },
    });
    const result = protocol.processLine(ID, line);
    expect(result.events).toHaveLength(0);
  });

  it("returns tool_call for tool_execution_start", () => {
    const line = JSON.stringify({
      type: "tool_execution_start",
      toolCallId: "tc1",
      toolName: "bash",
      args: { command: "echo hi" },
    });
    const result = protocol.processLine(ID, line);
    expect(result.events[0]).toMatchObject({ type: "tool_call", toolName: "bash" });
  });

  it("returns tool_result for string tool_execution_end", () => {
    const line = JSON.stringify({
      type: "tool_execution_end",
      toolCallId: "tc1",
      toolName: "bash",
      result: "hi\n",
      isError: false,
    });
    const result = protocol.processLine(ID, line);
    expect(result.events[0]).toMatchObject({
      type: "tool_result",
      toolName: "bash",
      output: "hi\n",
      isError: false,
    });
  });

  it("returns tool_result text from current Pi rich content", () => {
    const line = JSON.stringify({
      type: "tool_execution_end",
      toolCallId: "tc1",
      toolName: "bash",
      result: { content: [{ type: "text", text: "hi\n" }] },
      isError: false,
    });
    const result = protocol.processLine(ID, line);
    expect(result.events[0]).toMatchObject({
      type: "tool_result",
      toolName: "bash",
      output: "hi\n",
      isError: false,
    });
  });

  it("marks tool_result as error when isError is true", () => {
    const line = JSON.stringify({
      type: "tool_execution_end",
      toolName: "bash",
      result: "command not found",
      isError: true,
    });
    const result = protocol.processLine(ID, line);
    expect(result.events[0]).toMatchObject({ type: "tool_result", isError: true });
  });

  it("signals isDone on agent_end", () => {
    const line = JSON.stringify({ type: "agent_end", messages: [] });
    const result = protocol.processLine(ID, line);
    expect(result.isDone).toBe(true);
    expect(result.events).toHaveLength(0);
  });

  it("does not signal isDone on message_end", () => {
    const line = JSON.stringify({ type: "message_end" });
    const result = protocol.processLine(ID, line);
    expect(result.isDone).toBe(false);
  });

  it("ignores session header and lifecycle events", () => {
    const line = JSON.stringify({ type: "session", version: 3, id: "abc" });
    const result = protocol.processLine(ID, line);
    expect(result.events).toHaveLength(0);
    expect(result.isDone).toBe(false);
  });

  it("ignores malformed JSON", () => {
    const result = protocol.processLine(ID, "not json");
    expect(result.events).toHaveLength(0);
  });
});
