import OpenAI from "openai";
import { z } from "zod";
import type { ReasoningEngine, OrchestratorObservation, AnyTool, Role } from "@loom/core";
import { OrchestratorToolSchema, DEFAULT_MAX_ITERATIONS } from "@loom/core";

const ZAI_BASE_URL = "https://open.bigmodel.cn/api/paas/v4";

export interface ZaiReasoningConfig {
  testCommand?: string;
  maxIterations?: number;
  /** Model used by the orchestrator. Defaults to "glm-4-flash". */
  advisorModelId?: string;
  /** Default model for launched implementation agents. */
  defaultAgentModelId?: string;
  defaultHarnessType?: string;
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

function buildSystemPrompt(config: ZaiReasoningConfig, roles: Role[]): string {
  const testCmd = config.testCommand ?? "<test-command>";
  const modelId = config.defaultAgentModelId ?? "<agent-model-id>";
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

function buildObservationMessage(obs: OrchestratorObservation): string {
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

  lines.push("", "Respond with a JSON array of one or more tool calls:");
  return lines.join("\n");
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class ZaiReasoningEngine implements ReasoningEngine {
  private client: OpenAI;
  private modelId: string;
  private timeoutMs: number;
  private systemPrompt: string;

  constructor(
    apiKey?: string,
    modelId = "glm-4-flash",
    timeoutMs = 30_000,
    roles: Role[] = [],
    config: ZaiReasoningConfig = {},
  ) {
    const key = apiKey
      ?? process.env["ZAI_API_KEY"]
      ?? process.env["ZHIPU_API_KEY"];
    if (!key) {
      throw new Error(
        "ZAI API key not found. Set ZAI_API_KEY or ZHIPU_API_KEY environment variable.\n" +
        "Get your API key at: https://bigmodel.cn/usercenter/apikeys",
      );
    }
    this.client = new OpenAI({ apiKey: key, baseURL: ZAI_BASE_URL });
    this.modelId = modelId;
    this.timeoutMs = timeoutMs;
    this.systemPrompt = buildSystemPrompt(config, roles);
  }

  async decide(obs: OrchestratorObservation): Promise<AnyTool[]> {
    const userContent = buildObservationMessage(obs);
    let correctionNote = "";
    let lastError: Error | null = null;

    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt > 0) await sleep(Math.min(1000 * 2 ** (attempt - 1), 4000));

      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), this.timeoutMs);
        let text: string;
        try {
          const response = await this.client.chat.completions.create(
            {
              model: this.modelId,
              max_tokens: 1024,
              messages: [
                { role: "system", content: this.systemPrompt + correctionNote },
                { role: "user", content: userContent },
              ],
            },
            { signal: controller.signal },
          );
          text = response.choices[0]?.message?.content ?? "";
        } finally {
          clearTimeout(timer);
        }

        const jsonMatch = text.match(/(\[[\s\S]*\]|\{[\s\S]*\})/);
        if (!jsonMatch?.[0]) throw new Error(`No JSON found in response: ${text.slice(0, 200)}`);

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

    throw lastError ?? new Error("All ZAI API attempts failed");
  }
}
