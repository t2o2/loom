import { isBinaryAvailable } from "@loom/core";
import type { ProviderEntry, ProviderModelDefinition } from "@loom/core";

// Codex supports OpenAI models; dynamic fetching requires a running app server,
// so we ship a static baseline that covers the most common models.
const CODEX_MODELS: ProviderModelDefinition[] = [
  { harnessType: "codex", modelId: "gpt-5.3-codex", label: "GPT-5.3-Codex", isDefault: true },
  { harnessType: "codex", modelId: "o4-mini", label: "o4-mini" },
  { harnessType: "codex", modelId: "o3", label: "o3" },
  { harnessType: "codex", modelId: "gpt-4.1", label: "GPT-4.1" },
  { harnessType: "codex", modelId: "gpt-4o", label: "GPT-4o" },
];

export const codexProviderEntry: ProviderEntry = {
  harnessType: "codex",
  executableName: "codex",
  isAvailable: () => isBinaryAvailable("codex"),
  listModels: async () => CODEX_MODELS,
};
