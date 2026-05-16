import { describe, it, expect } from "vitest";
import { detectProviders, findHarnessForModel, isBinaryAvailable } from "./detect.js";
import type { ProviderEntry, AvailableProvider } from "./types.js";

function makeEntry(harnessType: string, available: boolean, models: string[]): ProviderEntry {
  return {
    harnessType,
    executableName: harnessType,
    isAvailable: async () => available,
    listModels: async () =>
      models.map((id) => ({ harnessType, modelId: id, label: id })),
  };
}

describe("detectProviders", () => {
  it("excludes unavailable providers", async () => {
    const entries = [
      makeEntry("claude", false, ["claude-opus-4-6"]),
      makeEntry("codex", true, ["gpt-4o"]),
    ];
    const result = await detectProviders(entries);
    expect(result).toHaveLength(1);
    expect(result.at(0)?.harnessType).toBe("codex");
  });

  it("includes all available providers with their models", async () => {
    const entries = [
      makeEntry("claude", true, ["claude-opus-4-6", "claude-sonnet-4-6"]),
      makeEntry("pi", true, []),
    ];
    const result = await detectProviders(entries);
    expect(result).toHaveLength(2);
    expect(result.find((p) => p.harnessType === "claude")!.models).toHaveLength(2);
    expect(result.find((p) => p.harnessType === "pi")!.models).toHaveLength(0);
  });

  it("returns empty when no providers are available", async () => {
    const result = await detectProviders([makeEntry("claude", false, [])]);
    expect(result).toHaveLength(0);
  });
});

describe("findHarnessForModel", () => {
  const providers: AvailableProvider[] = [
    {
      harnessType: "claude",
      models: [
        { harnessType: "claude", modelId: "claude-opus-4-6", label: "Opus 4.6" },
        { harnessType: "claude", modelId: "claude-sonnet-4-6", label: "Sonnet 4.6" },
      ],
    },
    {
      harnessType: "codex",
      models: [{ harnessType: "codex", modelId: "gpt-4o", label: "GPT-4o" }],
    },
  ];

  it("finds the correct harness for a known modelId", () => {
    expect(findHarnessForModel("claude-opus-4-6", providers)).toBe("claude");
    expect(findHarnessForModel("gpt-4o", providers)).toBe("codex");
  });

  it("returns null for an unknown modelId", () => {
    expect(findHarnessForModel("unknown-model", providers)).toBeNull();
  });

  it("returns null when providers list is empty", () => {
    expect(findHarnessForModel("claude-opus-4-6", [])).toBeNull();
  });
});

describe("isBinaryAvailable", () => {
  it("returns true for a binary that exists (node)", async () => {
    expect(await isBinaryAvailable("node")).toBe(true);
  });

  it("returns false for a binary that does not exist", async () => {
    expect(await isBinaryAvailable("__loom_nonexistent_binary__")).toBe(false);
  });
});
