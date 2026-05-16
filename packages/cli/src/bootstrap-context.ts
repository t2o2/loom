import { readFileSync, existsSync, writeFileSync } from "fs";
import { join } from "path";
import { randomUUID } from "crypto";
import type { ContextStore } from "@loom/core";

const DEFAULT_SEED_FILES: string[] = [];

export async function bootstrapProjectContext(
  contextStore: ContextStore,
  workingDir: string,
  seedFiles?: string[],
  markerPath?: string,
): Promise<void> {
  if (markerPath !== undefined) {
    if (existsSync(markerPath)) return;

    // Purge stale bootstrap entries written by the old LanceDB-sentinel path
    // (pre-dfbef5e behaviour stored README.md + LOOM_BOOTSTRAP_COMPLETE notes
    // under sessionId "bootstrap"; they pollute every orchestrator context query).
    let stale = await contextStore.query({ text: "bootstrap", sessionId: "bootstrap", limit: 100 });
    for (const e of stale) {
      await contextStore.delete(e.id);
    }

    const filesToSeed = seedFiles ?? DEFAULT_SEED_FILES;
    for (const relPath of filesToSeed) {
      const fullPath = join(workingDir, relPath);
      if (!existsSync(fullPath)) continue;
      try {
        const content = readFileSync(fullPath, "utf8").trim();
        if (!content) continue;
        await contextStore.store({
          id: randomUUID(),
          sessionId: "bootstrap",
          kind: "note",
          content: `[${relPath}]\n${content}`,
          createdAt: Date.now(),
        });
      } catch {
        // Best-effort; skip unreadable files
      }
    }
    writeFileSync(markerPath, `bootstrap dir=${workingDir}\n`);
    return;
  }

  // Fallback path: no markerPath — use contextStore as sentinel (for callers without a dataDir)
  const MARKER = "LOOM_BOOTSTRAP_COMPLETE";
  const existing = await contextStore.query({ text: MARKER, limit: 1 });
  if (existing.some((e) => e.content.startsWith(MARKER))) return;

  const filesToSeed = seedFiles ?? DEFAULT_SEED_FILES;
  const seeded: string[] = [];

  for (const relPath of filesToSeed) {
    const fullPath = join(workingDir, relPath);
    if (!existsSync(fullPath)) continue;
    try {
      const content = readFileSync(fullPath, "utf8").trim();
      if (!content) continue;
      await contextStore.store({
        id: randomUUID(),
        sessionId: "bootstrap",
        kind: "note",
        content: `[${relPath}]\n${content}`,
        createdAt: Date.now(),
      });
      seeded.push(relPath);
    } catch {
      // Best-effort; skip unreadable files
    }
  }

  await contextStore.store({
    id: randomUUID(),
    sessionId: "bootstrap",
    kind: "note",
    content: `${MARKER} seeded=${seeded.join(",")} dir=${workingDir}`,
    createdAt: Date.now(),
  });
}
