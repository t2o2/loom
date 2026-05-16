import { z } from "zod";
import { HarnessTypeSchema } from "../harness/types.js";
import { ModelConfigSchema } from "../model/types.js";
import { SessionSpecSchema } from "../session/types.js";
import { ContextSpecSchema, ContextKindSchema } from "../context/types.js";

// Harness spec inline (mirrors HarnessSpecSchema but defined here for the tool payload)
const HarnessToolSpecSchema = z.object({
  type: HarnessTypeSchema,
  workingDir: z.string(),
  executablePath: z.string().optional(),
  dockerImage: z.string().optional(),
  env: z.record(z.string()).optional(),
});

// Model spec allows modelId to be absent when roleId provides it
const ModelToolSpecSchema = ModelConfigSchema.extend({
  modelId: z.string().optional(),
});

export const LaunchAgentToolSchema = z.object({
  tool: z.literal("launch_agent"),
  agentId: z.string().describe("Unique ID for this agent instance"),
  task: z.string().describe("The task to give the agent"),
  harness: HarnessToolSpecSchema,
  model: ModelToolSpecSchema,
  session: SessionSpecSchema,
  context: ContextSpecSchema.default({ scope: "project" }),
  roleId: z.string().optional().describe("Role preset — fills in model and harness defaults"),
}).describe("Launch a coding agent to work on a task");

export const KillAgentToolSchema = z.object({
  tool: z.literal("kill_agent"),
  agentId: z.string(),
  reason: z.string().optional(),
}).describe("Stop a running agent");

export const WaitForAgentToolSchema = z.object({
  tool: z.literal("wait_for_agent"),
  agentId: z.string(),
  timeoutMs: z.number().int().positive().default(300_000),
}).describe("Wait for a running agent to complete");

export const MergeAgentWorkToolSchema = z.object({
  tool: z.literal("merge_agent_work"),
  agentId: z.string(),
  commitMessage: z.string().optional(),
}).describe("Merge the agent's git worktree changes into the main branch");

export const SendMessageToolSchema = z.object({
  tool: z.literal("send_message"),
  agentId: z.string(),
  content: z.string(),
}).describe("Send a follow-up message to a running agent");

export const ForkSessionToolSchema = z.object({
  tool: z.literal("fork_session"),
  sourceSessionId: z.string(),
  newSessionId: z.string(),
  upToEventIndex: z.number().int().nonnegative().optional(),
  reason: z.string().optional(),
}).describe("Fork the current session to try a different approach");

export const QueryContextToolSchema = z.object({
  tool: z.literal("query_context"),
  text: z.string().describe("Semantic search query"),
  limit: z.number().int().positive().default(5),
  sessionId: z.string().optional(),
  kind: ContextKindSchema.optional(),
}).describe("Search stored context for relevant information (RAG)");

export const StoreContextToolSchema = z.object({
  tool: z.literal("store_context"),
  sessionId: z.string(),
  kind: ContextKindSchema,
  content: z.string(),
}).describe("Save a plan, summary, diff, or error for future retrieval");

export const FinishToolSchema = z.object({
  tool: z.literal("finish"),
  summary: z.string(),
}).describe("Complete the orchestration and report the result");

export const RunTestsToolSchema = z.object({
  tool: z.literal("run_tests"),
  command: z.string().default("pnpm test"),
  workingDir: z.string().optional(),
  timeoutMs: z.number().int().positive().default(120_000),
}).describe("Run the test suite to verify correctness after agent work");

export const OrchestratorToolSchema = z.discriminatedUnion("tool", [
  LaunchAgentToolSchema,
  KillAgentToolSchema,
  WaitForAgentToolSchema,
  MergeAgentWorkToolSchema,
  SendMessageToolSchema,
  ForkSessionToolSchema,
  QueryContextToolSchema,
  StoreContextToolSchema,
  RunTestsToolSchema,
  FinishToolSchema,
]);

export type OrchestratorTool = z.infer<typeof OrchestratorToolSchema>;
export type RunTestsTool = z.infer<typeof RunTestsToolSchema>;
export type LaunchAgentTool = z.infer<typeof LaunchAgentToolSchema>;
export type KillAgentTool = z.infer<typeof KillAgentToolSchema>;
export type WaitForAgentTool = z.infer<typeof WaitForAgentToolSchema>;
export type MergeAgentWorkTool = z.infer<typeof MergeAgentWorkToolSchema>;
export type SendMessageTool = z.infer<typeof SendMessageToolSchema>;
export type ForkSessionTool = z.infer<typeof ForkSessionToolSchema>;
export type QueryContextTool = z.infer<typeof QueryContextToolSchema>;
export type StoreContextTool = z.infer<typeof StoreContextToolSchema>;
export type FinishTool = z.infer<typeof FinishToolSchema>;
