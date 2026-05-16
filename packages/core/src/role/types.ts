import { z } from "zod";

export const RoleSchema = z.object({
  id: z.string(),
  name: z.string(),
  systemPrompt: z.string(),
  allowedTools: z.array(z.string()).optional(),
  disallowedTools: z.array(z.string()).optional(),
  modelId: z.string().optional(),
  temperature: z.number().min(0).max(1).optional(),
  dockerImage: z.string().optional(),
  createdAt: z.number(),
  updatedAt: z.number(),
});

export type Role = z.infer<typeof RoleSchema>;

export const CreateRoleSchema = RoleSchema.omit({ createdAt: true, updatedAt: true });
export type CreateRole = z.infer<typeof CreateRoleSchema>;
