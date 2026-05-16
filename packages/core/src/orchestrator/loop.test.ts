import { describe, expect, it, vi } from "vitest";
import { runOrchestrator } from "./loop.js";
import type { OrchestratorDeps } from "./loop.js";
import type { ReasoningEngine, OrchestratorObservation, SourceControl, IsolationHandle } from "./ports.js";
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
        return [{ tool: "finish", summary: "done" }];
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
          return [{
            tool: "launch_agent",
            agentId: "a1",
            task: "build it",
            harness: { type: "claude-code" as const, workingDir: "/tmp" },
            model: { modelId: "claude-opus-4-6" },
            session: { id: "agent-session-1" },
            context: { scope: "none" as const },
          }];
        }
        return [{ tool: "finish", summary: "launched" }];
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

  it("generates an agent session id when reasoning omits session.id", async () => {
    let step = 0;
    const handle = makeAgentHandle("a1");
    const sessionStore = makeSessionStore();
    const ids = ["orchestrator-session", "generated-agent-session"];

    const reasoning: ReasoningEngine = {
      async decide() {
        step++;
        if (step === 1) {
          return [{
            tool: "launch_agent",
            agentId: "a1",
            task: "build it",
            harness: { type: "claude-code" as const, workingDir: "/tmp" },
            model: { modelId: "claude-opus-4-6" },
            session: {},
            context: { scope: "none" as const },
          }];
        }
        return [{ tool: "finish", summary: "launched" }];
      },
    };

    const adapter: HarnessAdapter = {
      harnessType: "claude-code",
      launch: vi.fn().mockResolvedValue(handle),
    };

    const result = await runOrchestrator("build a thing", {
      reasoning,
      sessionStore,
      contextStore: makeContextStore(),
      harnessAdapters: new Map([["claude-code", adapter]]),
      generateId: () => ids.shift() ?? "unexpected-id",
    });

    expect(result).toBe("launched");
    const sessions = await sessionStore.listSessions();
    expect(sessions.map((s) => s.id)).toContain("generated-agent-session");
  });

  it("stops after max iterations", async () => {
    const reasoning: ReasoningEngine = {
      async decide() {
        return [{ tool: "store_context", sessionId: "s", kind: "note", content: "x" }];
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
          return [{
            tool: "launch_agent",
            agentId: "a1",
            task: "do work",
            harness: { type: "claude-code" as const, workingDir: "/tmp" },
            model: { modelId: "claude-opus-4-6" },
            session: { id: "agent-session-2" },
            context: { scope: "none" as const },
          }];
        }
        if (step === 2) {
          return [{ tool: "wait_for_agent", agentId: "a1", timeoutMs: 5000 }];
        }
        return [{ tool: "finish", summary: "done" }];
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
        if (step === 1) return [{ tool: "run_tests", command: "pnpm test", timeoutMs: 5000 }];
        return [{ tool: "finish", summary: "tests passed" }];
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
        if (step === 1) return [{ tool: "run_tests", command: "pnpm test", timeoutMs: 5000 }];
        return [{ tool: "finish", summary: "done" }];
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
        return [{
          tool: "launch_agent",
          agentId: "a1",
          task: "do work",
          harness: { type: "codex", workingDir: "/tmp" },
          model: { modelId: "gpt-4o" },
          session: { id: "s1" },
          context: { scope: "none" as const },
        }];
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
        return [{
          tool: "launch_agent",
          agentId: "a1",
          task: "do work",
          harness: { type: "claude-code", workingDir: "/tmp" },
          model: { modelId: "gpt-4o" },
          session: { id: "s1" },
          context: { scope: "none" as const },
        }];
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
          return [{
            tool: "launch_agent",
            agentId: "a1",
            task: "do work",
            harness: { type: "claude-code", workingDir: "/tmp" },
            model: { modelId: "claude-sonnet-4-6" },
            session: { id: "s1" },
            context: { scope: "none" as const },
          }];
        }
        return [{ tool: "finish", summary: "done" }];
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

  // --- Auto-merge tests ---

  it("auto-merges remaining worktrees when finish is called without explicit merge", async () => {
    let step = 0;
    const handle = makeAgentHandle("a1");

    const isolation: IsolationHandle = {
      path: "/tmp/loom-a1-worktree",
      remove: vi.fn().mockResolvedValue(undefined),
    };

    const sourceControl: SourceControl = {
      createIsolation: vi.fn().mockResolvedValue(isolation),
      mergeIsolation: vi.fn().mockResolvedValue({ merged: true, output: "Fast-forward" }),
      completeMerge: vi.fn().mockResolvedValue({ merged: true, output: "ok" }),
      abortMerge: vi.fn().mockResolvedValue(undefined),
    };

    const reasoning: ReasoningEngine = {
      async decide() {
        step++;
        if (step === 1) {
          return [{
            tool: "launch_agent",
            agentId: "a1",
            task: "do work",
            harness: { type: "claude-code" as const, workingDir: "/tmp" },
            model: { modelId: "claude-sonnet-4-6" },
            session: { id: "s1" },
            context: { scope: "none" as const },
          }];
        }
        // Step 2: wait for agent
        if (step === 2) return [{ tool: "wait_for_agent", agentId: "a1", timeoutMs: 5000 }];
        // Step 3: finish WITHOUT calling merge_agent_work
        return [{ tool: "finish", summary: "done without merge" }];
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
      sourceControl,
    };

    const result = await runOrchestrator("task", deps, {
      onEvent: (e) => emittedEvents.push(e),
    });

    expect(result).toBe("done without merge");
    // Auto-merge should have been called since we never called merge_agent_work
    expect(sourceControl.mergeIsolation).toHaveBeenCalledOnce();
    expect(sourceControl.mergeIsolation).toHaveBeenCalledWith(
      expect.any(String),
      isolation,
      expect.stringContaining("auto-merge"),
    );
    // Worktree should be cleaned up
    expect(isolation.remove).toHaveBeenCalled();
    // An auto-merge event should be emitted
    const mergeEvent = emittedEvents.find(
      (e) => e.type === "text_output" && "content" in e && (e as any).content.includes("Auto-merged"),
    );
    expect(mergeEvent).toBeDefined();
  });

  it("auto-merges remaining worktrees when max iterations is reached", async () => {
    const isolation: IsolationHandle = {
      path: "/tmp/loom-a1-worktree",
      remove: vi.fn().mockResolvedValue(undefined),
    };

    const sourceControl: SourceControl = {
      createIsolation: vi.fn().mockResolvedValue(isolation),
      mergeIsolation: vi.fn().mockResolvedValue({ merged: true, output: "Fast-forward" }),
      completeMerge: vi.fn().mockResolvedValue({ merged: true, output: "Resolved" }),
      abortMerge: vi.fn().mockResolvedValue(undefined),
    };

    let launched = false;
    const handle = makeAgentHandle("a1");

    const reasoning: ReasoningEngine = {
      async decide() {
        if (!launched) {
          launched = true;
          return [{
            tool: "launch_agent",
            agentId: "a1",
            task: "do work",
            harness: { type: "claude-code" as const, workingDir: "/tmp" },
            model: { modelId: "claude-sonnet-4-6" },
            session: { id: "s1" },
            context: { scope: "none" as const },
          }];
        }
        // Never call merge or finish — just store context until max iterations
        return [{ tool: "store_context", sessionId: "s1", kind: "note" as const, content: "thinking..." }];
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
      sourceControl,
    };

    const result = await runOrchestrator("task", deps, {
      maxIterations: 3,
      onEvent: (e) => emittedEvents.push(e),
    });

    expect(result).toContain("max iterations");
    expect(sourceControl.mergeIsolation).toHaveBeenCalledOnce();
    expect(isolation.remove).toHaveBeenCalled();
  });

  it("auto-merge emits error event on merge failure and leaves worktree intact", async () => {
    let step = 0;
    const handle = makeAgentHandle("a1");

    const isolation: IsolationHandle = {
      path: "/tmp/loom-a1-worktree",
      remove: vi.fn().mockResolvedValue(undefined),
    };

    const sourceControl: SourceControl = {
      createIsolation: vi.fn().mockResolvedValue(isolation),
      mergeIsolation: vi.fn().mockResolvedValue({
        merged: false,
        output: "CONFLICT (content): Merge conflict in src/index.ts",
      }),
      completeMerge: vi.fn().mockResolvedValue({ merged: true, output: "Resolved" }),
      abortMerge: vi.fn().mockResolvedValue(undefined),
    };

    const reasoning: ReasoningEngine = {
      async decide() {
        step++;
        if (step === 1) {
          return [{
            tool: "launch_agent",
            agentId: "a1",
            task: "do work",
            harness: { type: "claude-code" as const, workingDir: "/tmp" },
            model: { modelId: "claude-sonnet-4-6" },
            session: { id: "s1" },
            context: { scope: "none" as const },
          }];
        }
        return [{ tool: "finish", summary: "done" }];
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
      sourceControl,
    };

    await runOrchestrator("task", deps, {
      onEvent: (e) => emittedEvents.push(e),
    });

    // Merge should have been attempted
    expect(sourceControl.mergeIsolation).toHaveBeenCalledOnce();
    // Worktree must NOT be removed so the user can recover their work
    expect(isolation.remove).not.toHaveBeenCalled();
    // An error event for the merge failure should be emitted
    const mergeError = emittedEvents.find(
      (e) => e.type === "error" && "message" in e && (e as any).message.includes("Auto-merge failed"),
    );
    expect(mergeError).toBeDefined();
  });

  it("auto-merge emits error event on merge exception and leaves worktree intact", async () => {
    let step = 0;
    const handle = makeAgentHandle("a1");

    const isolation: IsolationHandle = {
      path: "/tmp/loom-a1-worktree",
      remove: vi.fn().mockResolvedValue(undefined),
    };

    const sourceControl: SourceControl = {
      createIsolation: vi.fn().mockResolvedValue(isolation),
      mergeIsolation: vi.fn().mockRejectedValue(new Error("git not found")),
      completeMerge: vi.fn().mockResolvedValue({ merged: true, output: "Resolved" }),
      abortMerge: vi.fn().mockResolvedValue(undefined),
    };

    const reasoning: ReasoningEngine = {
      async decide() {
        step++;
        if (step === 1) {
          return [{
            tool: "launch_agent",
            agentId: "a1",
            task: "do work",
            harness: { type: "claude-code" as const, workingDir: "/tmp" },
            model: { modelId: "claude-sonnet-4-6" },
            session: { id: "s1" },
            context: { scope: "none" as const },
          }];
        }
        return [{ tool: "finish", summary: "done" }];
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
      sourceControl,
    };

    await runOrchestrator("task", deps, {
      onEvent: (e) => emittedEvents.push(e),
    });

    expect(sourceControl.mergeIsolation).toHaveBeenCalledOnce();
    // Worktree must NOT be removed when merge threw — leave it for manual recovery
    expect(isolation.remove).not.toHaveBeenCalled();
    const mergeError = emittedEvents.find(
      (e) => e.type === "error" && "message" in e && (e as any).message.includes("Auto-merge error"),
    );
    expect(mergeError).toBeDefined();
  });

  it("explicit merge_agent_work leaves worktree intact when merge fails", async () => {
    let step = 0;
    const handle = makeAgentHandle("a1");

    const isolation: IsolationHandle = {
      path: "/tmp/loom-a1-worktree",
      remove: vi.fn().mockResolvedValue(undefined),
    };

    const sourceControl: SourceControl = {
      createIsolation: vi.fn().mockResolvedValue(isolation),
      mergeIsolation: vi.fn().mockResolvedValue({
        merged: false,
        output: "CONFLICT (content): Merge conflict in src/index.ts",
        conflicts: ["src/index.ts"],
      }),
      completeMerge: vi.fn().mockResolvedValue({ merged: true, output: "Resolved" }),
      abortMerge: vi.fn().mockResolvedValue(undefined),
    };

    const reasoning: ReasoningEngine = {
      async decide() {
        step++;
        if (step === 1) {
          return [{
            tool: "launch_agent",
            agentId: "a1",
            task: "do work",
            harness: { type: "claude-code" as const, workingDir: "/tmp" },
            model: { modelId: "claude-sonnet-4-6" },
            session: { id: "s1" },
            context: { scope: "none" as const },
          }];
        }
        if (step === 2) return [{ tool: "merge_agent_work", agentId: "a1", commitMessage: "feat: done" }];
        return [{ tool: "finish", summary: "done" }];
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
      sourceControl,
    };

    await runOrchestrator("task", deps, {
      onEvent: (e) => emittedEvents.push(e),
    });

    // merge_agent_work failed — worktree must be left for manual conflict resolution
    expect(isolation.remove).not.toHaveBeenCalled();
    const mergeError = emittedEvents.find(
      (e) => e.type === "error" && "message" in e && (e as any).message.includes("Merge conflict"),
    );
    expect(mergeError).toBeDefined();
  });

  it("onSnapshot fires each iteration with the correct shape", async () => {
    let step = 0;
    const handle = makeAgentHandle("a1");

    const reasoning: ReasoningEngine = {
      async decide() {
        step++;
        if (step === 1) {
          return [{
            tool: "launch_agent",
            agentId: "a1",
            task: "do work",
            harness: { type: "claude-code" as const, workingDir: "/tmp" },
            model: { modelId: "claude-opus-4-6" },
            session: { id: "s1" },
            context: { scope: "none" as const },
          }];
        }
        return [{ tool: "finish", summary: "done" }];
      },
    };

    const adapter: HarnessAdapter = {
      harnessType: "claude-code",
      launch: vi.fn().mockResolvedValue(handle),
    };

    const snapshots: import("./ports.js").OrchestratorSnapshot[] = [];

    await runOrchestrator("do work", {
      reasoning,
      sessionStore: makeSessionStore(),
      contextStore: makeContextStore(),
      harnessAdapters: new Map([["claude-code", adapter]]),
    }, {
      onSnapshot: (s) => snapshots.push(s),
    });

    expect(snapshots.length).toBeGreaterThanOrEqual(2);
    expect(snapshots[0]?.task).toBe("do work");
    expect(snapshots[0]?.iterationCount).toBe(1);
    // Second snapshot should show the launched agent
    const withAgent = snapshots.find((s) => s.activeAgents.length > 0);
    expect(withAgent).toBeDefined();
    expect(withAgent?.activeAgents[0]?.agentId).toBe("a1");
    expect(withAgent?.activeAgents[0]?.modelId).toBe("claude-opus-4-6");
    expect(withAgent?.activeAgents[0]?.harnessType).toBe("claude-code");
  });

  it("commandBus.drainCommands tools are executed before reasoning decisions", async () => {
    let step = 0;
    const handle = makeAgentHandle("a1");
    handle.sendMessage = vi.fn();

    const reasoning: ReasoningEngine = {
      async decide() {
        step++;
        if (step === 1) {
          return [{
            tool: "launch_agent",
            agentId: "a1",
            task: "do work",
            harness: { type: "claude-code" as const, workingDir: "/tmp" },
            model: { modelId: "claude-opus-4-6" },
            session: { id: "s1" },
            context: { scope: "none" as const },
          }];
        }
        return [{ tool: "finish", summary: "done" }];
      },
    };

    const adapter: HarnessAdapter = {
      harnessType: "claude-code",
      launch: vi.fn().mockResolvedValue(handle),
    };

    let drainCalled = false;
    const commandBus = {
      drainCommands: vi.fn().mockImplementation(() => {
        if (!drainCalled && step >= 1) {
          drainCalled = true;
          return [{ tool: "send_message" as const, agentId: "a1", content: "hello from UI" }];
        }
        return [];
      }),
    };

    await runOrchestrator("do work", {
      reasoning,
      sessionStore: makeSessionStore(),
      contextStore: makeContextStore(),
      harnessAdapters: new Map([["claude-code", adapter]]),
    }, {
      commandBus,
    });

    expect(commandBus.drainCommands).toHaveBeenCalled();
    expect(handle.sendMessage).toHaveBeenCalledWith("hello from UI");
  });

  it("explicit merge_agent_work prevents duplicate auto-merge", async () => {
    let step = 0;
    const handle = makeAgentHandle("a1");

    const isolation: IsolationHandle = {
      path: "/tmp/loom-a1-worktree",
      remove: vi.fn().mockResolvedValue(undefined),
    };

    const sourceControl: SourceControl = {
      createIsolation: vi.fn().mockResolvedValue(isolation),
      mergeIsolation: vi.fn().mockResolvedValue({ merged: true, output: "Fast-forward" }),
      completeMerge: vi.fn().mockResolvedValue({ merged: true, output: "Resolved" }),
      abortMerge: vi.fn().mockResolvedValue(undefined),
    };

    const reasoning: ReasoningEngine = {
      async decide() {
        step++;
        if (step === 1) {
          return [{
            tool: "launch_agent",
            agentId: "a1",
            task: "do work",
            harness: { type: "claude-code" as const, workingDir: "/tmp" },
            model: { modelId: "claude-sonnet-4-6" },
            session: { id: "s1" },
            context: { scope: "none" as const },
          }];
        }
        if (step === 2) return [{ tool: "wait_for_agent", agentId: "a1", timeoutMs: 5000 }];
        if (step === 3) return [{ tool: "merge_agent_work", agentId: "a1", commitMessage: "feat: done" }];
        return [{ tool: "finish", summary: "done" }];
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
      sourceControl,
    };

    await runOrchestrator("task", deps, {
      onEvent: (e) => emittedEvents.push(e),
    });

    // merge_agent_work was called explicitly, which removes the worktree from the map.
    // The finally block should NOT call mergeIsolation again.
    expect(sourceControl.mergeIsolation).toHaveBeenCalledOnce();
    expect(isolation.remove).toHaveBeenCalled();
  });

  it("deduplicates agentId when the same name is launched twice", async () => {
    let step = 0;
    const handle1 = makeAgentHandle("a1");
    const handle2 = makeAgentHandle("a1");
    let observedActiveAgents: Array<{ agentId: string }> = [];

    const reasoning: ReasoningEngine = {
      async decide(obs) {
        step++;
        if (step === 1) {
          // First launch — agentId "a1"
          return [{
            tool: "launch_agent",
            agentId: "a1",
            task: "part A",
            harness: { type: "claude-code" as const, workingDir: "/tmp" },
            model: { modelId: "claude-sonnet-4-6" },
            session: { id: "s-a" },
            context: { scope: "none" as const },
          }];
        }
        if (step === 2) {
          // Second launch — same agentId "a1" while first is still active
          return [{
            tool: "launch_agent",
            agentId: "a1",
            task: "part B",
            harness: { type: "claude-code" as const, workingDir: "/tmp" },
            model: { modelId: "claude-sonnet-4-6" },
            session: { id: "s-b" },
            context: { scope: "none" as const },
          }];
        }
        // Capture the observation on the third step, then finish
        observedActiveAgents = obs.activeAgents.map((a) => ({ agentId: a.agentId }));
        return [{ tool: "finish", summary: "done" }];
      },
    };

    let launchCallCount = 0;
    const adapter: HarnessAdapter = {
      harnessType: "claude-code",
      launch: vi.fn().mockImplementation(() => {
        launchCallCount++;
        return Promise.resolve(launchCallCount === 1 ? handle1 : handle2);
      }),
    };

    const deps: OrchestratorDeps = {
      reasoning,
      sessionStore: makeSessionStore(),
      contextStore: makeContextStore(),
      harnessAdapters: new Map([["claude-code", adapter]]),
    };

    await runOrchestrator("parallel task", deps);

    // Both agents should have been launched
    expect(adapter.launch).toHaveBeenCalledTimes(2);

    // The observation should show two distinct active agent IDs
    expect(observedActiveAgents).toHaveLength(2);
    const ids = observedActiveAgents.map((a) => a.agentId);
    expect(ids[0]).toBe("a1");
    // Second agent gets a nonce suffix; check it starts with "a1-" and has extra chars
    expect(ids[1]).toMatch(/^a1-[0-9a-f]{6}$/);
  });

  it("passes no contextSnippets to observation when context store is empty", async () => {
    const observations: OrchestratorObservation[] = [];

    const reasoning: ReasoningEngine = {
      async decide(obs) {
        observations.push(obs);
        return [{ tool: "finish", summary: "done" }];
      },
    };

    const deps: OrchestratorDeps = {
      reasoning,
      sessionStore: makeSessionStore(),
      contextStore: makeContextStore(), // empty store
      harnessAdapters: new Map(),
    };

    await runOrchestrator("build a REST API", deps);

    expect(observations[0]?.contextSnippets).toBeUndefined();
  });

  it("passes contextSnippets to observation when context store has entries", async () => {
    const observations: OrchestratorObservation[] = [];

    const reasoning: ReasoningEngine = {
      async decide(obs) {
        observations.push(obs);
        return [{ tool: "finish", summary: "done" }];
      },
    };

    const { store, entries: _entries } = (() => {
      const entries: ContextEntry[] = [
        {
          id: "ctx-1",
          sessionId: "s1",
          kind: "plan",
          content: "Previously built a REST API with Express",
          createdAt: Date.now(),
        },
      ];
      const store: ContextStore = {
        async store(entry) { entries.push(entry); },
        async query(_q) { return entries; },
        async delete(id) {
          const i = entries.findIndex((e) => e.id === id);
          if (i >= 0) entries.splice(i, 1);
        },
      };
      return { store, entries };
    })();

    const deps: OrchestratorDeps = {
      reasoning,
      sessionStore: makeSessionStore(),
      contextStore: store,
      harnessAdapters: new Map(),
    };

    await runOrchestrator("build a REST API", deps);

    expect(observations[0]?.contextSnippets).toBeDefined();
    expect(observations[0]?.contextSnippets?.length).toBeGreaterThan(0);
    expect(observations[0]?.contextSnippets?.[0]).toContain("Previously built a REST API");
  });

  it("user messages from commandBus appear in recentEvents passed to reasoning", async () => {
    const observations: OrchestratorObservation[] = [];
    const sessionId = "test-session-for-user-msg";

    const reasoning: ReasoningEngine = {
      async decide(obs) {
        observations.push(obs);
        // Finish on the first decide call so we keep it simple
        return [{ tool: "finish", summary: "done" }];
      },
    };

    // Command bus returns one user message on the first drain, then empty.
    // Using generateId ensures createSession is called (which initialises the
    // fake store's events map) and the matching sessionId is known upfront.
    let drained = false;
    const commandBus = {
      drainCommands: () => [],
      drainUserMessages: () => {
        if (!drained) {
          drained = true;
          return [{ sessionId, content: "Please focus on error handling" }];
        }
        return [];
      },
    };

    const deps: OrchestratorDeps = {
      reasoning,
      sessionStore: makeSessionStore(),
      contextStore: makeContextStore(),
      harnessAdapters: new Map(),
      // generateId returns the known sessionId so createSession is called with
      // it — this initialises the fake store's events map before appendEvent.
      generateId: () => sessionId,
    };

    await runOrchestrator("build a thing", deps, { commandBus });

    // drainUserMessages runs BEFORE recentEvents is read, so the user_message
    // must appear in the first observation's recentEvents.
    const firstObs = observations[0];
    expect(firstObs).toBeDefined();
    const userMsg = firstObs?.recentEvents.find((e) => e.type === "user_message");
    expect(userMsg).toBeDefined();
    expect(userMsg?.type === "user_message" && userMsg.content).toBe("Please focus on error handling");
  });

  it("query_context tool with empty store emits no output event", async () => {
    let step = 0;
    const reasoning: ReasoningEngine = {
      async decide() {
        step++;
        if (step === 1) return [{ tool: "query_context", text: "search terms", limit: 5 }];
        return [{ tool: "finish", summary: "done" }];
      },
    };

    const emittedEvents: SessionEvent[] = [];
    const deps: OrchestratorDeps = {
      reasoning,
      sessionStore: makeSessionStore(),
      contextStore: makeContextStore(), // empty store
      harnessAdapters: new Map(),
    };

    await runOrchestrator("task", deps, { onEvent: (e) => emittedEvents.push(e) });

    const contextResultEvent = emittedEvents.find(
      (e) => e.type === "text_output" && "content" in e && (e as any).content.includes("Context results"),
    );
    expect(contextResultEvent).toBeUndefined();
  });
});
