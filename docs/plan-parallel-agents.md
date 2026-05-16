# Plan: Parallel Agent Launching

## Goal

Enable Loom's orchestrator to launch multiple agents simultaneously, wait for any or all
of them concurrently, and route messages to specific agents — so independent subtasks run
in parallel instead of sequentially.

## Current State

The orchestrator loop (`packages/core/src/orchestrator/loop.ts`) iterates one tool call
per decision:

```
while < maxIterations:
  observation → reasoning.decide() → one AnyTool
  executeDecision(tool)
  if tool === "finish": return
```

`ReasoningEngine.decide()` returns `Promise<AnyTool>` (singular). The system prompt in
`cli-engine.ts` explicitly enforces sequential execution:

> "After launch_agent: immediately issue wait_for_agent for that agentId — do NOT skip this"

Multiple agents *can* exist in the `activeAgents` map simultaneously, and their event
listeners fire independently — but the reasoning loop can only act on one at a time.

## Design Decision: Batch Array from `decide()`

Three options for expressing parallelism:

| Option | Approach | Problem |
|--------|----------|---------|
| (a) `decide()` → `AnyTool[]` | Batch per iteration | Clean; parallel launches are atomic |
| (b) `batch` wrapper tool | Child tools inside one tool | Awkward nested Zod schema |
| (c) Single tools + `wait_for_any` only | Parallel via multi-iteration | Launches can't happen in same iteration |

**Choose (a).** Single-tool decisions become a length-1 array. The loop runs all tools in
a batch with controlled parallelism: parallelizable tools in `Promise.all`, merges
sequentially (see invariant below). The interface change is breaking but clean — clean
architecture takes precedence over backward compatibility.

## Invariant: Merges Are Always Serialized

Multiple worktrees all target the same `workingDir` main branch. Running two
`merge_agent_work` calls concurrently will produce git conflicts. The executor — not the
LLM — is responsible for enforcing this:

> **Regardless of what the LLM emits, `merge_agent_work` operations are always run
> sequentially, in the order they appear in the batch.**

This is an invariant, not a suggestion. It must be enforced in `executeDecision`.

## New Tool: `wait_for_any`

The primary new primitive that unlocks "launch N, react to whoever finishes first":

```jsonc
{
  "tool": "wait_for_any",
  "agentIds": ["agent-a", "agent-b", "agent-c"],
  "timeoutMs": 300000
}
```

Implemented via `Promise.race()` across the `waitForIdle()` promises of all listed agents.
Emits a `wait_for_any_result` event naming the winner's `agentId`. The LLM can then act
on the completed agent while others continue running.

`wait_for_agent` (singular) remains unchanged. A batch of multiple `wait_for_agent` calls
runs as `Promise.all` — a "wait for all" falls out naturally from the batch model.

## Files to Change

### Phase 1 — Core Types and Interface

#### `packages/core/src/orchestrator/ports.ts`

1. Change `ReasoningEngine.decide()` return type from `Promise<AnyTool>` to `Promise<AnyTool[]>`.
2. Expand `OrchestratorObservation.activeAgents` from `Array<{ agentId: string; status: string }>` to `Array<ActiveAgentInfo>`:
   ```typescript
   export interface ActiveAgentInfo {
     agentId: string;
     status: string;
     task: string;        // what this agent was launched to do
   }
   ```
   The `task` field lets the LLM reason about which agents are doing independent work and
   which have data dependencies.

#### `packages/core/src/orchestrator/tools.ts`

3. Add `WaitForAnyToolSchema`:
   ```typescript
   const WaitForAnyToolSchema = z.object({
     tool: z.literal("wait_for_any"),
     agentIds: z.array(z.string()).min(1),
     timeoutMs: z.number().optional(),
   });
   ```
4. Add `WaitForAnyToolSchema` to `OrchestratorToolSchema` discriminated union.
5. Export `WaitForAnyTool` type.

#### `packages/core/src/session/types.ts`

6. Add `wait_for_any_result` to `SessionEventType` union.
7. Add the event payload shape:
   ```typescript
   { type: "wait_for_any_result"; winnerId: string; agentIds: string[]; timestamp: number }
   ```

### Phase 2 — Orchestrator Loop

#### `packages/core/src/orchestrator/loop.ts`

8. **Add `agentTasks: Map<string, string>`** to track each agent's task description (set at
   launch, read when building observations).

9. **Update observation construction** to use `ActiveAgentInfo`:
   ```typescript
   activeAgents: [...activeAgents.entries()].map(([id, h]) => ({
     agentId: id,
     status: h.status,
     task: agentTasks.get(id) ?? "",
   }))
   ```

10. **Add `maxConcurrentAgents` to `RunOptions` and `OrchestratorDeps`** (optional, default
    uncapped). Enforce at `launch_agent` time:
    ```typescript
    if (maxConcurrentAgents && activeAgents.size >= maxConcurrentAgents) {
      throw new Error(`maxConcurrentAgents (${maxConcurrentAgents}) reached`);
    }
    ```

11. **Change the main loop** to consume `AnyTool[]`:
    ```typescript
    const decisions = await reasoning.decide(observation);
    await executeBatch(decisions, ctx);
    if (decisions.some((d) => d.tool === "finish")) {
      finishedNormally = true;
      return /* summary */;
    }
    ```

12. **Add `executeBatch(tools, ctx)`** with explicit parallelism discipline:
    ```typescript
    async function executeBatch(tools: AnyTool[], ctx: ExecutionContext): Promise<void> {
      // Invariant: merges must be serialized — never run concurrently
      const mergeTools = tools.filter((t) => t.tool === "merge_agent_work");
      const otherTools = tools.filter((t) => t.tool !== "merge_agent_work");

      // Run all non-merge tools concurrently
      await Promise.all(otherTools.map((t) => executeDecision(t, ctx)));

      // Run merges sequentially in emit order
      for (const t of mergeTools) {
        await executeDecision(t, ctx);
      }
    }
    ```

13. **Implement `wait_for_any` in `executeBuiltinTool`**:
    ```typescript
    case "wait_for_any": {
      const handles = decision.agentIds
        .map((id) => ({ id, handle: activeAgents.get(id) }))
        .filter((x) => x.handle != null);

      if (handles.length === 0) {
        await emit({ type: "error", agentId: "system",
          message: "wait_for_any: no valid agent IDs", timestamp: Date.now() }, ctx);
        break;
      }

      const winnerId = await Promise.race(
        handles.map(({ id, handle }) =>
          handle!.waitForIdle(decision.timeoutMs).then(() => id)
        )
      );

      const summary = agentSummaries.get(winnerId) ?? { lastText: "", exitCode: -1 };
      await emit({
        type: "wait_for_any_result",
        winnerId,
        agentIds: decision.agentIds,
        timestamp: Date.now(),
      }, ctx);
      await emit({
        type: "agent_result",
        agentId: winnerId,
        exitCode: summary.exitCode,
        summary: summary.lastText.slice(0, 1000),
        timestamp: Date.now(),
      }, ctx);
      break;
    }
    ```

14. **In `launch_agent` handler**, record the task:
    ```typescript
    agentTasks.set(decision.agentId, decision.task);
    ```

15. **Cleanup in `finally`**: already sequential — the existing `for...of` loop is
    already correct and needs no change.

### Phase 3 — Reasoning Engine

#### `packages/reasoning-claude/src/engine.ts` and `cli-engine.ts`

16. **Change `decide()` signature** from `Promise<AnyTool>` to `Promise<AnyTool[]>` in
    both the abstract class (engine.ts) and implementation (cli-engine.ts).

17. **Update the JSON parser in `cli-engine.ts`** (line 195) to accept either an object
    or an array:
    ```typescript
    // Before:
    const jsonMatch = resultEvent.result.match(/\{[\s\S]*\}/);
    const toolData = JSON.parse(jsonMatch[0]) as Record<string, unknown>;
    const parsed = OrchestratorToolSchema.safeParse(toolData);

    // After:
    const jsonMatch = resultEvent.result.match(/(\[[\s\S]*\]|\{[\s\S]*\})/);
    const raw = JSON.parse(jsonMatch[0]);
    const toolsArray: unknown[] = Array.isArray(raw) ? raw : [raw];
    const parsed = z.array(OrchestratorToolSchema).safeParse(toolsArray);
    ```

18. **Update the system prompt** (line 72–91 of cli-engine.ts):

    Change the header:
    ```
    // Before:
    Available tools (respond with exactly one):

    // After:
    Available tools (respond with a JSON array of one or more tool calls):
    ```

    Add `wait_for_any` example:
    ```
    - {"tool":"wait_for_any","agentIds":["<id-a>","<id-b>"],"timeoutMs":300000}
    ```

    Rewrite the Strategy section:
    ```
    Strategy:
    1. For a new task: query_context first, then launch agents
    2. Independent subtasks CAN be launched in a single batch: [launch_agent(A), launch_agent(B)]
    3. After launching multiple agents: use wait_for_any to react to whoever finishes first,
       or use multiple wait_for_agent calls in a single batch to wait for all
    4. Never issue merge_agent_work for an agent that is still running
    5. After agent completes (exit=0): run_tests then merge_agent_work
    6. Merges are serialized by the executor — include multiple merge_agent_work calls in
       one batch only if they are truly independent (different parts of the codebase)
    7. If run_tests fails: send_message to the agent with the test output
    8. If an agent errored: consider fork_session and retry, or finish with error summary
    9. A single-tool batch is fine — use a JSON array with one element
    10. Max ${maxIter} iterations before you must finish
    ```

19. **Update `buildPrompt`** to show each active agent's task:
    ```typescript
    // Before:
    `Active agents: ... map (a) => `${a.agentId}(${a.status})` ...`

    // After:
    `Active agents: ... map (a) => `${a.agentId}(${a.status}): ${a.task.slice(0, 80)}` ...`
    ```

    Also change the last line from "Respond with one JSON tool call:" to
    "Respond with a JSON array of one or more tool calls:".

### Phase 4 — Tests

#### New unit tests in `packages/core/src/orchestrator/__tests__/`

20. **`wait_for_any` resolves with the first completed agent**:
    - Create two fake `AgentHandle` instances
    - Resolve agent B's idle promise before A's
    - Assert `wait_for_any_result` event names B as winner

21. **Parallel launch does not corrupt shared maps**:
    - Emit `[launch_agent(A), launch_agent(B)]` in one batch
    - Assert both appear in `activeAgents` after batch completes
    - Assert both have separate `agentTasks` entries

22. **Merge serialization invariant**:
    - Track call timestamps of `mergeIsolation` on the mock SourceControl
    - Emit a batch with two `merge_agent_work` calls
    - Assert the second merge started after the first completed

23. **`maxConcurrentAgents` enforcement**:
    - Set `maxConcurrentAgents: 2`, launch 2 agents
    - Assert the third `launch_agent` in the same batch throws

#### Integration test update in `packages/cli/src/`

24. **End-to-end parallel scenario** (if an integration test suite exists):
    - Task that can be split into two independent parts
    - Assert both agents are observed as `started` before either reaches `result`
    - Assert final output includes work from both agents

## Risk Register

| Risk | Mitigation |
|------|-----------|
| LLM emits parallel merges for the same branch | Executor serializes all merges; order is document-order |
| LLM includes `finish` in a batch with other tools | Executor checks for `finish` after all tools execute; `finish` has no execute-time side effect |
| Parallel `waitForIdle` calls after `wait_for_any` resolves leave dangling promises | The remaining handles' promises are left to resolve normally — no cancel needed; they will fire their idle resolvers when agents complete |
| `maxConcurrentAgents` not set → runaway launch storm | Document the config knob prominently; consider a default of 10 |
| Backward-incompatible `decide()` change breaks custom reasoning engines | Any third-party `ReasoningEngine` implementation must wrap single-tool returns in an array. Document the migration in CHANGELOG. |
| Race on `agentSummaries` between event handler and `wait_for_any` reading it | `agent_completed` fires before idle resolvers; summary is written before the race resolves. Node.js is single-threaded so no interleaving through `await` boundaries. |

## Rollout Order

1. Phase 1 (types + new tool schema) — no behavior change, safe to land first
2. Phase 2 (loop execution) — guarded by `AnyTool[]` type change; breaks old `decide()` impls
3. Phase 3 (reasoning engine) — backwards-compatible prompt change, paired with type change
4. Phase 4 (tests) — land alongside each phase

Phases 2 and 3 must land together in one PR because they are interface-coupled.
