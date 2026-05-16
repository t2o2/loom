import { describe, expect, it } from "vitest";
import { appendEvent, assembleContextPrompt, createSession, forkSession } from "./logic.js";
import type { SessionEvent } from "./types.js";

describe("createSession", () => {
  it("creates session with empty events", () => {
    const s = createSession("s1", "build a REST API");
    expect(s.id).toBe("s1");
    expect(s.task).toBe("build a REST API");
    expect(s.events).toHaveLength(0);
  });
});

describe("appendEvent", () => {
  it("appends event immutably", () => {
    const s = createSession("s1", "task");
    const event: SessionEvent = {
      type: "user_message",
      content: "hello",
      timestamp: 1000,
    };
    const s2 = appendEvent(s, event);
    expect(s.events).toHaveLength(0);
    expect(s2.events).toHaveLength(1);
    expect(s2.events[0]).toEqual(event);
  });
});

describe("forkSession", () => {
  it("forks all events when no index given", () => {
    let s = createSession("s1", "task");
    s = appendEvent(s, { type: "user_message", content: "hello", timestamp: 1 });
    s = appendEvent(s, { type: "user_message", content: "world", timestamp: 2 });

    const forked = forkSession(s, "s2");
    expect(forked.id).toBe("s2");
    expect(forked.forkedFromId).toBe("s1");
    expect(forked.events).toHaveLength(2);
    expect(forked.forkedAtEventIndex).toBe(2);
  });

  it("forks up to given index", () => {
    let s = createSession("s1", "task");
    s = appendEvent(s, { type: "user_message", content: "hello", timestamp: 1 });
    s = appendEvent(s, { type: "user_message", content: "world", timestamp: 2 });

    const forked = forkSession(s, "s2", 1);
    expect(forked.events).toHaveLength(1);
    expect(forked.forkedAtEventIndex).toBe(1);
  });

  it("forked events are independent from source", () => {
    let s = createSession("s1", "task");
    s = appendEvent(s, { type: "user_message", content: "hello", timestamp: 1 });

    const forked = forkSession(s, "s2");
    const modified = appendEvent(forked, {
      type: "user_message",
      content: "extra",
      timestamp: 2,
    });
    expect(modified.events).toHaveLength(2);
    expect(forked.events).toHaveLength(1);
  });
});

describe("assembleContextPrompt", () => {
  it("builds prompt with task and events", () => {
    let s = createSession("s1", "build a REST API");
    s = appendEvent(s, { type: "user_message", content: "use Express", timestamp: 1 });
    s = appendEvent(s, {
      type: "tool_call",
      agentId: "a1",
      toolName: "write_file",
      toolInput: { path: "index.ts" },
      timestamp: 2,
    });

    const prompt = assembleContextPrompt(s);
    expect(prompt).toContain("Task: build a REST API");
    expect(prompt).toContain("User: use Express");
    expect(prompt).toContain("Tool call: write_file");
  });
});
