import { describe, expect, it } from "vitest";
import { parseArgs } from "./parseArgs.js";

describe("parseArgs", () => {
  it("detects --ui flag", () => {
    const r = parseArgs(["--ui", "build something"]);
    expect(r.ui).toBe(true);
    expect(r.tui).toBe(false);
    expect(r.args).toEqual(["build something"]);
  });

  it("detects -u short flag", () => {
    const r = parseArgs(["-u", "build something"]);
    expect(r.ui).toBe(true);
    expect(r.args).toEqual(["build something"]);
  });

  it("detects --tui flag", () => {
    const r = parseArgs(["--tui", "build something"]);
    expect(r.tui).toBe(true);
    expect(r.ui).toBe(false);
    expect(r.args).toEqual(["build something"]);
  });

  it("handles --ui with no task", () => {
    const r = parseArgs(["--ui"]);
    expect(r.ui).toBe(true);
    expect(r.args).toEqual([]);
  });

  it("handles -u with no task", () => {
    const r = parseArgs(["-u"]);
    expect(r.ui).toBe(true);
    expect(r.args).toEqual([]);
  });

  it("handles flag after task", () => {
    const r = parseArgs(["build something", "--ui"]);
    expect(r.ui).toBe(true);
    expect(r.args).toEqual(["build something"]);
  });

  it("strips both flags when both present", () => {
    const r = parseArgs(["--ui", "--tui", "task"]);
    expect(r.ui).toBe(true);
    expect(r.tui).toBe(true);
    expect(r.args).toEqual(["task"]);
  });

  it("returns no flags for plain task", () => {
    const r = parseArgs(["build something"]);
    expect(r.ui).toBe(false);
    expect(r.tui).toBe(false);
    expect(r.args).toEqual(["build something"]);
  });

  it("returns empty args for empty input", () => {
    const r = parseArgs([]);
    expect(r.ui).toBe(false);
    expect(r.tui).toBe(false);
    expect(r.args).toEqual([]);
  });

  it("preserves multi-word task tokens", () => {
    const r = parseArgs(["--ui", "build", "a", "REST", "API"]);
    expect(r.args).toEqual(["build", "a", "REST", "API"]);
  });
});
