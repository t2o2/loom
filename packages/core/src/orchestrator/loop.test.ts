import { describe, expect, it, vi } from "vitest";
import { runOrchestrator } from "./loop.js";
import type { OrchestratorDeps } from "./loop.js";
import type { ReasoningEngine, OrchestratorObservation } from "./ports.js";
import type { SessionStore } from "../session/ports.js";
import type { ContextStore } from "../context/ports.js";
import type { HarnessAdapter } from "../harness/ports.js";
import type { AgentHandle } from "../harness/types.js";
import type { Session, SessionEvent } from "../session/types.js";
import type { ContextEntry, ContextQuery } from "../context/types.js";

function makeSessionStore(): SessionStore {
  const sessions = new Map<string, Session>();
  const events = new Map<string, SessionEvent[]>();

  return {
    async createSession(id, task) {
      const s: Session = { id, task, createdAt: Date.now(), events: [] };
      sessions.set(id, s);
      events.set(id, []);
      return s;
    },
    async appendEvent(sessionId, event) {
      events.get(sessionId)?.push(event);
    },
    async getEvents(sessionId) {
      return events.get(sessionId) ?? [];
    },
    async getSession(sessionId) {
      return sessions.get(sessionId) ?? null;
    },
    async listSessions() {
      return [...sessions.values()];
    },
    async forkSession(sourceId, newId, upToEventIndex) {
      const source = sessions.get(sourceId);
      if (!source) throw new Error(`Session not found: ${sourceId}`);
      const evts = (events.get(sourceId) ?? []).slice(0, upToEventIndex);
      const forked: Session = {
        id: newId,
        task: source.task,
        forkedFromId: sourceId,
        forkedAtEventIndex: upToEventIndex,
        createdAt: Date.now(),
        events: evts,
      };
      sessions.set(newId, forked);
      events.set(newId, [...evts]);
      return forked;
    },
  };
}

function makeContextStore(): ContextStore {
  const entries: ContextEntry[] = [];
  return {
    async store(entry) {
      entries.push(entry);
    },
    async query(_q: ContextQuery) {
      return entries;
    },
    async delete(id) {
      const idx = entries.findIndex((e) => e.id === id);
      if (idx >= 0) entries.splice(idx, 1);
    },
  };
}

function makeAgentHandle(agentId: string): AgentHandle {
  const handlers: Array<(e: SessionEvent) => void> = [];
  return {
    agentId,
    status: "idle",
    sendMessage: vi.fn(),
    kill: vi.fn(),
    onEvent(handler) {
      handlers.push(handler);
    },
    async waitForIdle() {},
  };
}

describe("runOrchestrator", () => {
  it("finishes when reasoning returns finish tool", async () => {
    const calls: OrchestratorObservation[] = [];

    const reasoning: ReasoningEngine = {
      async decide(obs) {
        calls.push(obs);
        return { tool: "finish", summary: "done" };
      },
    };

    const deps: OrchestratorDeps = {
      reasoning,
      sessionStore: makeSessionStore(),
      contextStore: makeContextStore(),
      harnessAdapters: new Map(),
    };

    const result = await runOrchestrator("build a thing", deps);
    expect(result).toBe("done");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.task).toBe("build a thing");
    expect(calls[0]?.iterationCount).toBe(1);
  });

  it("launches an agent when reasoning returns launch_agent", async () => {
    let step = 0;
    const handle = makeAgentHandle("a1");

    const reasoning: ReasoningEngine = {
      async decide() {
        step++;
        if (step === 1) {
          return {
            tool: "launch_agent",
            agentId: "a1",
            task: "build it",
            harness: { type: "claude-code" as const, workingDir: "/tmp" },
            model: { modelId: "claude-opus-4-6" },
            session: { id: "agent-session-1" },
            context: { scope: "none" as const },
          };
        }
        return { tool: "finish", summary: "launched" };
      },
    };

    const adapter: HarnessAdapter = {
      harnessType: "claude-code",
      launch: vi.fn().mockResolvedValue(handle),
    };

    const deps: OrchestratorDeps = {
      reasoning,
      sessionStore: makeSessionStore(),
      contextStore: makeContextStore(),
      harnessAdapters: new Map([["claude-code", adapter]]),
    };

    const result = await runOrchestrator("build a thing", deps);
    expect(result).toBe("launched");
    expect(adapter.launch).toHaveBeenCalledOnce();
  });

  it("stops after max iterations", async () => {
    const reasoning: ReasoningEngine = {
      async decide() {
        return { tool: "store_context", sessionId: "s", kind: "note", content: "x" };
      },
    };

    const deps: OrchestratorDeps = {
      reasoning,
      sessionStore: makeSessionStore(),
      contextStore: makeContextStore(),
      harnessAdapters: new Map(),
    };

    const result = await runOrchestrator("task", deps, { maxIterations: 3 });
    expect(result).toContain("max iterations");
  });

  it("emits agent_result event after wait_for_agent resolves", async () => {
    let step = 0;
    // Build a handle whose waitForIdle fires events before resolving,
    // so agentSummaries is populated when the orchestrator emits agent_result.
    const eventHandlers: Array<(e: SessionEvent) => void> = [];
    const handle: AgentHandle = {
      agentId: "a1",
      status: "idle",
      sendMessage: vi.fn(),
      kill: vi.fn(),
      onEvent(h) { eventHandlers.push(h); },
      async waitForIdle() {
        for (const h of eventHandlers) {
          h({ type: "text_output", agentId: "a1", content: "Task complete: all tests pass", timestamp: Date.now() });
          h({ type: "agent_completed", agentId: "a1", exitCode: 0, timestamp: Date.now() });
        }
      },
    };

    const reasoning: ReasoningEngine = {
      async decide() {
        step++;
        if (step === 1) {
          return {
            tool: "launch_agent",
            agentId: "a1",
            task: "do work",
            harness: { type: "claude-code" as const, workingDir: "/tmp" },
            model: { modelId: "claude-opus-4-6" },
            session: { id: "agent-session-2" },
            context: { scope: "none" as const },
          };
        }
        if (step === 2) {
          return { tool: "wait_for_agent", agentId: "a1", timeoutMs: 5000 };
        }
        return { tool: "finish", summary: "done" };
      },
    };

    const adapter: HarnessAdapter = {
      harnessType: "claude-code",
      launch: vi.fn().mockResolvedValue(handle),
    };

    const emittedEvents: SessionEvent[] = [];

    const deps: OrchestratorDeps = {
      reasoning,
      sessionStore: makeSessionStore(),
      contextStore: makeContextStore(),
      harnessAdapters: new Map([["claude-code", adapter]]),
    };

    await runOrchestrator("build a thing", deps, {
      onEvent: (e) => emittedEvents.push(e),
    });

    const resultEvent = emittedEvents.find((e) => e.type === "agent_result");
    expect(resultEvent).toBeDefined();
    expect(resultEvent?.type === "agent_result" && resultEvent.exitCode).toBe(0);
    expect(resultEvent?.type === "agent_result" && resultEvent.summary).toContain("Task complete");
  });

  it("run_tests calls commandRunner and emits text_output with result", async () => {
    let step = 0;
    const reasoning: ReasoningEngine = {
      async decide() {
        step++;
        if (step === 1) return { tool: "run_tests", command: "pnpm test", timeoutMs: 5000 };
        return { tool: "finish", summary: "tests passed" };
      },
    };

    const commandRunner = {
      run: vi.fn().mockResolvedValue({ exitCode: 0, output: "All 42 tests pass" }),
    };

    const emittedEvents: SessionEvent[] = [];
    const deps: OrchestratorDeps = {
      reasoning,
      sessionStore: makeSessionStore(),
      contextStore: makeContextStore(),
      harnessAdapters: new Map(),
      commandRunner,
    };

    await runOrchestrator("verify", deps, { onEvent: (e) => emittedEvents.push(e) });

    expect(commandRunner.run).toHaveBeenCalledWith("pnpm test", expect.any(String), 5000);
    const output = emittedEvents.find((e) => e.type === "text_output" && e.agentId === "system");
    expect(output?.type === "text_output" && output.content).toContain("42 tests pass");
  });

  it("run_tests without commandRunner emits error event", async () => {
    let step = 0;
    const reasoning: ReasoningEngine = {
      async decide() {
        step++;
        if (step === 1) return { tool: "run_tests", command: "pnpm test", timeoutMs: 5000 };
        return { tool: "finish", summary: "done" };
      },
    };

    const emittedEvents: SessionEvent[] = [];
    const deps: OrchestratorDeps = {
      reasoning,
      sessionStore: makeSessionStore(),
      contextStore: makeContextStore(),
      harnessAdapters: new Map(),
    };

    await runOrchestrator("verify", deps, { onEvent: (e) => emittedEvents.push(e) });
    const errorEvent = emittedEvents.find((e) => e.type === "error");
    expect(errorEvent).toBeDefined();
  });

  it("rejects launch_agent with a disallowed harness type", async () => {
    const reasoning: ReasoningEngine = {
      async decide() {
        return {
          tool: "launch_agent",
          agentId: "a1",
          task: "do work",
          harness: { type: "codex", workingDir: "/tmp" },
          model: { modelId: "gpt-4o" },
          session: { id: "s1" },
          context: { scope: "none" as const },
        };
      },
    };

    const adapter: HarnessAdapter = {
      harnessType: "codex",
      launch: vi.fn(),
    };

    const deps: OrchestratorDeps = {
      reasoning,
      sessionStore: makeSessionStore(),
      contextStore: makeContextStore(),
      harnessAdapters: new Map(["codex", adapter].map((v, i, a) => i % 2 === 0 ? null : [a[i - 1], v]).filter(Boolean) as any),
      allowedHarnessTypes: ["claude-code"],
    };

    // Use a proper map
    const harnessMap = new Map<string, HarnessAdapter>();
    harnessMap.set("codex", adapter);
    deps.harnessAdapters = harnessMap;

    await expect(runOrchestrator("task", deps)).rejects.toThrow(
      'Harness type "codex" is not allowed',
    );
  });

  it("rejects launch_agent with a disallowed model ID", async () => {
    let step = 0;
    const reasoning: ReasoningEngine = {
      async decide() {
        step++;
        return {
          tool: "launch_agent",
          agentId: "a1",
          task: "do work",
          harness: { type: "claude-code", workingDir: "/tmp" },
          model: { modelId: "gpt-4o" },
          session: { id: "s1" },
          context: { scope: "none" as const },
        };
      },
    };

    const adapter: HarnessAdapter = {
      harnessType: "claude-code",
      launch: vi.fn(),
    };

    const deps: OrchestratorDeps = {
      reasoning,
      sessionStore: makeSessionStore(),
      contextStore: makeContextStore(),
      harnessAdapters: new Map([["claude-code", adapter]]),
      allowedModelIds: ["claude-sonnet-4-6", "claude-opus-4-6"],
    };

    await expect(runOrchestrator("task", deps)).rejects.toThrow(
      'Model "gpt-4o" is not allowed',
    );
  });

  it("allows launch_agent when model and harness are in the allowlists", async () => {
    let step = 0;
    const handle = makeAgentHandle("a1");

    const reasoning: ReasoningEngine = {
      async decide() {
        step++;
        if (step === 1) {
          return {
            tool: "launch_agent",
            agentId: "a1",
            task: "do work",
            harness: { type: "claude-code", workingDir: "/tmp" },
            model: { modelId: "claude-sonnet-4-6" },
            session: { id: "s1" },
            context: { scope: "none" as const },
          };
        }
        return { tool: "finish", summary: "done" };
      },
    };

    const adapter: HarnessAdapter = {
      harnessType: "claude-code",
      launch: vi.fn().mockResolvedValue(handle),
    };

    const deps: OrchestratorDeps = {
      reasoning,
      sessionStore: makeSessionStore(),
      contextStore: makeContextStore(),
      harnessAdapters: new Map([["claude-code", adapter]]),
      allowedModelIds: ["claude-sonnet-4-6"],
      allowedHarnessTypes: ["claude-code"],
    };

    const result = await runOrchestrator("task", deps);
    expect(result).toBe("done");
    expect(adapter.launch).toHaveBeenCalledOnce();
  });
});
