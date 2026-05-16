import { z } from "zod";

export const SessionEventTypeSchema = z.enum([
  "agent_started",
  "text_output",
  "tool_call",
  "tool_result",
  "error",
  "agent_completed",
  "agent_question",
  "user_message",
  "agent_result",
  "orchestrator_status",
]);

export type SessionEventType = z.infer<typeof SessionEventTypeSchema>;

export const SessionEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("agent_started"),
    agentId: z.string(),
    harnessType: z.string(),
    modelId: z.string(),
    timestamp: z.number(),
  }),
  z.object({
    type: z.literal("text_output"),
    agentId: z.string(),
    content: z.string(),
    timestamp: z.number(),
  }),
  z.object({
    type: z.literal("tool_call"),
    agentId: z.string(),
    toolName: z.string(),
    toolInput: z.record(z.unknown()),
    timestamp: z.number(),
  }),
  z.object({
    type: z.literal("tool_result"),
    agentId: z.string(),
    toolName: z.string(),
    output: z.string(),
    isError: z.boolean(),
    timestamp: z.number(),
  }),
  z.object({
    type: z.literal("error"),
    agentId: z.string(),
    message: z.string(),
    timestamp: z.number(),
  }),
  z.object({
    type: z.literal("agent_completed"),
    agentId: z.string(),
    exitCode: z.number(),
    timestamp: z.number(),
  }),
  z.object({
    type: z.literal("agent_question"),
    agentId: z.string(),
    question: z.string(),
    context: z.string().optional(),
    timestamp: z.number(),
  }),
  z.object({
    type: z.literal("user_message"),
    content: z.string(),
    timestamp: z.number(),
  }),
  z.object({
    type: z.literal("agent_result"),
    agentId: z.string(),
    exitCode: z.number(),
    summary: z.string(),
    timestamp: z.number(),
  }),
  z.object({
    type: z.literal("orchestrator_status"),
    status: z.string(),
    message: z.string(),
    agentId: z.string().optional(),
    timestamp: z.number(),
  }),
]);

export type SessionEvent = z.infer<typeof SessionEventSchema>;

export const SessionSchema = z.object({
  id: z.string(),
  task: z.string(),
  forkedFromId: z.string().optional(),
  forkedAtEventIndex: z.number().optional(),
  createdAt: z.number(),
  events: z.array(SessionEventSchema),
});

export type Session = z.infer<typeof SessionSchema>;

export const SessionSpecSchema = z.object({
  id: z.string().optional(),
  forkFromId: z.string().optional(),
  forkAtEventIndex: z.number().int().nonnegative().optional(),
});

export type SessionSpec = z.infer<typeof SessionSpecSchema>;
