import { afterEach, describe, expect, it } from "vitest";
import { LanceContextStore, simpleEmbedding, localEmbedding } from "./index.js";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { createRequire } from "module";

// localEmbedding pulls in @xenova/transformers which statically imports sharp;
// skip the semantic test when sharp's native binary isn't available.
let sharpAvailable = false;
try {
  createRequire(import.meta.url)("sharp");
  sharpAvailable = true;
} catch {
  // native binary not built for this platform/Node version
}

let tmpDir: string;

afterEach(() => {
  if (tmpDir) {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

function makeTmpStore(embed = simpleEmbedding): LanceContextStore {
  tmpDir = mkdtempSync(join(tmpdir(), "loom-lance-test-"));
  return new LanceContextStore(join(tmpDir, "context.lance"), embed);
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

  // Semantic test: verifies the real model finds the closest match by meaning
  it.skipIf(!sharpAvailable)("localEmbedding: ranks semantically similar entry first", async () => {
    const store = makeTmpStore(localEmbedding);
    const now = Date.now();

    await store.store({ id: "e1", sessionId: "s1", kind: "plan", content: "TypeScript REST API design", createdAt: now });
    await store.store({ id: "e2", sessionId: "s1", kind: "error", content: "Database connection failed", createdAt: now });
    await store.store({ id: "e3", sessionId: "s1", kind: "summary", content: "Authentication module complete", createdAt: now });

    const results = await store.query({ text: "db connection error", limit: 3 });
    expect(results[0]?.id).toBe("e2");
  }, 30_000); // model download may take time on first run
});
