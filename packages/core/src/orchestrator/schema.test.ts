import { describe, expect, it } from "vitest";
import { buildToolSchemas } from "./schema.js";

describe("buildToolSchemas", () => {
  it("returns 10 tool definitions", () => {
    expect(buildToolSchemas()).toHaveLength(10);
  });

  it("each definition has a non-empty name, description, and object inputSchema", () => {
    for (const def of buildToolSchemas()) {
      expect(def.name.length).toBeGreaterThan(0);
      expect(def.description.length).toBeGreaterThan(0);
      expect(def.inputSchema.type).toBe("object");
    }
  });

  it("descriptions come from the schema .describe() annotation, not a fallback", () => {
    const defs = buildToolSchemas();
    for (const def of defs) {
      expect(def.description).not.toBe(def.name);
    }
  });

  it("tool discriminant field is not in any inputSchema.properties", () => {
    for (const def of buildToolSchemas()) {
      expect(def.inputSchema.properties?.["tool"]).toBeUndefined();
    }
  });

  it("launch_agent inputSchema has nested harness with type and workingDir", () => {
    const launch = buildToolSchemas().find((d) => d.name === "launch_agent");
    expect(launch).toBeDefined();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const harness = launch?.inputSchema.properties?.["harness"] as any;
    expect(harness?.type).toBe("object");
    expect(harness?.properties?.["type"]).toBeDefined();
    expect(harness?.properties?.["workingDir"]).toBeDefined();
  });
});
