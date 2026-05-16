# Loom Concurrent Multi-Agent — Implementation Plan

## Where Single-Agent Assumptions Live (and Where They Don't)

**The data structures are already multi-agent.** `activeAgents`, `agentWorktrees`, and
`agentSummaries` are all `Map<string, T>`. `launch_agent` can be called N times for N
different `agentId`s. `wait_for_agent` is keyed by agentId. The callback server in
`harness-claude` is **per-agent** — `ClaudeCodeAdapter` creates one `CallbackServer` per
agentId stored in its own `Map<string, CallbackServer>`, each bound to a random OS port
(`adapter.ts:13-17`). Git worktrees land in separate tmpdirs. None of these are bottlenecks.

**The actual bottlenecks** (in priority order):

1. **Strategy prompt** (`packages/reasoning-claude/src/engine.ts:33–41`) hardcodes serial
   flow: _"After `launch_agent`, immediately `wait_for_agent` — never skip this."_ This
   single sentence prevents parallel usage. A companion constraint — _"Always use exactly
   one tool per response"_ — means launching N agents requires N iterations, which is
   tolerable, but the serial ordering rule makes the model refuse to proceed without first
   waiting.

2. **No `wait_for_any_agent` primitive.** The orchestrator has no way to efficiently block
   until the first of N running agents completes. Without this, true parallelism requires
   either sequential polling or a custom retry loop in the strategy prompt.

3. **Global observation window** (`loop.ts:74`): `recentEvents.slice(-20)` is a flat slice
   across all agents and orchestrator events. With N concurrent agents, a single chatty
   agent evicts every other agent's events from the reasoning engine's view.

4. **Auto-merge `finally` block is sequential and silent** (`loop.ts:118–139`): unmerged
   worktrees are merged in Map iteration order at orchestrator exit. Merge failures emit an
   error event to a session that is already ending — the reasoner never gets a chance to
   respond. On conflict, the worktree is also removed, destroying the diff evidence.

5. **Merge serialization during orchestration**: today's serial loop makes concurrent
   `merge_agent_work` impossible — but once the strategy shifts to merge-as-you-go across
   N parallel agents, back-to-back `git merge` calls on the main worktree become a race
   hazard. Git's own index lock prevents data corruption but produces opaque errors rather
   than structured failures.

---

## Phase 0 — Strategy Prompt Rewrite

**Highest leverage, lowest risk. No loop code changes required.**

### File: `packages/reasoning-claude/src/engine.ts`

Replace `SYSTEM_PROMPT_BASE` (lines 19–41). Specific changes:

**Remove:**
- Line 35: `"2. After launch_agent, immediately wait_for_agent — never skip this"` — this is
  the primary behavioural lock.
- Line 41: `"Always use exactly one tool per response"` — accurate as a runtime constraint
  (the loop enforces it) but creates serial bias when stated in the prompt; remove it.

**Add — Parallel Execution Pattern section:**

```
Multi-agent strategy (decomposable tasks):
1. store_context the task breakdown as a plan (kind=plan, sessionId=<orchestratorSessionId>)
2. Launch N agents concurrently — one launch_agent per iteration; they run in parallel
   while you make your next decision
3. wait_for_any_agent [agent1, agent2, ...] to unblock when the first finishes
4. For each completed agent: run_tests → merge_agent_work
   Merges are serialized automatically — you never need to coordinate them explicitly
5. Repeat wait_for_any_agent until all agents are done
6. finish with a combined summary

Single-agent strategy (simple tasks, default):
1. query_context for prior work → launch_agent → wait_for_agent
2. run_tests → merge_agent_work → finish
3. If tests fail: send_message to the agent with the test output

Conflict handling:
- If merge_agent_work returns an error: the conflict details are in recentEvents
  a. send_message to a still-running agent asking it to avoid the conflicted files
  b. kill_agent the conflicted agent and reassign its remaining work

Observation notes:
- activeAgents shows all running agents and their current status
- Agent events are grouped per-agent — read each section independently
- An agent with status "waiting" is asking you a question; check its [question] event
- Agents that have completed are no longer in activeAgents; their results are in
  [agent_result] events
```

**Add a worked pseudocode example** (2–3 iterations showing launch → wait_for_any → merge
→ repeat) to anchor the reasoning engine's parallel planning behaviour.

**Risk**: Claude may default to the serial pattern despite new guidance. Mitigate with the
worked example and by explicitly stating the serial strategy is for simple tasks only.

---

## Phase 1 — New Primitives: `wait_for_any_agent` and `list_agents`

### Step 1.1 — Add tool schemas

**File: `packages/core/src/orchestrator/tools.ts`**

Add after `WaitForAgentToolSchema` (line 33):

```typescript
export const WaitForAnyAgentToolSchema = z.object({
  tool: z.literal("wait_for_any_agent"),
  agentIds: z.array(z.string()).min(1)
    .describe("Watch these agents; resolves as soon as any one goes idle or completes"),
  timeoutMs: z.number().int().positive().default(300_000),
}).describe("Block until any one of the listed agents completes or goes idle");

export const ListAgentsToolSchema = z.object({
  tool: z.literal("list_agents"),
}).describe("Emit a status summary of all active agents with their last output");
```

Add both to the `OrchestratorToolSchema` discriminated union (line 82) and export their
inferred types at the bottom of the file.

### Step 1.2 — Implement `wait_for_any_agent` in the loop

**File: `packages/core/src/orchestrator/loop.ts`**

Add a new case in `executeBuiltinTool` after the `wait_for_agent` case (around line 357):

```typescript
case "wait_for_any_agent": {
  const pairs = decision.agentIds
    .map(id => [id, activeAgents.get(id)] as [string, AgentHandle | undefined])
    .filter((p): p is [string, AgentHandle] => p[1] != null);

  if (pairs.length === 0) {
    await emit({ type: "error", agentId: "system",
      message: "wait_for_any_agent: none of the listed agents are active",
      timestamp: Date.now() }, ctx);
    break;
  }

  onEvent?.({ type: "orchestrator_status", status: "waiting",
    message: `waiting for any of: ${pairs.map(([id]) => id).join(", ")}`,
    timestamp: Date.now() });

  // Promise.race is safe here: waitForIdle pushes to handle.idleResolvers (handle.ts:195).
  // Multiple concurrent callers each get their own resolver slot. Non-winning promises
  // remain pending until those agents eventually go idle — no leak, no double-resolve.
  const winnerAgentId = await Promise.race(
    pairs.map(([agentId, handle]) =>
      handle.waitForIdle(decision.timeoutMs)
        .then(() => agentId)
        .catch(() => `${agentId}:timeout`)
    )
  );

  const timedOut = winnerAgentId.endsWith(":timeout");
  const resolvedId = timedOut ? winnerAgentId.slice(0, -8) : winnerAgentId;

  if (timedOut) {
    await emit({ type: "error", agentId: resolvedId,
      message: `wait_for_any_agent: timed out after ${decision.timeoutMs}ms`,
      timestamp: Date.now() }, ctx);
  } else {
    const summary = agentSummaries.get(resolvedId) ?? { lastText: "", exitCode: -1 };
    await emit({ type: "agent_result", agentId: resolvedId,
      exitCode: summary.exitCode,
      summary: summary.lastText.slice(0, 1000),
      timestamp: Date.now() }, ctx);
  }
  break;
}
```

**Why `Promise.race` is safe**: `waitForIdle` in `handle.ts:162–202` uses an
`idleResolvers` array. Each `waitForIdle` call pushes exactly one resolver; `resolveIdle()`
drains the entire array. When agent A goes idle, its resolver fires, the race resolves, and
agents B and C remain running. Their `waitForIdle` promises remain pending inside the race
machinery but are GC-eligible once the race settles — no active handles are retained.

**Timeout note**: `waitForIdle` uses an activity-reset timer (resets on every stdout line
from the agent). A 5-minute timeout means "5 minutes of complete silence", not wall-clock
5 minutes. Do not use short timeouts (< 60s) as polling — use realistic values.

### Step 1.3 — Implement `list_agents` in the loop

**File: `packages/core/src/orchestrator/loop.ts`**

```typescript
case "list_agents": {
  if (activeAgents.size === 0) {
    await emit({ type: "text_output", agentId: "system",
      content: "No active agents", timestamp: Date.now() }, ctx);
    break;
  }
  const lines = [...activeAgents.entries()].map(([agentId, handle]) => {
    const summary = agentSummaries.get(agentId);
    const hasWorktree = agentWorktrees.has(agentId);
    const last = summary?.lastText.slice(0, 200) ?? "(no output yet)";
    return `  ${agentId} [${handle.status}]${hasWorktree ? " [worktree]" : ""}\n    last: ${last}`;
  });
  await emit({ type: "text_output", agentId: "system",
    content: `Active agents (${activeAgents.size}):\n${lines.join("\n")}`,
    timestamp: Date.now() }, ctx);
  break;
}
```

### Step 1.4 — Register new tools in the reasoning engine

**File: `packages/reasoning-claude/src/tools-to-anthropic.ts`**

Add `wait_for_any_agent` and `list_agents` to the array of Anthropic tool definitions
generated by `buildAnthropicTools()`. The Zod → Anthropic schema conversion already handles
the type mapping; just add the new schemas to the input set.

**File: `packages/reasoning-claude/src/engine.ts`**

Add the new tool names to the primitive list in `SYSTEM_PROMPT_BASE`.

### Step 1.5 — Add unit tests

**File: `packages/core/src/orchestrator/loop.test.ts`**

New test cases:
- `wait_for_any_agent` with two agents: resolves with `agent_result` for the first to
  complete; the other agent remains in `activeAgents`.
- `wait_for_any_agent` where all listed agentIds are unknown: emits an `error` event, does
  not throw.
- `list_agents` with two active agents: emits a `text_output` event containing both agentId
  strings.
- `list_agents` with no active agents: emits `"No active agents"`.

---

## Phase 2 — Merge Serialization and Conflict Evidence Preservation

**Problem A** (future risk): once the strategy shifts to sequential `merge_agent_work` calls
interspersed between `wait_for_any_agent` calls, each merge executes a `git add -A && git
commit && git merge --no-ff` sequence in the base dir (`git-source-control.ts:82–106`). Git
serializes these via its own index lock, but produces opaque `MERGE_HEAD exists` errors
rather than structured failures. The current serial loop prevents this race today, but the
merge mutex makes the invariant explicit and future-proof.

**Problem B** (present): auto-merge in the `finally` block (`loop.ts:114–139`) removes the
worktree on conflict (`isolation.remove()`), destroying the git branch and all diff evidence
before the engineer can inspect it.

### Step 2.1 — Add a merge queue to the execution context

**File: `packages/core/src/orchestrator/loop.ts`**

In `runOrchestrator`, before the main loop:

```typescript
const mergeQueue = { tail: Promise.resolve() as Promise<void> };
```

Add `mergeQueue` to `ExecutionContext` as `{ tail: Promise<void> }` (a mutable reference,
not a value, so assignments inside cases are visible across calls).

Wrap the `mergeIsolation` call in `merge_agent_work` (line 376) with:

```typescript
const prev = ctx.mergeQueue.tail;
let release!: () => void;
ctx.mergeQueue.tail = new Promise(res => { release = res; });
await prev;
try {
  const { merged, output } = await sourceControl.mergeIsolation(...);
  // ... existing emit logic ...
} finally {
  release();
}
```

Apply the same wrapper to the two `mergeIsolation` calls in the `finally` block
(lines 121 and 137). This serializes all merge operations (explicit and auto) through a
shared promise chain.

### Step 2.2 — Preserve worktree on conflict

**File: `packages/core/src/orchestrator/loop.ts`** (the `finally` block, lines 118–139)

Change the conflict branch from unconditionally removing the isolation to preserving it:

```typescript
if (!merged) {
  const branchName = `loom/agent-${agentId.slice(0, 8)}`;
  const event: SessionEvent = {
    type: "error", agentId,
    message: `Auto-merge conflict for agent ${agentId}: ${output}\n` +
      `Branch preserved: ${branchName}\n` +
      `Cleanup: git worktree remove --force <path> && git branch -D ${branchName}`,
    timestamp: Date.now(),
  };
  await sessionStore.appendEvent(sessionId, event);
  onEvent?.(event);
  // Do NOT call isolation.remove() — branch stays alive for inspection
} else {
  // ... existing success path with isolation.remove() ...
}
```

The `agentWorktrees` entry is left in place so the CLI can later run `loom cleanup` (a
future command) to prune orphaned worktrees.

### Step 2.3 — Guard against duplicate agentId in `launch_agent`

**File: `packages/core/src/orchestrator/loop.ts`** (in the `launch_agent` case, before
line 203)

Add at the top of the `launch_agent` case:

```typescript
if (activeAgents.has(decision.agentId)) {
  await emit({ type: "error", agentId: decision.agentId,
    message: `launch_agent: agent "${decision.agentId}" is already active; use a unique agentId`,
    timestamp: Date.now() }, ctx);
  break;
}
```

This prevents session ID collision when the same agentId is reused (which would call
`sessionStore.createSession(agentSessionSpec.id, ...)` twice).

---

## Phase 3 — Per-Agent Observation Windows

**Problem**: `recentEvents.slice(-20)` at `loop.ts:74` is a flat global window. With N
concurrent agents, one chatty agent (streaming many `tool_call` and `text_output` events)
can evict all events from other agents. The reasoning engine makes decisions with incomplete
situational awareness.

### Step 3.1 — Track per-agent ring buffers

**File: `packages/core/src/orchestrator/loop.ts`**

Add alongside `agentSummaries`:

```typescript
const agentRecentEvents = new Map<string, SessionEvent[]>();
```

In the `onEvent` handler attached inside `launch_agent` (lines 282–291), add:

```typescript
const ring = agentRecentEvents.get(decision.agentId) ?? [];
ring.push(event);
if (ring.length > 10) ring.shift();
agentRecentEvents.set(decision.agentId, ring);
```

### Step 3.2 — Update `OrchestratorObservation`

**File: `packages/core/src/orchestrator/ports.ts`**

```typescript
export interface OrchestratorObservation {
  sessionId: string;
  task: string;
  activeAgents: Array<{
    agentId: string;
    status: AgentStatus;
    recentEvents: SessionEvent[];   // last 10 events from this agent's ring buffer
  }>;
  orchestratorEvents: SessionEvent[];  // last 10 orchestrator-level events only
  iterationCount: number;
  contextSnippets?: string[];
}
```

**File: `packages/core/src/orchestrator/loop.ts`** — update observation build (lines
75–84):

```typescript
const allEvents = await sessionStore.getEvents(sessionId);
const orchestratorEvents = allEvents
  .filter(e =>
    e.type === "agent_started" || e.type === "agent_result" ||
    e.type === "error"         || e.type === "orchestrator_status"
  )
  .slice(-10);

const observation: OrchestratorObservation = {
  sessionId,
  task,
  activeAgents: [...activeAgents.entries()].map(([id, h]) => ({
    agentId: id,
    status: h.status,
    recentEvents: agentRecentEvents.get(id) ?? [],
  })),
  orchestratorEvents,
  iterationCount,
};
```

### Step 3.3 — Update `buildObservationMessage` in the reasoning engine

**File: `packages/reasoning-claude/src/engine.ts`** (lines 44–82)

Replace the flat `recentEvents` section with per-agent groups:

```
Active agents: agent-auth (running), agent-ui (idle)

Agent activity:
  [agent-auth] running
    [tool_call] agent-auth: Write("/src/auth/jwt.ts", ...)
    [text] agent-auth: implementing JWT validation...

  [agent-ui] idle
    [completed] agent-ui exit=0
    [result] agent-ui exit=0: Added login form with validation

Orchestrator events:
  [agent_started] agent-auth using claude-code/claude-sonnet-4-6
  [agent_started] agent-ui using claude-code/claude-sonnet-4-6
  [agent_result] agent-ui exit=0: Added login form...
```

This gives the reasoning engine a structured, per-agent view with the global orchestration
timeline separate from individual agent chatter.

---

## Phase 4 — `broadcast_message` (Lower Priority)

**When needed**: when the orchestrator discovers a constraint (e.g., a breaking API change)
that all running agents must know about simultaneously.

### Step 4.1 — Add schema

**File: `packages/core/src/orchestrator/tools.ts`**

```typescript
export const BroadcastMessageToolSchema = z.object({
  tool: z.literal("broadcast_message"),
  content: z.string(),
  agentIds: z.array(z.string()).optional()
    .describe("Agents to notify; omit to send to all active agents"),
}).describe("Send the same message to multiple (or all) active agents");
```

### Step 4.2 — Implement

**File: `packages/core/src/orchestrator/loop.ts`**

```typescript
case "broadcast_message": {
  const targets = decision.agentIds ?? [...activeAgents.keys()];
  for (const agentId of targets) {
    const handle = activeAgents.get(agentId);
    if (!handle) continue;
    await handle.sendMessage(decision.content);
    await emit({ type: "user_message",
      content: `[broadcast → ${agentId}] ${decision.content}`,
      timestamp: Date.now() }, ctx);
  }
  break;
}
```

---

## Merge Conflict Strategy (to Encode in System Prompt)

When `merge_agent_work` fails, the error event's `message` field contains git's conflict
output. The reasoning engine sees this in the next iteration. Recommended policy:

1. **Reassign**: `send_message` to a still-running agent with the conflict diff asking it to
   avoid the conflicted paths or rebase before completing.
2. **Discard**: `kill_agent` the conflicted agent (its branch is preserved by Phase 2) and
   launch a new agent to redo that subtask with the current HEAD.
3. **Fork**: `fork_session` to create an alternate history where only one of the
   conflicting agents ran, then retry from there.

The orchestrator **must not attempt to resolve conflicts itself** — it has no codebase
context. Always delegate resolution back to an agent.

---

## Risks and Mitigations

| Risk | Severity | Mitigation |
|------|----------|------------|
| Reasoning engine ignores parallel guidance and stays serial | High | Include a worked pseudocode example in prompt; add a `parallel-orchestrator` role preset |
| Token cost grows unbounded with N agents' history in reasoning engine | Medium | Phase 3 caps per-agent events at 10; orchestratorEvents capped at 10; consider pruning `engine.ts` conversation history to last K turns for long runs |
| `Promise.race` in `wait_for_any_agent` leaves N-1 pending promises | Low | Harmless — they resolve when agents naturally go idle; no active handles retained |
| Same agentId reused → `createSession` collision | Low | Phase 2 duplicate-ID guard added to `launch_agent` case |
| Auto-merge conflict destroys diff evidence | Medium | Phase 2 preserves worktree/branch on conflict; error message includes cleanup commands |
| `mergeTail` reference lost if `ExecutionContext` is copied by value | Low | Use `{ tail: Promise<void> }` wrapper object (mutable reference semantics) |
| Observation window still grows via `orchestratorEvents` for very long runs | Low | Cap at 10; acceptable because orchestrator events are sparse |
| Chatty agent fills its own 10-event ring before slow agent produces any events | Low | 10 events per agent is independent — slow agents keep their last 10 regardless |

---

## File-Level Change Summary

| File | Phase | Change |
|------|-------|--------|
| `packages/reasoning-claude/src/engine.ts` | 0, 3 | Rewrite `SYSTEM_PROMPT_BASE` (parallel strategy, worked example); update `buildObservationMessage` for per-agent sections |
| `packages/reasoning-claude/src/tools-to-anthropic.ts` | 1, 4 | Add `wait_for_any_agent`, `list_agents`, `broadcast_message` to Anthropic tool definitions |
| `packages/core/src/orchestrator/tools.ts` | 1, 4 | Add `WaitForAnyAgentToolSchema`, `ListAgentsToolSchema`, `BroadcastMessageToolSchema`; extend discriminated union; export types |
| `packages/core/src/orchestrator/ports.ts` | 3 | Extend `OrchestratorObservation`: per-agent `recentEvents` arrays + `orchestratorEvents` |
| `packages/core/src/orchestrator/loop.ts` | 1, 2, 3 | Implement new tool cases; merge queue; per-agent ring buffers; updated observation build; duplicate agentId guard; conflict-preserving auto-merge |
| `packages/core/src/orchestrator/loop.test.ts` | 1, 2 | New tests for `wait_for_any_agent`, `list_agents`, merge serialization, duplicate agentId guard |

---

## Implementation Order

1. **Phase 0** — strategy prompt rewrite. No code changes; unblocks manual parallel
   experimentation immediately. Verify with a real multi-agent run before proceeding.
2. **Phase 1** — `wait_for_any_agent` + `list_agents`. Required for efficient orchestration
   at scale. Write tests first (TDD).
3. **Phase 3** — per-agent observation windows. Do before large-scale parallel testing so
   the reasoning engine has clear visibility into each agent.
4. **Phase 2** — merge queue + conflict preservation. Safety improvement; do before any
   production use. TDD: write a failing test for duplicate agentId guard first.
5. **Phase 4** — `broadcast_message`. Defer until a concrete scenario demands it.
