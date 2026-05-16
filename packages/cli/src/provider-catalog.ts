import { detectProviders, findHarnessForModel } from "@loom/core";
import type { AvailableProvider } from "@loom/core";
import { claudeProviderEntry } from "@loom/harness-claude";
import { codexProviderEntry, opencodeProviderEntry, piProviderEntry } from "@loom/harness-oss";

const ALL_ENTRIES = [claudeProviderEntry, codexProviderEntry, opencodeProviderEntry, piProviderEntry];

export async function detectAllProviders(): Promise<AvailableProvider[]> {
  return detectProviders(ALL_ENTRIES);
}

export { findHarnessForModel };
