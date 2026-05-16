import { ClaudeCliReasoningEngine } from "@loom/reasoning-claude";

export default {
  reasoning: (roles) => new ClaudeCliReasoningEngine("claude", process.cwd(), roles, {
    defaultModelId: "claude-sonnet-4-6",
  }),
};
