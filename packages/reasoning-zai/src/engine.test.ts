import { describe, it, expect, vi, beforeEach } from "vitest";
import { ZaiReasoningEngine } from "./engine.js";
import type { OrchestratorObservation } from "@loom/core";

// Mock OpenAI
vi.mock("openai", () => {
  const mockCreate = vi.fn();
  return {
    default: vi.fn().mockImplementation(() => ({
      chat: {
        completions: {
          create: mockCreate,
        },
      },
    })),
    __mockCreate: mockCreate,
  };
});

// Import the mock for assertions
const { __mockCreate } = await import("openai" as any) as any;

const baseObs: OrchestratorObservation = {
  sessionId: "test-session",
  task: "build a todo app",
  activeAgents: [],
  recentEvents: [],
  iterationCount: 1,
};

describe("ZaiReasoningEngine", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("uses native tool calling with GLM-5.1", async () => {
    const toolCallResponse = {
      choices: [{
        message: {
          tool_calls: [{
            id: "call_1",
            type: "function",
            function: {
              name: "finish",
              arguments: JSON.stringify({ summary: "Task completed" }),
            },
          }],
          content: null,
        },
      }],
    };

    __mockCreate.mockResolvedValue(toolCallResponse);

    const engine = new ZaiReasoningEngine(
      "test-key",
      "glm-5.1",
      30_000,
      [],
      { thinking: true },
    );

    const result = await engine.decide(baseObs);

    expect(result).toHaveLength(1);
    expect(result[0]).toEqual({ tool: "finish", summary: "Task completed" });

    // Verify the API was called with tools parameter
    const callArgs = __mockCreate.mock.calls[0][0];
    expect(callArgs.tools).toBeDefined();
    expect(callArgs.tools.length).toBeGreaterThan(0);
    expect(callArgs.tools[0].type).toBe("function");
    expect(callArgs.model).toBe("glm-5.1");
    expect(callArgs.max_tokens).toBe(65536);
    expect(callArgs.temperature).toBe(1.0);
  });

  it("passes thinking config when enabled", async () => {
    const toolCallResponse = {
      choices: [{
        message: {
          tool_calls: [{
            id: "call_1",
            type: "function",
            function: {
              name: "finish",
              arguments: JSON.stringify({ summary: "done" }),
            },
          }],
          content: null,
        },
      }],
    };

    __mockCreate.mockResolvedValue(toolCallResponse);

    const engine = new ZaiReasoningEngine(
      "test-key",
      "glm-5.1",
      30_000,
      [],
      { thinking: true },
    );

    await engine.decide(baseObs);

    const callArgs = __mockCreate.mock.calls[0][0];
    expect((callArgs as any)["thinking"]).toEqual({ type: "enabled" });
  });

  it("does not pass thinking config when disabled", async () => {
    const toolCallResponse = {
      choices: [{
        message: {
          tool_calls: [{
            id: "call_1",
            type: "function",
            function: {
              name: "finish",
              arguments: JSON.stringify({ summary: "done" }),
            },
          }],
          content: null,
        },
      }],
    };

    __mockCreate.mockResolvedValue(toolCallResponse);

    const engine = new ZaiReasoningEngine(
      "test-key",
      "glm-5.1",
      30_000,
      [],
      { thinking: false },
    );

    await engine.decide(baseObs);

    const callArgs = __mockCreate.mock.calls[0][0];
    expect((callArgs as any)["thinking"]).toBeUndefined();
  });

  it("falls back to JSON parsing when no tool_calls in response", async () => {
    const textResponse = {
      choices: [{
        message: {
          content: '[{"tool":"finish","summary":"done via text"}]',
          tool_calls: null,
        },
      }],
    };

    __mockCreate.mockResolvedValue(textResponse);

    const engine = new ZaiReasoningEngine("test-key", "glm-5.1");
    const result = await engine.decide(baseObs);

    expect(result).toHaveLength(1);
    expect(result[0]).toEqual({ tool: "finish", summary: "done via text" });
  });

  it("validates tool calls against schema", async () => {
    const invalidResponse = {
      choices: [{
        message: {
          tool_calls: [{
            id: "call_1",
            type: "function",
            function: {
              name: "finish",
              arguments: JSON.stringify({ /* missing summary */ }),
            },
          }],
          content: null,
        },
      }],
    };

    __mockCreate.mockResolvedValue(invalidResponse);

    const engine = new ZaiReasoningEngine("test-key", "glm-5.1");
    await expect(engine.decide(baseObs)).rejects.toThrow("Invalid tool call");
  });

  it("defaults model to glm-5.1", () => {
    const engine = new ZaiReasoningEngine("test-key");
    // Verify via the API call
    __mockCreate.mockResolvedValue({
      choices: [{
        message: {
          tool_calls: [{
            id: "c",
            type: "function",
            function: { name: "finish", arguments: '{"summary":"x"}' },
          }],
          content: null,
        },
      }],
    });

    engine.decide(baseObs).then(() => {
      expect(__mockCreate.mock.calls[0][0].model).toBe("glm-5.1");
    });
  });

  it("falls back to next advisor model on Unknown Model error", async () => {
    const unknownModelError = Object.assign(new Error("Unknown Model"), {
      status: 400,
      code: "1211",
      error: { code: "1211", message: "Unknown Model" },
    });

    const goodResponse = {
      choices: [{
        message: {
          tool_calls: [{
            id: "c",
            type: "function",
            function: { name: "finish", arguments: JSON.stringify({ summary: "fallback worked" }) },
          }],
          content: null,
        },
      }],
    };

    // First call (primary model) fails, second call (fallback) succeeds
    __mockCreate
      .mockRejectedValueOnce(unknownModelError)
      .mockResolvedValueOnce(goodResponse);

    const engine = new ZaiReasoningEngine(
      "test-key",
      "claude-opus-4-7",
      30_000,
      [],
      { fallbackModels: ["glm-5.1"] },
    );

    const result = await engine.decide(baseObs);
    expect(result).toHaveLength(1);
    expect(result[0]).toEqual({ tool: "finish", summary: "fallback worked" });
    // First call used primary model, second used fallback
    expect(__mockCreate.mock.calls[0][0].model).toBe("claude-opus-4-7");
    expect(__mockCreate.mock.calls[1][0].model).toBe("glm-5.1");
  });
});
