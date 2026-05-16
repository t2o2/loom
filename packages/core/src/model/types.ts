import { z } from "zod";

export const ModelConfigSchema = z.object({
  modelId: z.string(),
  systemPrompt: z.string().optional(),
  temperature: z.number().min(0).max(1).optional(),
  allowedTools: z.array(z.string()).optional(),
  disallowedTools: z.array(z.string()).optional(),
});

export type ModelConfig = z.infer<typeof ModelConfigSchema>;
