import Anthropic from "@anthropic-ai/sdk";
import type { ReasoningEngine, OrchestratorObservation, AnyTool, Role } from "@loom/core";
import { OrchestratorToolSchema } from "@loom/core";
import { buildAnthropicTools } from "./tools-to-anthropic.js";

function buildRolesSection(roles: Role[]): string {
  if (roles.length === 0) return "";
  const lines = ["\nAvailable roles (pass as roleId in launch_agent to fill in model defaults):"];
  for (const r of roles) {
    const details: string[] = [`model=${r.modelId}`];
    if (r.temperature !== undefined) details.push(`temp=${r.temperature}`);
    if (r.dockerImage) details.push("docker");
    if (r.allowedTools?.length) details.push(`allowedTools=[${r.allowedTools.join(",")}]`);
    lines.push(`- "${r.id}" (${r.name}): ${details.join(", ")}`);
  }
  return lines.join("\n");
}

const SYSTEM_PROMPT_BASE = `You are Loom, a meta-orchestrator for coding agents.

You control one or more coding agents (like Claude Code) by issuing tool calls.
Each iteration you receive observations about the current state and decide the next action.

Primitives available:
- launch_agent: Start a coding agent to work on a task
- kill_agent: Stop a running agent
- send_message: Send a follow-up message to a running agent
- fork_session: Branch the session to try a different approach
- query_context: Search stored context for relevant information (RAG)
- store_context: Save a plan, summary, diff, or error for future retrieval
- finish: Complete the orchestration and report the result

Strategy:
1. For a new task, query_context first to find relevant prior work, then launch_agent
2. After launch_agent, immediately wait_for_agent — never skip this
3. After wait_for_agent (exit=0): run_tests to verify correctness
4. After run_tests passes: merge_agent_work then finish
5. If run_tests fails: send_message to the agent with test output to let it fix the issue
6. If the agent errored: consider forking the session and retrying

Always use exactly one tool per response.`;


function buildObservationMessage(obs: OrchestratorObservation): string {
  const lines = [
    `Task: ${obs.task}`,
    `Session: ${obs.sessionId}`,
    `Iteration: ${obs.iterationCount}`,
    "",
    `Active agents: ${obs.activeAgents.length === 0 ? "none" : obs.activeAgents.map((a) => `${a.agentId} (${a.status})`).join(", ")}`,
    "",
    "Recent events:",
    ...obs.recentEvents.map((e) => {
      switch (e.type) {
        case "agent_started":
          return `  [agent_started] ${e.agentId} using ${e.harnessType}/${e.modelId}`;
        case "text_output":
          return `  [text] ${e.agentId}: ${e.content.slice(0, 200)}`;
        case "tool_call":
          return `  [tool_call] ${e.agentId}: ${e.toolName}(${JSON.stringify(e.toolInput).slice(0, 100)})`;
        case "tool_result":
          return `  [tool_result] ${e.toolName}: ${e.output.slice(0, 100)}`;
        case "error":
          return `  [error] ${e.agentId}: ${e.message}`;
        case "agent_completed":
          return `  [completed] ${e.agentId} exit=${e.exitCode}`;
        case "agent_result":
          return `  [result] ${e.agentId} exit=${e.exitCode}: ${e.summary.slice(0, 300)}`;
        case "user_message":
          return `  [user] ${e.content}`;
        case "agent_question":
          return `  [question] ${e.agentId}: ${e.question}`;
      }
    }),
  ];

  if (obs.contextSnippets?.length) {
    lines.push("", "Relevant context:", ...obs.contextSnippets.map((s) => `  ${s}`));
  }

  return lines.join("\n");
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class ClaudeReasoningEngine implements ReasoningEngine {
  private client: Anthropic;
  private modelId: string;
  private timeoutMs: number;
  private systemPrompt: string;
  private history: Array<{ role: "user" | "assistant"; content: string }> = [];

  constructor(apiKey?: string, modelId = "claude-sonnet-4-6", timeoutMs = 30_000, roles: Role[] = []) {
    this.client = new Anthropic({ apiKey: apiKey ?? process.env["ANTHROPIC_API_KEY"] });
    this.modelId = modelId;
    this.timeoutMs = timeoutMs;
    this.systemPrompt = SYSTEM_PROMPT_BASE + buildRolesSection(roles);
  }

  async decide(obs: OrchestratorObservation): Promise<AnyTool[]> {
    const userContent = buildObservationMessage(obs);
    this.history.push({ role: "user", content: userContent });

    const response = await this.callWithRetry(this.history);
    const toolUse = response.content.find((b) => b.type === "tool_use");
    if (!toolUse || toolUse.type !== "tool_use") {
      throw new Error("Orchestrator did not return a tool use block");
    }

    const rawTool = { tool: toolUse.name, ...(toolUse.input as Record<string, unknown>) };
    const parsed = OrchestratorToolSchema.safeParse(rawTool);

    if (!parsed.success) {
      // Self-correction: feed the parse error back and try once more
      const assistantContent = JSON.stringify({ tool: toolUse.name, input: toolUse.input });
      const correctionHistory = [
        ...this.history,
        { role: "assistant" as const, content: assistantContent },
        { role: "user" as const, content: `Your tool call was invalid: ${parsed.error.message}. Please issue a corrected tool call.` },
      ];
      const corrected = await this.callWithRetry(correctionHistory);
      const correctedUse = corrected.content.find((b) => b.type === "tool_use");
      if (!correctedUse || correctedUse.type !== "tool_use") {
        throw new Error("Orchestrator self-correction did not return a tool use block");
      }
      const correctedRaw = { tool: correctedUse.name, ...(correctedUse.input as Record<string, unknown>) };
      const correctedParsed = OrchestratorToolSchema.safeParse(correctedRaw);
      if (!correctedParsed.success) {
        throw new Error(`Invalid tool after self-correction: ${correctedParsed.error.message}`);
      }
      this.history.push({ role: "assistant", content: JSON.stringify({ tool: correctedUse.name, input: correctedUse.input }) });
      return [correctedParsed.data];
    }

    this.history.push({
      role: "assistant",
      content: JSON.stringify({ tool: toolUse.name, input: toolUse.input }),
    });

    return [parsed.data];
  }

  private async callWithRetry(messages: Array<{ role: "user" | "assistant"; content: string }>): Promise<Anthropic.Message> {
    let lastError: Error | null = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt > 0) await sleep(Math.min(1000 * 2 ** (attempt - 1), 4000));
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), this.timeoutMs);
        try {
          return await this.client.messages.create(
            {
              model: this.modelId,
              max_tokens: 1024,
              system: this.systemPrompt,
              tools: buildAnthropicTools(),
              tool_choice: { type: "any" as const },
              messages,
            },
            { signal: controller.signal },
          );
        } finally {
          clearTimeout(timer);
        }
      } catch (err) {
        lastError = err as Error;
      }
    }
    throw lastError ?? new Error("All API attempts failed");
  }
}
