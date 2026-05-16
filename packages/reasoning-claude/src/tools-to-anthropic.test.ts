import { describe, expect, it } from "vitest";
import { buildAnthropicTools } from "./tools-to-anthropic.js";

describe("buildAnthropicTools", () => {
  it("generates all 10 orchestrator tools", () => {
    const tools = buildAnthropicTools();
    expect(tools).toHaveLength(10);
  });

  it("each tool has name, description, and object input_schema", () => {
    const tools = buildAnthropicTools();
    for (const t of tools) {
      expect(typeof t.name).toBe("string");
      expect(t.name.length).toBeGreaterThan(0);
      expect(t.description).toBeTruthy();
      expect(t.input_schema.type).toBe("object");
    }
  });

  it("includes wait_for_agent and merge_agent_work (previously missing from hand-written list)", () => {
    const tools = buildAnthropicTools();
    const names = tools.map((t) => t.name);
    expect(names).toContain("wait_for_agent");
    expect(names).toContain("merge_agent_work");
  });

  it("launch_agent has nested harness object with type and workingDir", () => {
    const tools = buildAnthropicTools();
    const launch = tools.find((t) => t.name === "launch_agent");
    expect(launch).toBeDefined();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const props = launch?.input_schema.properties as any;
    expect(props?.["harness"]).toBeDefined();
    expect(props?.["harness"]?.["type"]).toBe("object");
    expect(props?.["harness"]?.["properties"]?.["type"]).toBeDefined();
    expect(props?.["harness"]?.["properties"]?.["workingDir"]).toBeDefined();
  });

  it("tool discriminant field is not exposed in any tool's input_schema", () => {
    const tools = buildAnthropicTools();
    for (const t of tools) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const props = t.input_schema.properties as any;
      expect(props?.["tool"]).toBeUndefined();
    }
  });

  it("all tools have correct names", () => {
    const tools = buildAnthropicTools();
    const names = tools.map((t) => t.name).sort();
    expect(names).toEqual([
      "finish",
      "fork_session",
      "kill_agent",
      "launch_agent",
      "merge_agent_work",
      "query_context",
      "run_tests",
      "send_message",
      "store_context",
      "wait_for_agent",
    ]);
  });
});
