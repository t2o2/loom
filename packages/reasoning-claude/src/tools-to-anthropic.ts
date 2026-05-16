import type Anthropic from "@anthropic-ai/sdk";
import { buildToolSchemas } from "@loom/core";

export function buildAnthropicTools(): Anthropic.Tool[] {
  return buildToolSchemas().map((def) => ({
    name: def.name,
    description: def.description,
    input_schema: def.inputSchema as Anthropic.Tool["input_schema"],
  }));
}
