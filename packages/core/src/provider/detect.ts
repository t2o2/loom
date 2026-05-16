import { execFile } from "child_process";
import { promisify } from "util";
import type { ProviderEntry, AvailableProvider } from "./types.js";

const execFileAsync = promisify(execFile);

/** Returns true if the named binary exists and responds to --version. */
export async function isBinaryAvailable(name: string): Promise<boolean> {
  try {
    await execFileAsync(name, ["--version"], { timeout: 2000 });
    return true;
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException).code;
    // ENOENT = not found, EACCES = not executable
    if (code === "ENOENT" || code === "EACCES") return false;
    // Non-zero exit from --version still means the binary exists
    return true;
  }
}

/** Probe all provider entries and return those that are available. */
export async function detectProviders(entries: ProviderEntry[]): Promise<AvailableProvider[]> {
  const results = await Promise.all(
    entries.map(async (entry) => {
      const available = await entry.isAvailable();
      if (!available) return null;
      const models = await entry.listModels();
      return { harnessType: entry.harnessType, models } satisfies AvailableProvider;
    }),
  );
  return results.filter((r): r is AvailableProvider => r !== null);
}

/** Find which harnessType supports a given modelId (exact or prefix match). */
export function findHarnessForModel(modelId: string, providers: AvailableProvider[]): string | null {
  for (const provider of providers) {
    for (const model of provider.models) {
      if (model.modelId === modelId) return provider.harnessType;
    }
  }
  return null;
}
