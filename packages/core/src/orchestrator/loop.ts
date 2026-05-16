import { randomBytes } from "crypto";
import { readFile, writeFile } from "fs/promises";
import { join } from "path";
import type { ReasoningEngine, OrchestratorObservation, CommandRunner, AnyTool, CustomToolHandler, IsolationHandle, SourceControl, OrchestratorSnapshot, AgentSnapshot, OrchestratorCommandBus } from "./ports.js";
import type { OrchestratorTool } from "./tools.js";
import { OrchestratorToolSchema } from "./tools.js";
import type { SessionStore } from "../session/ports.js";
import type { ContextStore } from "../context/ports.js";
import type { RoleStore } from "../role/ports.js";
import type { HarnessAdapter } from "../harness/ports.js";
import type { HarnessSpec, AgentHandle } from "../harness/types.js";
import type { ModelConfig } from "../model/types.js";
import type { SessionEvent } from "../session/types.js";
import { forkSession } from "../session/logic.js";

export interface OrchestratorDeps {
  reasoning: ReasoningEngine;
  sessionStore: SessionStore;
  contextStore: ContextStore;
  harnessAdapters: Map<string, HarnessAdapter>;
  roleStore?: RoleStore;
  commandRunner?: CommandRunner;
  defaultModelId?: string;
  /** If set, only these model IDs may be used by agents. The orchestrator rejects launch_agent with an unlisted modelId. */
  allowedModelIds?: string[];
  /** If set, only these harness types may be used by agents. The orchestrator rejects launch_agent with an unlisted type. */
  allowedHarnessTypes?: string[];
  /** Provide a SourceControl implementation (e.g. GitSourceControl from @loom/source-git). Omit to disable isolation. */
  sourceControl?: SourceControl;
  /** Override the default crypto.randomUUID for generating session/context IDs. */
  generateId?: () => string;
  customToolHandlers?: Map<string, CustomToolHandler>;
}

export interface RunOptions {
  maxIterations?: number;
  workingDir?: string;
  sessionId?: string;
  onEvent?: (event: SessionEvent) => void;
  onSnapshot?: (snapshot: OrchestratorSnapshot) => void;
  commandBus?: OrchestratorCommandBus;
}

export const DEFAULT_MAX_ITERATIONS = 100;

/**
 * Resolve merge conflicts by reading conflicted files and using the
 * reasoning engine to produce merged content. Falls back to abort if
 * the engine is unavailable or resolution fails.
 */
async function resolveConflictsWithReasoning(
  baseDir: string,
  conflictedPaths: string[],
  reasoning: ReasoningEngine,
  commitMessage?: string,
): Promise<{ resolved: boolean; output: string }> {
  if (!reasoning.generateText) {
    return { resolved: false, output: "No generateText on reasoning engine — cannot resolve conflicts" };
  }

  const conflictDescriptions: string[] = [];
  for (const filePath of conflictedPaths) {
    try {
      const content = await readFile(filePath, "utf-8");
      conflictDescriptions.push(`--- ${filePath.replace(baseDir + "/", "")} ---\n${content}`);
    } catch {
      conflictDescriptions.push(`--- ${filePath.replace(baseDir + "/", "")} --- (could not read file)`);
    }
  }

  const prompt = `You are resolving git merge conflicts for an AI coding orchestrator.
Below are files with conflict markers (<<<<<, ======, >>>>>).
The HEAD side is the base codebase. The branch side is the agent's work.
Both sides may have valuable changes — merge them intelligently.

For each file, output the COMPLETE resolved content.
Format: a JSON object mapping relative file paths to their full resolved content.
Example: { "src/file.ts": "resolved content here" }

Conflicted files:
${conflictDescriptions.join("\n\n")}`;

  try {
    const response = await reasoning.generateText(prompt);
    // Extract JSON from the response — it might be wrapped in markdown code blocks
    const jsonMatch = response.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      return { resolved: false, output: `Resolution did not produce valid JSON: ${response.slice(0, 200)}` };
    }
    const resolved = JSON.parse(jsonMatch[0]);
    for (const [relativePath, content] of Object.entries(resolved)) {
      if (typeof content !== "string") continue;
      const fullPath = relativePath.startsWith(baseDir) ? relativePath : join(baseDir, relativePath);
      await writeFile(fullPath, content, "utf-8");
    }
    return { resolved: true, output: `Resolved ${Object.keys(resolved).length} file(s)` };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { resolved: false, output: `Conflict resolution failed: ${message}` };
  }
}

export async function runOrchestrator(
  task: string,
  deps: OrchestratorDeps,
  opts: RunOptions = {},
): Promise<string> {
  const { reasoning, sessionStore, contextStore, harnessAdapters } = deps;
  const maxIterations = opts.maxIterations ?? DEFAULT_MAX_ITERATIONS;
  const workingDir = opts.workingDir ?? ".";
  const onEvent = opts.onEvent;
  const sourceControl = deps.sourceControl ?? null;
  const generateId = deps.generateId ?? (() => crypto.randomUUID());

  const sessionId = opts.sessionId ?? generateId();
  if (!opts.sessionId) {
    await sessionStore.createSession(sessionId, task);
  }

  const activeAgents = new Map<string, AgentHandle>();
  const agentWorktrees = new Map<string, IsolationHandle>();
  const agentSummaries = new Map<string, AgentSummary>();
  const agentSnapshots = new Map<string, AgentSnapshot>();
  let iterationCount = 0;
  // Cached RAG snippets — refreshed only when the orchestrator is in the planning
  // phase (first iteration or no active agents) to avoid per-turn embedding cost.
  let cachedContextSnippets: string[] | undefined;

  let finishedNormally = false;

  try {
    while (iterationCount < maxIterations) {
      iterationCount++;

      while (opts.commandBus?.isPaused?.()) {
        await new Promise<void>((res) => setTimeout(res, 200));
      }

      onEvent?.({
        type: "orchestrator_status",
        status: "thinking",
        message: `iteration ${iterationCount}/${maxIterations}`,
        timestamp: Date.now(),
      });

      const pendingUserMessages = opts.commandBus?.drainUserMessages?.() ?? [];
      for (const { sessionId: msgSid, content } of pendingUserMessages) {
        if (msgSid !== sessionId) continue;
        const event: SessionEvent = { type: "user_message", content, timestamp: Date.now() };
        await sessionStore.appendEvent(sessionId, event);
        onEvent?.(event);
      }

      const recentEvents = (await sessionStore.getEvents(sessionId)).slice(-20);

      // Refresh context snippets during the planning phase only (first iteration
      // or all agents have finished) to avoid per-turn embedding inference cost.
      if (iterationCount === 1 || activeAgents.size === 0) {
        const ctxResults = await contextStore.query({ text: task, limit: 5 });
        cachedContextSnippets = ctxResults.length > 0
          ? ctxResults.map((r) => `[${r.kind}] ${r.content.slice(0, 500)}`)
          : undefined;
      }

      const observation: OrchestratorObservation = {
        sessionId,
        task,
        activeAgents: [...activeAgents.entries()].map(([id, h]) => ({
          agentId: id,
          status: h.status,
        })),
        recentEvents,
        iterationCount,
        ...(cachedContextSnippets && { contextSnippets: cachedContextSnippets }),
      };

      opts.onSnapshot?.({
        sessionId,
        task,
        iterationCount,
        activeAgents: [...agentSnapshots.values()].map((s) => ({
          ...s,
          status: activeAgents.get(s.agentId)?.status ?? s.status,
        })),
        recentEvents,
      });

      const externalCommands = opts.commandBus?.drainCommands() ?? [];

      const decisions = await reasoning.decide(observation);
      const ctx = {
        orchestratorSessionId: sessionId,
        workingDir,
        sessionStore,
        contextStore,
        harnessAdapters,
        roleStore: deps.roleStore,
        activeAgents,
        agentWorktrees,
        agentSummaries,
        agentSnapshots,
        commandRunner: deps.commandRunner,
        onEvent,
        defaultModelId: deps.defaultModelId,
        allowedModelIds: deps.allowedModelIds,
        allowedHarnessTypes: deps.allowedHarnessTypes,
        sourceControl,
        reasoning,
        generateId,
        customToolHandlers: deps.customToolHandlers,
      };
      if (externalCommands.length > 0) {
        await executeBatch(externalCommands, ctx);
      }
      await executeBatch(decisions, ctx);

      const finishDecision = decisions.find((d) => d.tool === "finish");
      if (finishDecision) {
        finishedNormally = true;
        return typeof finishDecision["summary"] === "string" ? finishDecision["summary"] : "";
      }
    }

    return `Reached max iterations (${maxIterations}) without finishing.`;
  } finally {
    // Auto-merge any remaining agent worktrees back into the codebase.
    // On success, remove the worktree. On failure, leave it intact so the
    // user can inspect conflicts or recover work manually.
    for (const [agentId, isolation] of agentWorktrees.entries()) {
      let mergeSucceeded = false;
      if (sourceControl) {
        try {
          const mergeResult = await sourceControl.mergeIsolation(
            workingDir,
            isolation,
            `auto-merge: agent ${agentId} (orchestrator exit)`,
          );
          const { merged, output, conflicts } = mergeResult;

          if (merged) {
            mergeSucceeded = true;
          } else if (conflicts && conflicts.length > 0) {
            // Attempt AI-powered conflict resolution
            onEvent?.({ type: "orchestrator_status", status: "resolving_conflict", message: `Resolving merge conflicts for agent ${agentId}`, agentId, timestamp: Date.now() });
            const resolution = await resolveConflictsWithReasoning(
              workingDir, conflicts, reasoning,
              `auto-merge: agent ${agentId} (conflict resolved)`,
            );
            if (resolution.resolved) {
              const completeResult = await sourceControl.completeMerge(workingDir, `auto-merge: agent ${agentId} (conflict resolved)`);
              if (completeResult.merged) {
                mergeSucceeded = true;
                const event: SessionEvent = { type: "text_output", agentId, content: `Auto-merged agent ${agentId} work (resolved ${conflicts.length} conflict(s))`, timestamp: Date.now() };
                await sessionStore.appendEvent(sessionId, event);
                onEvent?.(event);
              } else {
                await sourceControl.abortMerge(workingDir);
                const event: SessionEvent = { type: "error", agentId, message: `Auto-merge conflict resolution failed for agent ${agentId}: ${completeResult.output}`, timestamp: Date.now() };
                await sessionStore.appendEvent(sessionId, event);
                onEvent?.(event);
              }
            } else {
              await sourceControl.abortMerge(workingDir);
              const event: SessionEvent = { type: "error", agentId, message: `Auto-merge conflict for agent ${agentId} (no resolution): ${output}`, timestamp: Date.now() };
              await sessionStore.appendEvent(sessionId, event);
              onEvent?.(event);
            }
          } else {
            // Non-conflict failure
            const event: SessionEvent = { type: "error", agentId, message: `Auto-merge failed for agent ${agentId}: ${output}`, timestamp: Date.now() };
            await sessionStore.appendEvent(sessionId, event);
            onEvent?.(event);
          }

          if (mergeSucceeded && !conflicts) {
            const event: SessionEvent = { type: "text_output", agentId, content: `Auto-merged agent ${agentId} work: ${output}`, timestamp: Date.now() };
            await sessionStore.appendEvent(sessionId, event);
            onEvent?.(event);
          }
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          const event: SessionEvent = { type: "error", agentId, message: `Auto-merge error for agent ${agentId}: ${message}`, timestamp: Date.now() };
          await sessionStore.appendEvent(sessionId, event);
          onEvent?.(event);
        }
      }
      if (mergeSucceeded) {
        await isolation.remove();
      }
    }
  }
}

interface AgentSummary {
  lastText: string;
  exitCode: number;
}

interface ExecutionContext {
  orchestratorSessionId: string;
  workingDir: string;
  sessionStore: SessionStore;
  contextStore: ContextStore;
  harnessAdapters: Map<string, HarnessAdapter>;
  roleStore: RoleStore | undefined;
  activeAgents: Map<string, AgentHandle>;
  agentWorktrees: Map<string, IsolationHandle>;
  agentSummaries: Map<string, AgentSummary>;
  agentSnapshots: Map<string, AgentSnapshot>;
  commandRunner: CommandRunner | undefined;
  onEvent: ((event: SessionEvent) => void) | undefined;
  defaultModelId: string | undefined;
  allowedModelIds: string[] | undefined;
  allowedHarnessTypes: string[] | undefined;
  sourceControl: SourceControl | null;
  reasoning: ReasoningEngine;
  generateId: () => string;
  customToolHandlers: Map<string, CustomToolHandler> | undefined;
}

async function emit(
  event: SessionEvent,
  ctx: Pick<ExecutionContext, "orchestratorSessionId" | "sessionStore" | "onEvent">,
): Promise<void> {
  await ctx.sessionStore.appendEvent(ctx.orchestratorSessionId, event);
  ctx.onEvent?.(event);
}

const PARALLEL_TOOLS = new Set(["launch_agent", "send_message", "store_context", "query_context"]);

async function executeBatch(tools: AnyTool[], ctx: ExecutionContext): Promise<void> {
  const parallel = tools.filter((t) => PARALLEL_TOOLS.has(t.tool));
  const sequential = tools.filter((t) => !PARALLEL_TOOLS.has(t.tool));
  await Promise.all(parallel.map((t) => executeDecision(t, ctx)));
  for (const t of sequential) {
    await executeDecision(t, ctx);
  }
}

async function executeDecision(
  decision: AnyTool,
  ctx: ExecutionContext,
): Promise<void> {
  const parsed = OrchestratorToolSchema.safeParse(decision);
  if (parsed.success) {
    await executeBuiltinTool(parsed.data, ctx);
    return;
  }
  const handler = ctx.customToolHandlers?.get(decision.tool);
  if (handler) {
    const { tool: _tool, ...params } = decision;
    await handler(params as Record<string, unknown>, (event) => emit(event, ctx));
  }
}

async function executeBuiltinTool(
  decision: OrchestratorTool,
  ctx: ExecutionContext,
): Promise<void> {
  const {
    orchestratorSessionId, workingDir, sessionStore, contextStore,
    harnessAdapters, roleStore, activeAgents, agentWorktrees, agentSummaries, agentSnapshots,
    commandRunner, onEvent, sourceControl, generateId,
  } = ctx;

  switch (decision.tool) {
    case "launch_agent": {
      // Harness allowlist check
      const allowedHarness = ctx.allowedHarnessTypes;
      if (allowedHarness && allowedHarness.length > 0 && !allowedHarness.includes(decision.harness.type)) {
        throw new Error(
          `Harness type "${decision.harness.type}" is not allowed. Allowed types: ${allowedHarness.join(", ")}`,
        );
      }

      const adapter = harnessAdapters.get(decision.harness.type);
      if (!adapter) throw new Error(`No adapter for harness type: ${decision.harness.type}`);

      // Resolve model ID early so we can check the allowlist before launching
      const role = decision.roleId && roleStore ? await roleStore.get(decision.roleId) : null;
      const resolvedModelId = decision.model.modelId ?? role?.modelId ?? ctx.defaultModelId;
      if (!resolvedModelId) {
        throw new Error(
          `No modelId resolved for agent "${decision.agentId}". Set models.implementer/defaultModelId in loom.config.json or specify model.modelId in the tool call.`,
        );
      }

      // Model allowlist check
      const allowedModels = ctx.allowedModelIds;
      if (allowedModels && allowedModels.length > 0 && !allowedModels.includes(resolvedModelId)) {
        throw new Error(
          `Model "${resolvedModelId}" is not allowed. Allowed models: ${allowedModels.join(", ")}`,
        );
      }

      const harness: HarnessSpec = {
        ...decision.harness,
        dockerImage: decision.harness.dockerImage ?? role?.dockerImage,
      };

      const model: ModelConfig = {
        modelId: resolvedModelId,
        systemPrompt: decision.model.systemPrompt ?? role?.systemPrompt,
        temperature: decision.model.temperature ?? role?.temperature,
        allowedTools: decision.model.allowedTools ?? role?.allowedTools,
        disallowedTools: decision.model.disallowedTools ?? role?.disallowedTools,
      };

      const agentSessionSpec = decision.session;
      let agentSessionId = agentSessionSpec.id;
      if (agentSessionId && await sessionStore.getSession(agentSessionId)) {
        // LLM-generated IDs are not trustworthy: they may be placeholders or
        // repeated across iterations. Prefer a fresh orchestrator-owned ID over
        // appending unrelated agent events to an existing session.
        agentSessionId = undefined;
      }
      agentSessionId ??= generateId();

      if (agentSessionSpec.forkFromId) {
        const sourceSession = await sessionStore.getSession(agentSessionSpec.forkFromId);
        if (sourceSession) {
          const forked = forkSession(sourceSession, agentSessionId, agentSessionSpec.forkAtEventIndex);
          await sessionStore.createSession(forked.id, forked.task);
          for (const event of forked.events) {
            await sessionStore.appendEvent(forked.id, event);
          }
        }
      } else {
        await sessionStore.createSession(agentSessionId, decision.task);
      }

      let taskWithContext = decision.task;
      const contextScope = decision.context.scope;
      if (contextScope !== "none") {
        const results = await contextStore.query({
          text: decision.task,
          limit: 5,
          sessionId: contextScope === "session" ? (decision.context.sessionId ?? agentSessionId) : undefined,
        });
        if (results.length > 0) {
          const snippets = results.map((r) => `[${r.kind}] ${r.content}`).join("\n\n");
          taskWithContext = `${decision.task}\n\n--- RELEVANT CONTEXT ---\n${snippets}`;
        }
      }

      // Ensure the agentId is unique within this session — the LLM may reuse
      // the same name (e.g. two "implementer" agents). Append a 6-char hex
      // nonce when the requested ID is already occupied so all tracking Maps
      // stay consistent and neither agent handle is overwritten.
      let effectiveAgentId = decision.agentId;
      if (activeAgents.has(effectiveAgentId) || agentSnapshots.has(effectiveAgentId)) {
        effectiveAgentId = `${decision.agentId}-${randomBytes(3).toString("hex")}`;
      }

      const isolation = sourceControl ? await sourceControl.createIsolation(workingDir, effectiveAgentId) : null;
      const agentWorkDir = isolation?.path ?? workingDir;
      if (isolation) {
        agentWorktrees.set(effectiveAgentId, isolation);
      }

      const handle = await adapter.launch(effectiveAgentId, taskWithContext, { ...harness, workingDir: agentWorkDir }, model);
      activeAgents.set(effectiveAgentId, handle);
      agentSnapshots.set(effectiveAgentId, {
        agentId: effectiveAgentId,
        status: handle.status,
        modelId: model.modelId,
        harnessType: decision.harness.type,
        task: decision.task,
      });

      let lastText = "";
      handle.onEvent((event: SessionEvent) => {
        void sessionStore.appendEvent(agentSessionId, event);
        void sessionStore.appendEvent(orchestratorSessionId, event);
        onEvent?.(event);
        if (event.type === "text_output") lastText = event.content;
        if (event.type === "agent_completed") {
          agentSummaries.set(effectiveAgentId, { lastText, exitCode: event.exitCode });
        }
      });

      await emit(
        {
          type: "agent_started",
          agentId: effectiveAgentId,
          harnessType: decision.harness.type,
          modelId: model.modelId,
          timestamp: Date.now(),
        },
        ctx,
      );
      break;
    }

    case "kill_agent": {
      const handle = activeAgents.get(decision.agentId);
      if (handle) {
        await handle.kill();
        activeAgents.delete(decision.agentId);
      }
      agentSnapshots.delete(decision.agentId);
      const isolation = agentWorktrees.get(decision.agentId);
      if (isolation) {
        await isolation.remove();
        agentWorktrees.delete(decision.agentId);
      }
      onEvent?.({
        type: "orchestrator_status",
        status: "killed",
        message: decision.reason ? `killed agent — ${decision.reason}` : "killed agent",
        agentId: decision.agentId,
        timestamp: Date.now(),
      });
      break;
    }

    case "wait_for_agent": {
      const handle = activeAgents.get(decision.agentId);
      if (!handle) {
        await emit({ type: "error", agentId: decision.agentId, message: `wait_for_agent: agent not found`, timestamp: Date.now() }, ctx);
        break;
      }
      onEvent?.({
        type: "orchestrator_status",
        status: "waiting",
        message: `waiting for ${decision.agentId}`,
        agentId: decision.agentId,
        timestamp: Date.now(),
      });
      try {
        await handle.waitForIdle(decision.timeoutMs);
        if (handle.status === "waiting") {
          break;
        }
        const summary = agentSummaries.get(decision.agentId) ?? { lastText: "", exitCode: -1 };
        await emit({
          type: "agent_result",
          agentId: decision.agentId,
          exitCode: summary.exitCode,
          summary: summary.lastText.slice(0, 1000),
          timestamp: Date.now(),
        }, ctx);
        // Auto-index the agent's result so future sessions can retrieve it via
        // semantic search instead of re-reading project files from scratch.
        if (summary.lastText) {
          void contextStore.store({
            id: generateId(),
            sessionId: orchestratorSessionId,
            kind: "summary",
            content: `Agent ${decision.agentId} (exit=${summary.exitCode}): ${summary.lastText.slice(0, 2000)}`,
            createdAt: Date.now(),
          });
        }
      } catch {
        await emit({ type: "error", agentId: decision.agentId, message: `wait_for_agent: timed out after ${decision.timeoutMs}ms`, timestamp: Date.now() }, ctx);
      }
      break;
    }

    case "merge_agent_work": {
      const isolation = agentWorktrees.get(decision.agentId);
      if (!isolation) {
        await emit({ type: "error", agentId: decision.agentId, message: `merge_agent_work: no isolated workspace for agent`, timestamp: Date.now() }, ctx);
        break;
      }
      if (!sourceControl) {
        await emit({ type: "error", agentId: decision.agentId, message: `merge_agent_work: no SourceControl configured`, timestamp: Date.now() }, ctx);
        break;
      }
      onEvent?.({
        type: "orchestrator_status",
        status: "merging",
        message: `merging ${decision.agentId} work`,
        agentId: decision.agentId,
        timestamp: Date.now(),
      });
      const mergeResult = await sourceControl.mergeIsolation(workingDir, isolation, decision.commitMessage);
      if (mergeResult.merged) {
        await emit({ type: "text_output", agentId: decision.agentId, content: `Merged agent ${decision.agentId} work: ${mergeResult.output}`, timestamp: Date.now() }, ctx);
        await isolation.remove();
        agentWorktrees.delete(decision.agentId);
      } else if (mergeResult.conflicts && mergeResult.conflicts.length > 0) {
        // Attempt AI-powered conflict resolution
        onEvent?.({ type: "orchestrator_status", status: "resolving_conflict", message: `Resolving merge conflicts for ${decision.agentId}`, agentId: decision.agentId, timestamp: Date.now() });
        const resolution = await resolveConflictsWithReasoning(workingDir, mergeResult.conflicts, ctx.reasoning, decision.commitMessage);
        if (resolution.resolved) {
          const completeResult = await sourceControl.completeMerge(workingDir, decision.commitMessage);
          if (completeResult.merged) {
            await emit({ type: "text_output", agentId: decision.agentId, content: `Merged agent ${decision.agentId} work (resolved ${mergeResult.conflicts.length} conflict(s))`, timestamp: Date.now() }, ctx);
            await isolation.remove();
            agentWorktrees.delete(decision.agentId);
          } else {
            await sourceControl.abortMerge(workingDir);
            await emit({ type: "error", agentId: decision.agentId, message: `Merge conflict resolution failed for ${decision.agentId}: ${completeResult.output}`, timestamp: Date.now() }, ctx);
          }
        } else {
          await sourceControl.abortMerge(workingDir);
          await emit({ type: "error", agentId: decision.agentId, message: `Merge conflict for agent ${decision.agentId} (no resolution): ${resolution.output}`, timestamp: Date.now() }, ctx);
        }
      } else {
        await emit({ type: "error", agentId: decision.agentId, message: `Merge failed for agent ${decision.agentId}: ${mergeResult.output}`, timestamp: Date.now() }, ctx);
      }
      break;
    }

    case "send_message": {
      const handle = activeAgents.get(decision.agentId);
      if (!handle) throw new Error(`Agent not found: ${decision.agentId}`);
      await handle.sendMessage(decision.content);
      await emit({ type: "user_message", content: decision.content, timestamp: Date.now() }, ctx);
      break;
    }

    case "fork_session": {
      const sourceSession = await sessionStore.getSession(decision.sourceSessionId);
      if (!sourceSession) throw new Error(`Session not found: ${decision.sourceSessionId}`);
      const forked = forkSession(sourceSession, decision.newSessionId, decision.upToEventIndex);
      await sessionStore.createSession(forked.id, forked.task);
      for (const event of forked.events) {
        await sessionStore.appendEvent(forked.id, event);
      }
      break;
    }

    case "query_context": {
      const results = await contextStore.query({
        text: decision.text,
        limit: decision.limit,
        sessionId: decision.sessionId,
        kind: decision.kind,
      });
      if (results.length > 0) {
        const content = results.map((r) => `[${r.kind}] ${r.content}`).join("\n\n");
        await emit({ type: "text_output", agentId: "system", content: `Context results:\n${content}`, timestamp: Date.now() }, ctx);
      }
      break;
    }

    case "store_context": {
      await contextStore.store({
        id: generateId(),
        sessionId: decision.sessionId,
        kind: decision.kind,
        content: decision.content,
        createdAt: Date.now(),
      });
      break;
    }

    case "run_tests": {
      if (!commandRunner) {
        await emit({ type: "error", agentId: "system", message: "run_tests: no CommandRunner configured", timestamp: Date.now() }, ctx);
        break;
      }
      const cwd = decision.workingDir ?? workingDir;
      const { exitCode, output } = await commandRunner.run(decision.command, cwd, decision.timeoutMs);
      const label = exitCode === 0 ? "PASS" : "FAIL";
      await emit({
        type: "text_output",
        agentId: "system",
        content: `[run_tests ${label} exit=${exitCode}]\n${output.slice(0, 2000)}`,
        timestamp: Date.now(),
      }, ctx);
      break;
    }

    case "finish":
      onEvent?.({
        type: "orchestrator_status",
        status: "finish",
        message: decision.summary,
        timestamp: Date.now(),
      });
      break;
  }
}
