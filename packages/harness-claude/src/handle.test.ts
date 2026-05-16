import { describe, it, expect, vi, beforeEach } from "vitest";
import { ClaudeAgentHandle } from "./handle.js";
import { EventEmitter } from "events";
import type { SessionEvent } from "@loom/core";

function createMockProc() {
  const stdout = new EventEmitter();
  const stdin = {
    write: vi.fn((_data: string, cb?: (err?: Error) => void) => {
      cb?.();
      return true;
    }),
    end: vi.fn(),
  };
  const proc = Object.assign(new EventEmitter(), {
    stdout,
    stdin,
    stderr: new EventEmitter(),
    kill: vi.fn(),
    pid: 123,
  });
  (stdout as any).setEncoding = vi.fn();
  return proc;
}

function feedLine(proc: ReturnType<typeof createMockProc>, obj: unknown) {
  proc.stdout.emit("data", JSON.stringify(obj) + "\n");
}

describe("ClaudeAgentHandle — callback support", () => {
  let proc: ReturnType<typeof createMockProc>;
  let handle: ClaudeAgentHandle;
  let events: SessionEvent[];

  beforeEach(() => {
    proc = createMockProc();
    handle = new ClaudeAgentHandle("agent-1", proc as any);
    events = [];
    handle.onEvent((e) => events.push(e));
  });

  it("transitions to waiting when ask_orchestrator tool_call is detected", () => {
    feedLine(proc, {
      type: "assistant",
      message: {
        content: [{
          type: "tool_use",
          id: "tu1",
          name: "mcp__loom__ask_orchestrator",
          input: { question: "Should I use approach A or B?" },
        }],
      },
      session_id: "s1",
    });

    expect(handle.status).toBe("waiting");
  });

  it("emits agent_question event when callback tool is called", () => {
    feedLine(proc, {
      type: "assistant",
      message: {
        content: [{
          type: "tool_use",
          id: "tu1",
          name: "mcp__loom__ask_orchestrator",
          input: { question: "Is this the right file?", context: "Found 3 candidates" },
        }],
      },
      session_id: "s1",
    });

    const questionEvent = events.find((e) => e.type === "agent_question");
    expect(questionEvent).toBeDefined();
    expect(questionEvent?.type === "agent_question" && questionEvent.question).toBe("Is this the right file?");
    expect(questionEvent?.type === "agent_question" && questionEvent.context).toBe("Found 3 candidates");
  });

  it("resolves waitForIdle when entering waiting state", async () => {
    const waitPromise = handle.waitForIdle();

    feedLine(proc, {
      type: "assistant",
      message: {
        content: [{
          type: "tool_use",
          id: "tu1",
          name: "mcp__loom__ask_orchestrator",
          input: { question: "help?" },
        }],
      },
      session_id: "s1",
    });

    await expect(waitPromise).resolves.toBeUndefined();
  });

  it("routes sendMessage to reply channel when in waiting state", async () => {
    feedLine(proc, {
      type: "assistant",
      message: {
        content: [{
          type: "tool_use",
          id: "tu1",
          name: "mcp__loom__ask_orchestrator",
          input: { question: "A or B?" },
        }],
      },
      session_id: "s1",
    });

    expect(handle.status).toBe("waiting");

    // getReply() is what the HTTP callback server awaits
    const replyPromise = handle.getReply();

    await handle.sendMessage("Use approach A");

    const answer = await replyPromise;
    expect(answer).toBe("Use approach A");
    expect(handle.status).toBe("running");
    // stdin should NOT be written — reply goes via callback channel
    expect(proc.stdin.write).not.toHaveBeenCalled();
  });

  it("routes sendMessage to stdin when NOT in waiting state", async () => {
    // Get past starting state
    feedLine(proc, {
      type: "system",
      subtype: "init",
      session_id: "s1",
      model: "claude-opus-4-6",
    });
    feedLine(proc, {
      type: "result",
      subtype: "success",
      is_error: false,
      result: "done",
      session_id: "s1",
    });

    await handle.waitForIdle();
    await handle.sendMessage("continue working");
    expect(proc.stdin.write).toHaveBeenCalled();
  });

  it("still emits tool_call event for the callback tool", () => {
    feedLine(proc, {
      type: "assistant",
      message: {
        content: [{
          type: "tool_use",
          id: "tu1",
          name: "mcp__loom__ask_orchestrator",
          input: { question: "help?" },
        }],
      },
      session_id: "s1",
    });

    const toolCallEvent = events.find((e) => e.type === "tool_call");
    expect(toolCallEvent).toBeDefined();
  });

  it("getReply returns null when not in waiting state", () => {
    expect(handle.getReply()).toBeNull();
  });

  it("handles reversed ordering: sendMessage before getReply (race condition)", async () => {
    feedLine(proc, {
      type: "assistant",
      message: {
        content: [{
          type: "tool_use",
          id: "tu1",
          name: "mcp__loom__ask_orchestrator",
          input: { question: "Which file?" },
        }],
      },
      session_id: "s1",
    });

    expect(handle.status).toBe("waiting");

    // Orchestrator replies BEFORE HTTP callback server calls getReply
    await handle.sendMessage("Use file.ts");
    expect(handle.status).toBe("running");

    // HTTP request arrives late — getReply should return the buffered answer
    const answer = await handle.getReply();
    expect(answer).toBe("Use file.ts");
  });

  it("clears buffered reply on next enterWaiting", async () => {
    feedLine(proc, {
      type: "assistant",
      message: {
        content: [{
          type: "tool_use",
          id: "tu1",
          name: "mcp__loom__ask_orchestrator",
          input: { question: "First question" },
        }],
      },
      session_id: "s1",
    });

    await handle.sendMessage("First answer");

    // Agent asks a new question — buffer should be cleared
    feedLine(proc, {
      type: "assistant",
      message: {
        content: [{
          type: "tool_use",
          id: "tu2",
          name: "mcp__loom__ask_orchestrator",
          input: { question: "Second question" },
        }],
      },
      session_id: "s1",
    });

    // getReply should NOT return the stale "First answer"
    const replyPromise = handle.getReply();
    expect(replyPromise).not.toBeNull();

    // Resolve with the correct answer
    await handle.sendMessage("Second answer");
    const answer = await replyPromise;
    expect(answer).toBe("Second answer");
  });
});
