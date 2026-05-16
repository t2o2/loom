import { readFileSync, existsSync } from "fs";
import { join } from "path";
import { randomUUID } from "crypto";
import type { ContextStore } from "@loom/core";

const BOOTSTRAP_MARKER = "LOOM_BOOTSTRAP_COMPLETE";

const SEED_FILES = [
  "PLAN.md",
  "README.md",
  "packages/core/src/orchestrator/tools.ts",
  "packages/core/src/orchestrator/ports.ts",
  "packages/core/src/session/types.ts",
  "packages/core/src/context/types.ts",
  "packages/core/src/harness/types.ts",
];

export async function bootstrapProjectContext(contextStore: ContextStore, workingDir: string): Promise<void> {
  // Skip if already bootstrapped for this working dir in this session
  const existing = await contextStore.query({ text: BOOTSTRAP_MARKER, limit: 1 });
  if (existing.some((e) => e.content.startsWith(BOOTSTRAP_MARKER))) return;

  const seeded: string[] = [];

  for (const relPath of SEED_FILES) {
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

  // Store marker so we don't re-seed on the next invocation
  await contextStore.store({
    id: randomUUID(),
    sessionId: "bootstrap",
    kind: "note",
    content: `${BOOTSTRAP_MARKER} seeded=${seeded.join(",")} dir=${workingDir}`,
    createdAt: Date.now(),
  });
}
