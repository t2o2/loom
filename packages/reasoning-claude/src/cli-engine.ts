import { spawn } from "child_process";
import { z } from "zod";
import type { ReasoningEngine, OrchestratorObservation, AnyTool, Role } from "@loom/core";
import { OrchestratorToolSchema, DEFAULT_MAX_ITERATIONS } from "@loom/core";

function runClaude(
  claudePath: string,
  args: string[],
  input: string,
  cwd: string,
  timeoutMs: number,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const proc = spawn(claudePath, args, { cwd, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";

    proc.stdout.setEncoding("utf8");
    proc.stdout.on("data", (chunk: string) => { stdout += chunk; });
    proc.stderr.setEncoding("utf8");
    proc.stderr.on("data", (chunk: string) => { stderr += chunk; });

    const timer = setTimeout(() => {
      proc.kill();
      reject(new Error(`claude CLI timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    proc.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(`claude CLI exited ${code ?? "?"}: ${stderr.slice(0, 500)}`));
      } else {
        resolve(stdout);
      }
    });

    proc.stdin.write(input, () => proc.stdin.end());
  });
}

export interface ReasoningConfig {
  testCommand?: string;
  maxIterations?: number;
  /** Model used by the orchestrator/reasoning CLI itself. */
  advisorModelId?: string;
  /** Default model Loom asks launched implementation agents to use. */
  defaultAgentModelId?: string;
  /** Deprecated alias kept for compatibility; prefer advisorModelId/defaultAgentModelId. */
  defaultModelId?: string;
  defaultHarnessType?: string;
  /** Timeout for a single CLI invocation in ms. Default 180_000 (3 min). */
  timeoutMs?: number;
}

function buildSystemPrompt(config: ReasoningConfig, roles: Role[]): string {
  const testCmd = config.testCommand ?? "<test-command>";
  const modelId = config.defaultAgentModelId ?? config.defaultModelId ?? "<agent-model-id>";
  const harnessType = config.defaultHarnessType ?? "claude-code";
  const maxIter = config.maxIterations ?? DEFAULT_MAX_ITERATIONS;

  const base = `You are Loom, a meta-orchestrator for coding agents.

You control coding agents by issuing JSON tool calls.
Each iteration you receive observations about the current state.

Respond with ONLY a JSON array of tool calls — no markdown, no explanation, just raw JSON.
A single-tool batch is fine: use a JSON array with one element.

Each launch_agent specifies four independent dimensions:
  harness  — where/how the agent runs (type, workingDir, optional dockerImage). Default harness type: "${harnessType}".
  model    — which LLM and its config (modelId, systemPrompt, allowedTools, temperature). Omit modelId to use Loom's configured implementation model.
  session  — the agent's own event log (id is optional and orchestrator-owned; only set forkFromId/forkAtEventIndex when forking)
  context  — what memory the agent starts with (scope: none|session|project)
roleId is an optional preset that fills in model and harness defaults.

Available tools (respond with a JSON array of one or more tool calls):
- {"tool":"launch_agent","agentId":"<id>","task":"<task>","harness":{"type":"${harnessType}","workingDir":"<dir>"},"model":{"modelId":"${modelId}"},"session":{},"context":{"scope":"project"},"roleId":"<role>"}
- {"tool":"wait_for_agent","agentId":"<id>","timeoutMs":300000}
- {"tool":"merge_agent_work","agentId":"<id>","commitMessage":"<msg>"}
- {"tool":"kill_agent","agentId":"<id>"}
- {"tool":"send_message","agentId":"<id>","content":"<message>"}
- {"tool":"fork_session","sourceSessionId":"<id>","newSessionId":"<id>"}
- {"tool":"query_context","text":"<search>","limit":5}
- {"tool":"store_context","sessionId":"<id>","kind":"plan|diff|error|summary|note","content":"<text>"}
- {"tool":"run_tests","command":"${testCmd}","workingDir":"<dir>","timeoutMs":120000}
- {"tool":"finish","summary":"<result summary>"}

Strategy:
1. For a new task: query_context first, then launch agents
2. Independent subtasks CAN be launched in a single batch: [launch_agent(A), launch_agent(B)]
3. After launching multiple agents: use multiple wait_for_agent calls in a single batch to wait for all
4. Never issue merge_agent_work for an agent that is still running
5. After agent completes (exit=0): run_tests then merge_agent_work
6. Merges are serialized by the executor — include multiple merge_agent_work calls in one batch only if they are truly independent
7. If run_tests fails: send_message to the agent with the test output
8. If an agent errored: consider fork_session and retry, or finish with error summary
9. A single-tool batch is fine — use a JSON array with one element
10. Max ${maxIter} iterations before you must finish`;

  return base + buildRolesSection(roles);
}

function buildRolesSection(roles: Role[]): string {
  if (roles.length === 0) return "";
  const lines = ["\n\nAvailable roles (pass as roleId to fill in model defaults; override any field explicitly):"];
  for (const r of roles) {
    const details: string[] = [];
    if (r.modelId) details.push(`model=${r.modelId}`);
    if (r.temperature !== undefined) details.push(`temp=${r.temperature}`);
    if (r.dockerImage) details.push("docker");
    if (r.allowedTools?.length) details.push(`allowedTools=[${r.allowedTools.join(",")}]`);
    lines.push(`- "${r.id}" (${r.name})${details.length ? `: ${details.join(", ")}` : ""}`);
  }
  return lines.join("\n");
}

function buildPrompt(obs: OrchestratorObservation): string {
  const lines = [
    `Task: ${obs.task}`,
    `Session: ${obs.sessionId}`,
    `Iteration: ${obs.iterationCount}`,
    `Active agents: ${obs.activeAgents.length === 0 ? "none" : obs.activeAgents.map((a) => `${a.agentId}(${a.status})`).join(", ")}`,
    "",
    "Recent events (last 10):",
  ];

  for (const e of obs.recentEvents.slice(-10)) {
    switch (e.type) {
      case "agent_started":
        lines.push(`  [started] ${e.agentId} ${e.harnessType}/${e.modelId}`);
        break;
      case "text_output":
        lines.push(`  [text] ${e.agentId}: ${e.content.slice(0, 300)}`);
        break;
      case "tool_call":
        lines.push(`  [tool] ${e.agentId}: ${e.toolName}`);
        break;
      case "error":
        lines.push(`  [error] ${e.agentId}: ${e.message}`);
        break;
      case "agent_completed":
        lines.push(`  [done] ${e.agentId} exit=${e.exitCode}`);
        break;
      case "agent_result":
        lines.push(`  [result] ${e.agentId} exit=${e.exitCode}: ${e.summary.slice(0, 300)}`);
        break;
      case "user_message":
        lines.push(`  [user] ${e.content}`);
        break;
      default:
        break;
    }
  }

  if (obs.contextSnippets?.length) {
    lines.push("", "Relevant context from previous sessions:");
    for (const snippet of obs.contextSnippets) {
      lines.push(`  ${snippet}`);
    }
  }

  lines.push("", "Respond with a JSON array of one or more tool calls:");
  return lines.join("\n");
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class ClaudeCliReasoningEngine implements ReasoningEngine {
  private claudePath: string;
  private workingDir: string;
  private advisorModelId: string | undefined;
  private systemPrompt: string;
  private timeoutMs: number;

  constructor(claudePath = "claude", workingDir = process.cwd(), roles: Role[] = [], config: ReasoningConfig = {}) {
    this.claudePath = claudePath;
    this.workingDir = workingDir;
    this.advisorModelId = config.advisorModelId ?? config.defaultModelId;
    this.systemPrompt = buildSystemPrompt(config, roles);
    this.timeoutMs = config.timeoutMs ?? 180_000;
  }

  async decide(obs: OrchestratorObservation): Promise<AnyTool[]> {
    let correctionNote = "";
    let lastError: Error | null = null;

    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt > 0) await sleep(Math.min(1000 * 2 ** (attempt - 1), 4000));

      const prompt = `${this.systemPrompt}\n\n${buildPrompt(obs)}${correctionNote}`;

      try {
        // Disallow all file/shell tools so the reasoning engine only returns JSON decisions.
        // It must delegate actual work to coding agents, not do it itself.
        const args = ["--print", "--output-format", "json", "--disallowed-tools", "Bash Edit Write Read Glob Grep WebFetch WebSearch Task"];
        if (this.advisorModelId) args.push("--model", this.advisorModelId);

        const stdout = await runClaude(
          this.claudePath,
          args,
          prompt,
          this.workingDir,
          this.timeoutMs,
        );

        // claude --output-format json emits a JSON array of events; find the result event
        const events = JSON.parse(stdout.trim()) as Array<{ type: string; result?: string; is_error?: boolean }>;
        const resultEvent = events.find((e) => e.type === "result");
        if (!resultEvent?.result) throw new Error("No result event in orchestrator response");

        const jsonMatch = resultEvent.result.match(/(\[[\s\S]*\]|\{[\s\S]*\})/);
        if (!jsonMatch) throw new Error(`No JSON found in orchestrator response: ${resultEvent.result.slice(0, 200)}`);

        const raw = JSON.parse(jsonMatch[0]) as unknown;
        const toolsArray: unknown[] = Array.isArray(raw) ? raw : [raw];
        const parsed = z.array(OrchestratorToolSchema).safeParse(toolsArray);

        if (!parsed.success) {
          correctionNote = `\n\nPrevious attempt returned invalid tool calls: ${parsed.error.message}\nPlease correct and return a valid JSON array of tool calls.`;
          lastError = new Error(`Invalid tools from orchestrator: ${parsed.error.message}`);
          continue;
        }

        return parsed.data;
      } catch (err) {
        lastError = err as Error;
      }
    }

    throw lastError ?? new Error("All orchestrator reasoning attempts failed");
  }
}
