import { describe, expect, it } from "vitest";
import { parseCommand } from "./parseCommand.js";

describe("parseCommand", () => {
  it("parses quit", () => {
    expect(parseCommand("q")).toEqual({ type: "quit" });
  });

  it("parses pause", () => {
    expect(parseCommand("p")).toEqual({ type: "pause" });
  });

  it("parses resume", () => {
    expect(parseCommand("r")).toEqual({ type: "resume" });
  });

  it("parses kill with agentId", () => {
    expect(parseCommand("k agent-123")).toEqual({ type: "kill", agentId: "agent-123" });
  });

  it("parses send message", () => {
    expect(parseCommand("m agent-123 hello world")).toEqual({
      type: "message",
      agentId: "agent-123",
      content: "hello world",
    });
  });

  it("trims leading/trailing whitespace", () => {
    expect(parseCommand("  q  ")).toEqual({ type: "quit" });
  });

  it("returns unknown for unrecognized input", () => {
    expect(parseCommand("x foo")).toEqual({ type: "unknown", input: "x foo" });
  });

  it("returns unknown for kill without agentId", () => {
    expect(parseCommand("k")).toEqual({ type: "unknown", input: "k" });
  });

  it("returns unknown for message with only agentId and no content", () => {
    expect(parseCommand("m agent-123")).toEqual({ type: "unknown", input: "m agent-123" });
  });

  it("returns unknown for empty input", () => {
    expect(parseCommand("")).toEqual({ type: "unknown", input: "" });
  });
});
