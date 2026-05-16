import { isBinaryAvailable } from "@loom/core";
import type { ProviderEntry } from "@loom/core";

export const piProviderEntry: ProviderEntry = {
  harnessType: "pi",
  executableName: "pi",
  isAvailable: () => isBinaryAvailable("pi"),
  listModels: async () => [],
};
