import OpenAI from "openai";
import type { ChatCompletionTool } from "openai/resources/chat/completions";
import type { ReasoningEngine, OrchestratorObservation, AnyTool, Role } from "@loom/core";
import { OrchestratorToolSchema, buildToolSchemas, DEFAULT_MAX_ITERATIONS } from "@loom/core";

const ZAI_BASE_URL = "https://api.z.ai/api/coding/paas/v4";

export interface ZaiReasoningConfig {
  testCommand?: string;
  maxIterations?: number;
  /** Model used by the orchestrator. Defaults to "glm-5.1". */
  advisorModelId?: string;
  /** Default model for launched implementation agents. */
  defaultAgentModelId?: string;
  defaultHarnessType?: string;
  /** Enable GLM-5.1 extended thinking mode. Default: true. */
  thinking?: boolean;
  /** Max output tokens. Default: 65536 for GLM-5.1. */
  maxOutputTokens?: number;
  /** Temperature. Default: 1.0 (recommended for GLM-5.1 with thinking). */
  temperature?: number;
  /** Per-request timeout in ms. Default: 60_000. */
  timeoutMs?: number;
  /** Fallback advisor models to try if the primary model fails. */
  fallbackModels?: string[];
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

You control coding agents by issuing tool calls.
Each iteration you receive observations about the current state.

Each launch_agent specifies four independent dimensions:
  harness  — where/how the agent runs (type, workingDir, optional dockerImage). Default harness type: "${harnessType}".
  model    — which LLM and its config (modelId, systemPrompt, allowedTools, temperature). Omit modelId to use Loom's configured implementation model.
  session  — the agent's own event log (id is optional and orchestrator-owned; only set forkFromId/forkAtEventIndex when forking)
  context  — what memory the agent starts with (scope: none|session|project)
roleId is an optional preset that fills in model and harness defaults.

Strategy:
1. For a new task: query_context first, then launch agents
2. Independent subtasks CAN be launched in a single batch: [launch_agent(A), launch_agent(B)]
3. After launching multiple agents: use multiple wait_for_agent calls in a single batch to wait for all
4. Never issue merge_agent_work for an agent that is still running
5. After agent completes (exit=0): run_tests then merge_agent_work
6. Merges are serialized by the executor — include multiple merge_agent_work calls in one batch only if they are truly independent
7. If run_tests fails: send_message to the agent with the test output
8. If an agent errored: consider fork_session and retry, or finish with error summary
9. A single-tool batch is fine — just call one tool
10. Max ${maxIter} iterations before you must finish`;

  return base + buildRolesSection(roles);
}

function buildObservationMessage(obs: OrchestratorObservation): string {
  const lines = [
    `Task: ${obs.task}`,
    `Session: ${obs.sessionId}`,
    `Iteration: ${obs.iterationCount}`,
    `Active agents: ${obs.activeAgents.length === 0 ? "none" : obs.activeAgents.map((a) => `${a.agentId}(${a.status})`).join(", ")}`,
  ];

  if (obs.contextSnippets?.length) {
    lines.push("", "Context snippets:");
    for (const s of obs.contextSnippets) lines.push(`  ${s}`);
  }

  lines.push("", "Recent events (last 10):");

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

  return lines.join("\n");
}

/** Convert Loom ToolDefinitions to OpenAI ChatCompletionTool format. */
function toOpenAITools(loomTools: ReturnType<typeof buildToolSchemas>): ChatCompletionTool[] {
  return loomTools.map((t) => ({
    type: "function" as const,
    function: {
      name: t.name,
      description: t.description,
      parameters: t.inputSchema as Record<string, unknown>,
    },
  }));
}

/** Parse a tool_call from OpenAI response into Loom AnyTool shape. */
function parseToolCall(name: string, argsJson: string): AnyTool {
  const args = JSON.parse(argsJson) as Record<string, unknown>;
  return { tool: name, ...args };
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class ZaiReasoningEngine implements ReasoningEngine {
  private client: OpenAI;
  private modelId: string;
  private timeoutMs: number;
  private systemPrompt: string;
  private openaiTools: ChatCompletionTool[];
  private thinking: boolean;
  private maxOutputTokens: number;
  private temperature: number;

  private fallbackModels: string[];

  constructor(
    apiKey?: string,
    modelId = "glm-5.1",
    timeoutMs = 60_000,
    roles: Role[] = [],
    config: ZaiReasoningConfig = {},
  ) {
    const key = apiKey
      ?? process.env["ZAI_API_KEY"]
      ?? process.env["ZHIPU_API_KEY"];
    if (!key) {
      throw new Error(
        "ZAI API key not found. Set ZAI_API_KEY or ZHIPU_API_KEY environment variable.\n" +
        "Get your API key at: https://z.ai",
      );
    }
    this.client = new OpenAI({ apiKey: key, baseURL: ZAI_BASE_URL });
    this.modelId = modelId;
    this.timeoutMs = timeoutMs;
    this.systemPrompt = buildSystemPrompt(config, roles);
    this.openaiTools = toOpenAITools(buildToolSchemas());
    this.thinking = config.thinking ?? true;
    this.maxOutputTokens = config.maxOutputTokens ?? 65536;
    this.temperature = config.temperature ?? 1.0;
    // Ensure at least one GLM model is available — the z.ai endpoint only serves GLM.
    // If all configured models are non-GLM, append glm-5.1 as a safety fallback.
    const allModels = [modelId, ...(config.fallbackModels ?? [])];
    const hasGlmModel = allModels.some((m) => m.startsWith("glm-"));
    this.fallbackModels = hasGlmModel
      ? (config.fallbackModels ?? [])
      : [...(config.fallbackModels ?? []), "glm-5.1"];
  }

  async decide(obs: OrchestratorObservation): Promise<AnyTool[]> {
    // Try primary model, then fallbacks on model-not-found errors
    const modelsToTry = [this.modelId, ...this.fallbackModels];
    let lastError: Error | null = null;

    for (const modelId of modelsToTry) {
      try {
        return await this.callModel(modelId, obs);
      } catch (err) {
        lastError = err as Error;
        const status = (err as any)?.status;
        const code = (err as any)?.code;
        // Only fallback on model-not-found errors (400 with code 1211, or 404)
        if (
          (status === 400 && (code === "1211" || String((err as any)?.error?.message ?? "").includes("Unknown Model"))) ||
          status === 404
        ) {
          continue; // try next model
        }
        // Other errors: throw immediately
        throw err;
      }
    }

    throw lastError ?? new Error("All advisor models failed");
  }

  private async callModel(modelId: string, obs: OrchestratorObservation): Promise<AnyTool[]> {
    const userContent = buildObservationMessage(obs);
    let lastError: Error | null = null;

    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt > 0) await sleep(Math.min(1000 * 2 ** (attempt - 1), 4000));

      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), this.timeoutMs);

        try {
          // Build request params — use native tool calling
          const requestParams: OpenAI.ChatCompletionCreateParams = {
            model: modelId,
            max_tokens: this.maxOutputTokens,
            temperature: this.temperature,
            messages: [
              { role: "system", content: this.systemPrompt },
              { role: "user", content: userContent },
            ],
            tools: this.openaiTools,
            tool_choice: "auto",
          };

          // Enable thinking mode for GLM-5.1 (non-standard param, spread into request)
          if (this.thinking) {
            (requestParams as unknown as Record<string, unknown>)['thinking'] = { type: "enabled" };
          }

          const response = await this.client.chat.completions.create(
            requestParams,
            { signal: controller.signal },
          );

          const message = response.choices[0]?.message;
          if (!message) throw new Error("No message in GLM response");

          // ── Native tool calls path ──
          if (message.tool_calls && message.tool_calls.length > 0) {
            const tools: AnyTool[] = [];
            for (const tc of message.tool_calls) {
              try {
                const parsed = parseToolCall(tc.function.name, tc.function.arguments);
                tools.push(parsed);
              } catch (err) {
                throw new Error(
                  `Failed to parse tool call "${tc.function.name}": ${(err as Error).message}\n` +
                  `Arguments: ${tc.function.arguments.slice(0, 200)}`,
                );
              }
            }
            // Validate the whole batch with Zod
            const validated = tools.map((t) => {
              const result = OrchestratorToolSchema.safeParse(t);
              if (!result.success) {
                throw new Error(
                  `Invalid tool call from GLM: ${JSON.stringify(t).slice(0, 300)}\n` +
                  `Validation: ${result.error.message}`,
                );
              }
              return result.data;
            });
            return validated;
          }

          // ── Fallback: text response containing JSON ──
          // GLM may occasionally return tool calls as text instead of native tool_calls
          const text = message.content ?? "";
          if (text.trim()) {
            const jsonMatch = text.match(/(\[[\s\S]*\]|\{[\s\S]*\})/);
            if (jsonMatch?.[0]) {
              const raw = JSON.parse(jsonMatch[0]) as unknown;
              const toolsArray: unknown[] = Array.isArray(raw) ? raw : [raw];
              const parsed = await import("zod").then((z) => z.array(OrchestratorToolSchema).safeParse(toolsArray));
              if (parsed.success) return parsed.data;
            }
          }

          throw new Error(
            `GLM returned neither tool_calls nor valid JSON. Content: ${(text).slice(0, 300)}`,
          );
        } finally {
          clearTimeout(timer);
        }
      } catch (err) {
        lastError = err as Error;
        const status = (err as any)?.status;
        const code = (err as any)?.code;
        // Don't retry on abort (timeout) — throw immediately
        if ((err as Error).name === "AbortError") {
          throw new Error(`GLM request timed out after ${this.timeoutMs}ms`);
        }
        // Don't retry on model-not-found — let decide() try the next model
        if (
          (status === 400 && (code === "1211" || String((err as any)?.error?.message ?? "").includes("Unknown Model"))) ||
          status === 404
        ) {
          throw err;
        }
      }
    }

    throw lastError ?? new Error("All ZAI API attempts failed");
  }
}
