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
      async query(_q: ContextQuery) {
        return entries;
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
