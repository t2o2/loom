import { readFile } from "fs/promises";
import { homedir } from "os";
import { join } from "path";
import { isBinaryAvailable } from "@loom/core";
import type { ProviderEntry, ProviderModelDefinition } from "@loom/core";

const BASE_MODELS: ProviderModelDefinition[] = [
  { harnessType: "claude", modelId: "claude-opus-4-7", label: "Opus 4.7", description: "Opus 4.7 · Latest release" },
  { harnessType: "claude", modelId: "claude-opus-4-6", label: "Opus 4.6", description: "Opus 4.6 · Most capable for complex work", isDefault: true },
  { harnessType: "claude", modelId: "claude-sonnet-4-6", label: "Sonnet 4.6", description: "Sonnet 4.6 · Best for everyday tasks" },
  { harnessType: "claude", modelId: "claude-haiku-4-5", label: "Haiku 4.5", description: "Haiku 4.5 · Fastest for quick answers" },
];

/** Settings keys in ~/.claude/settings.json that may reference additional model IDs. */
const SETTINGS_MODEL_KEYS = [
  "model",
  "env.ANTHROPIC_MODEL",
  "env.ANTHROPIC_SMALL_FAST_MODEL",
  "env.ANTHROPIC_DEFAULT_OPUS_MODEL",
  "env.ANTHROPIC_DEFAULT_SONNET_MODEL",
  "env.ANTHROPIC_DEFAULT_HAIKU_MODEL",
];

async function readClaudeSettingsModels(): Promise<string[]> {
  try {
    const settingsPath = join(homedir(), ".claude", "settings.json");
    const raw = await readFile(settingsPath, "utf8");
    const settings = JSON.parse(raw) as Record<string, unknown>;
    const ids: string[] = [];

    for (const key of SETTINGS_MODEL_KEYS) {
      const parts = key.split(".");
      let val: unknown = settings;
      for (const part of parts) {
        if (val && typeof val === "object") val = (val as Record<string, unknown>)[part];
        else { val = undefined; break; }
      }
      if (typeof val === "string" && val) ids.push(val);
    }
    return ids;
  } catch {
    return [];
  }
}

async function listClaudeModels(): Promise<ProviderModelDefinition[]> {
  const known = new Set(BASE_MODELS.map((m) => m.modelId));
  const extra = await readClaudeSettingsModels();
  const additional: ProviderModelDefinition[] = extra
    .filter((id) => !known.has(id))
    .map((id) => ({ harnessType: "claude", modelId: id, label: id }));
  return [...BASE_MODELS, ...additional];
}

export const claudeProviderEntry: ProviderEntry = {
  harnessType: "claude",
  executableName: "claude",
  isAvailable: () => isBinaryAvailable("claude"),
  listModels: listClaudeModels,
};
