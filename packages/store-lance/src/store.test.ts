import { afterEach, describe, expect, it } from "vitest";
import { LanceContextStore } from "./store.js";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

let tmpDir: string;

afterEach(() => {
  if (tmpDir) {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

function makeTmpStore(): LanceContextStore {
  tmpDir = mkdtempSync(join(tmpdir(), "loom-lance-test-"));
  return new LanceContextStore(join(tmpDir, "context.lance"));
}

describe("LanceContextStore", () => {
  it("stores and retrieves an entry", async () => {
    const store = makeTmpStore();

    await store.store({
      id: "e1",
      sessionId: "s1",
      kind: "plan",
      content: "Build a REST API using Express",
      createdAt: Date.now(),
    });

    const results = await store.query({ text: "REST API Express", limit: 5 });
    expect(results.length).toBeGreaterThan(0);
    expect(results[0]?.id).toBe("e1");
  });

  it("stores multiple entries and returns top matches", async () => {
    const store = makeTmpStore();
    const now = Date.now();

    await store.store({ id: "e1", sessionId: "s1", kind: "plan", content: "TypeScript REST API", createdAt: now });
    await store.store({ id: "e2", sessionId: "s1", kind: "error", content: "Database connection failed", createdAt: now });
    await store.store({ id: "e3", sessionId: "s1", kind: "summary", content: "Authentication module complete", createdAt: now });

    const results = await store.query({ text: "database error", limit: 2 });
    expect(results.length).toBeLessThanOrEqual(2);
  });

  it("deletes an entry", async () => {
    const store = makeTmpStore();

    await store.store({ id: "e1", sessionId: "s1", kind: "note", content: "test entry", createdAt: Date.now() });
    await store.delete("e1");

    const results = await store.query({ text: "test entry", limit: 5 });
    expect(results.find((r) => r.id === "e1")).toBeUndefined();
  });
});
