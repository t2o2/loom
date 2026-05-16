import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, writeFileSync, rmSync, existsSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { bootstrapProjectContext } from "./bootstrap-context.js";
import type { ContextEntry, ContextQuery, ContextStore } from "@loom/core";

function makeMemoryStore(): { store: ContextStore; entries: ContextEntry[] } {
  const entries: ContextEntry[] = [];
  return {
    entries,
    store: {
      async store(entry) {
        entries.push(entry);
      },
      async query(q: ContextQuery) {
        let results = [...entries];
        if (q.sessionId !== undefined) {
          results = results.filter((e) => e.sessionId === q.sessionId);
        }
        if (q.kind !== undefined) {
          results = results.filter((e) => e.kind === q.kind);
        }
        return results.slice(0, q.limit ?? 5);
      },
      async delete(id) {
        const i = entries.findIndex((e) => e.id === id);
        if (i >= 0) entries.splice(i, 1);
      },
    },
  };
}

let tmpDir: string;

afterEach(() => {
  if (tmpDir) {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

describe("bootstrapProjectContext", () => {
  it("with seedFiles=[] writes marker file and stores no file content in context store", async () => {
    tmpDir = mkdtempSync(join(tmpdir(), "loom-bootstrap-test-"));
    writeFileSync(join(tmpDir, "README.md"), "# My Project");
    const markerPath = join(tmpDir, ".bootstrap-complete");

    const { store, entries } = makeMemoryStore();
    await bootstrapProjectContext(store, tmpDir, [], markerPath);

    expect(entries).toHaveLength(0);
    expect(existsSync(markerPath)).toBe(true);
  });

  it("with seedFiles=undefined (empty default) seeds no files into context store", async () => {
    tmpDir = mkdtempSync(join(tmpdir(), "loom-bootstrap-test-"));
    writeFileSync(join(tmpDir, "README.md"), "# My Project README");
    writeFileSync(join(tmpDir, "package.json"), '{"name":"test"}');
    writeFileSync(join(tmpDir, "loom.config.json"), '{"reasoning":{"engine":"claude-cli"}}');
    const markerPath = join(tmpDir, ".bootstrap-complete");

    const { store, entries } = makeMemoryStore();
    await bootstrapProjectContext(store, tmpDir, undefined, markerPath);

    expect(entries).toHaveLength(0);
    expect(existsSync(markerPath)).toBe(true);
    const hasReadme = entries.some((e) => e.content.includes("My Project README"));
    const hasPackageJson = entries.some((e) => e.content.includes('"name":"test"'));
    expect(hasReadme).toBe(false);
    expect(hasPackageJson).toBe(false);
  });

  it("purges stale bootstrap entries from the old LanceDB-sentinel path on first run", async () => {
    tmpDir = mkdtempSync(join(tmpdir(), "loom-bootstrap-test-"));
    const markerPath = join(tmpDir, ".bootstrap-complete");

    const { store, entries } = makeMemoryStore();

    // Pre-populate stale bootstrap entries (README.md content + MARKER note)
    // as the old LanceDB-sentinel path would have written them.
    entries.push({
      id: "stale-readme",
      sessionId: "bootstrap",
      kind: "note",
      content: "[README.md]\n# Loom",
      createdAt: Date.now(),
    });
    entries.push({
      id: "stale-marker",
      sessionId: "bootstrap",
      kind: "note",
      content: "LOOM_BOOTSTRAP_COMPLETE seeded=README.md dir=/some/old/path",
      createdAt: Date.now(),
    });
    // A real session entry that must NOT be deleted
    entries.push({
      id: "real-entry",
      sessionId: "session-abc",
      kind: "note",
      content: "some agent output",
      createdAt: Date.now(),
    });

    await bootstrapProjectContext(store, tmpDir, [], markerPath);

    expect(existsSync(markerPath)).toBe(true);
    // Stale bootstrap entries must be gone
    expect(entries.find((e) => e.id === "stale-readme")).toBeUndefined();
    expect(entries.find((e) => e.id === "stale-marker")).toBeUndefined();
    // Real session data must be preserved
    expect(entries.find((e) => e.id === "real-entry")).toBeDefined();
  });

  it("is idempotent: second call is a no-op when marker file exists", async () => {
    tmpDir = mkdtempSync(join(tmpdir(), "loom-bootstrap-test-"));
    const markerPath = join(tmpDir, ".bootstrap-complete");

    const { store, entries } = makeMemoryStore();
    await bootstrapProjectContext(store, tmpDir, [], markerPath);
    await bootstrapProjectContext(store, tmpDir, [], markerPath);

    expect(entries).toHaveLength(0);
    expect(existsSync(markerPath)).toBe(true);
  });
});
