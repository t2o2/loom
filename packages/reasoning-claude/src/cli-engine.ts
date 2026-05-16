import { spawn } from "child_process";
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
}

function buildSystemPrompt(config: ReasoningConfig, roles: Role[]): string {
  const testCmd = config.testCommand ?? "<test-command>";
  const modelId = config.defaultAgentModelId ?? config.defaultModelId ?? "<agent-model-id>";
  const harnessType = config.defaultHarnessType ?? "claude-code";
  const maxIter = config.maxIterations ?? DEFAULT_MAX_ITERATIONS;

  const base = `You are Loom, a meta-orchestrator for coding agents.

You control coding agents by issuing JSON tool calls.
Each iteration you receive observations about the current state.

Respond with ONLY a JSON object — no markdown, no explanation, just raw JSON.

Each launch_agent specifies four independent dimensions:
  harness  — where/how the agent runs (type, workingDir, optional dockerImage). Default harness type: "${harnessType}".
  model    — which LLM and its config (modelId, systemPrompt, allowedTools, temperature). Omit modelId to use Loom's configured implementation model.
  session  — the agent's own event log (id is optional and orchestrator-owned; only set forkFromId/forkAtEventIndex when forking)
  context  — what memory the agent starts with (scope: none|session|project)
roleId is an optional preset that fills in model and harness defaults.

Available tools (respond with exactly one):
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
1. If no active agents and task not done: launch_agent with harness.type="${harnessType}" and the most appropriate roleId
2. After launch_agent: immediately issue wait_for_agent for that agentId — do NOT skip this
3. After wait_for_agent: if agent completed successfully (exit=0), issue run_tests to verify correctness
4. After run_tests passes: issue merge_agent_work then finish
5. If run_tests fails: send_message to the agent with the test output and let it fix the issue
6. If agent errored: consider fork_session and retry, or finish with error summary
7. Max ${maxIter} iterations before you must finish`;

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

  lines.push("", "Respond with one JSON tool call:");
  return lines.join("\n");
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class ClaudeCliReasoningEngine implements ReasoningEngine {
  private claudePath: string;
  private workingDir: string;
  private advisorModelId: string | undefined;
  private systemPrompt: string;

  constructor(claudePath = "claude", workingDir = process.cwd(), roles: Role[] = [], config: ReasoningConfig = {}) {
    this.claudePath = claudePath;
    this.workingDir = workingDir;
    this.advisorModelId = config.advisorModelId ?? config.defaultModelId;
    this.systemPrompt = buildSystemPrompt(config, roles);
  }

  async decide(obs: OrchestratorObservation): Promise<AnyTool> {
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
          60_000,
        );

        // claude --output-format json emits a JSON array of events; find the result event
        const events = JSON.parse(stdout.trim()) as Array<{ type: string; result?: string; is_error?: boolean }>;
        const resultEvent = events.find((e) => e.type === "result");
        if (!resultEvent?.result) throw new Error("No result event in orchestrator response");

        const jsonMatch = resultEvent.result.match(/\{[\s\S]*\}/);
        if (!jsonMatch) throw new Error(`No JSON found in orchestrator response: ${resultEvent.result.slice(0, 200)}`);

        const toolData = JSON.parse(jsonMatch[0]) as Record<string, unknown>;
        const parsed = OrchestratorToolSchema.safeParse(toolData);

        if (!parsed.success) {
          correctionNote = `\n\nPrevious attempt returned an invalid tool call: ${parsed.error.message}\nPlease correct it and return valid JSON.`;
          lastError = new Error(`Invalid tool from orchestrator: ${parsed.error.message}`);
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
