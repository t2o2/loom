import { z } from "zod";

export const ContextKindSchema = z.enum(["plan", "diff", "error", "summary", "note"]);
export type ContextKind = z.infer<typeof ContextKindSchema>;

export const ContextEntrySchema = z.object({
  id: z.string(),
  sessionId: z.string(),
  kind: ContextKindSchema,
  content: z.string(),
  createdAt: z.number(),
});

export type ContextEntry = z.infer<typeof ContextEntrySchema>;

export const ContextQuerySchema = z.object({
  text: z.string(),
  limit: z.number().int().positive().default(5),
  sessionId: z.string().optional(),
  kind: ContextKindSchema.optional(),
});

export type ContextQuery = z.infer<typeof ContextQuerySchema>;

export const ContextScopeSchema = z.enum(["none", "session", "project"]);
export type ContextScope = z.infer<typeof ContextScopeSchema>;

export const ContextSpecSchema = z.object({
  scope: ContextScopeSchema,
  sessionId: z.string().optional(),
});

export type ContextSpec = z.infer<typeof ContextSpecSchema>;
