import type { ReasoningEngine, Role } from "@loom/core";
import { ClaudeCliReasoningEngine } from "@loom/reasoning-claude";
import { ZaiReasoningEngine } from "@loom/reasoning-zai";
import type { ReasoningJsonConfig } from "./config.js";

export type ReasoningFactory = (roles: Role[], config: ReasoningJsonConfig) => ReasoningEngine;

const registry = new Map<string, ReasoningFactory>();

/**
 * Register a reasoning engine factory by name.
 * Call this before `resolveReasoning` to add custom engines.
 */
export function registerReasoningEngine(name: string, factory: ReasoningFactory): void {
  registry.set(name, factory);
}

/**
 * Resolve a ReasoningJsonConfig into a live ReasoningEngine instance.
 */
export function resolveReasoning(config: ReasoningJsonConfig, roles: Role[]): ReasoningEngine {
  const factory = registry.get(config.engine);
  if (!factory) {
    const available = registry.size > 0 ? `Available: ${[...registry.keys()].join(", ")}` : "No engines registered.";
    throw new Error(`Unknown reasoning engine "${config.engine}". ${available}`);
  }
  return factory(roles, config);
}

// ── Built-in engines ──────────────────────────────────────────────────────────

registerReasoningEngine("zai", (roles, cfg) => {
  return new ZaiReasoningEngine(
    undefined,
    cfg.advisorModelId ?? "glm-5.1",
    cfg.timeoutMs ?? 60_000,
    roles,
    {
      ...(cfg.defaultAgentModelId != null ? { defaultAgentModelId: cfg.defaultAgentModelId } : {}),
      ...(cfg.defaultHarnessType != null ? { defaultHarnessType: cfg.defaultHarnessType } : {}),
      ...(cfg.testCommand != null ? { testCommand: cfg.testCommand } : {}),
      ...(cfg.maxIterations != null ? { maxIterations: cfg.maxIterations } : {}),
      ...(cfg.advisorModels?.length ? { fallbackModels: cfg.advisorModels.filter(m => m !== (cfg.advisorModelId ?? "glm-5.1")) } : {}),
    },
  );
});

registerReasoningEngine("claude-cli", (roles, cfg) => {
  return new ClaudeCliReasoningEngine(
    cfg.cliPath ?? "claude",
    process.cwd(),
    roles,
    {
      ...(cfg.defaultModelId != null ? { defaultModelId: cfg.defaultModelId } : {}),
      ...(cfg.advisorModelId != null ? { advisorModelId: cfg.advisorModelId } : {}),
      ...(cfg.defaultAgentModelId != null ? { defaultAgentModelId: cfg.defaultAgentModelId } : {}),
      ...(cfg.defaultHarnessType != null ? { defaultHarnessType: cfg.defaultHarnessType } : {}),
      ...(cfg.testCommand != null ? { testCommand: cfg.testCommand } : {}),
      ...(cfg.maxIterations != null ? { maxIterations: cfg.maxIterations } : {}),
      ...(cfg.timeoutMs != null ? { timeoutMs: cfg.timeoutMs } : {}),
    },
  );
});
