import { isBinaryAvailable } from "@loom/core";
import type { ProviderEntry } from "@loom/core";

// OpenCode is multi-provider and resolves models dynamically from its server.
// Binary detection only; model list is empty until dynamic fetching is added.
export const opencodeProviderEntry: ProviderEntry = {
  harnessType: "opencode",
  executableName: "opencode",
  isAvailable: () => isBinaryAvailable("opencode"),
  listModels: async () => [],
};
