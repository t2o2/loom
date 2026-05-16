import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { startCallbackServer, type CallbackServer } from "./callback-server.js";
import { ClaudeAgentHandle } from "./handle.js";
import { EventEmitter } from "events";

function createMockProc() {
  const stdout = new EventEmitter();
  const stdin = {
    write: vi.fn((_data: string, cb?: (err?: Error) => void) => { cb?.(); return true; }),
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

describe("CallbackServer integration", () => {
  let server: CallbackServer;
  let proc: ReturnType<typeof createMockProc>;
  let handle: ClaudeAgentHandle;

  beforeEach(async () => {
    proc = createMockProc();
    handle = new ClaudeAgentHandle("agent-1", proc as any);
    server = await startCallbackServer(() => handle);
  });

  afterEach(async () => {
    await server.close();
  });

  it("returns 404 for non-question endpoints", async () => {
    const resp = await fetch(`http://127.0.0.1:${server.port}/other`, { method: "POST" });
    expect(resp.status).toBe(404);
  });

  it("returns 409 when agent is not in waiting state", async () => {
    const resp = await fetch(`http://127.0.0.1:${server.port}/question`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question: "hello?" }),
    });
    expect(resp.status).toBe(409);
  });

  it("blocks until orchestrator replies and returns the answer", async () => {
    // Put handle into waiting state
    feedLine(proc, {
      type: "assistant",
      message: {
        content: [{
          type: "tool_use",
          id: "tu1",
          name: "mcp__loom__ask_orchestrator",
          input: { question: "Which approach?" },
        }],
      },
      session_id: "s1",
    });

    expect(handle.status).toBe("waiting");

    // Simulate MCP server calling our HTTP endpoint
    const fetchPromise = fetch(`http://127.0.0.1:${server.port}/question`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question: "Which approach?" }),
    });

    // Simulate orchestrator replying after a short delay
    await new Promise((r) => setTimeout(r, 50));
    await handle.sendMessage("Use approach B");

    const resp = await fetchPromise;
    expect(resp.status).toBe(200);
    const body = await resp.json();
    expect(body).toEqual({ answer: "Use approach B" });
  });
});
