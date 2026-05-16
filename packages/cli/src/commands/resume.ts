import { runOrchestrator, assembleContextPrompt, DEFAULT_MAX_ITERATIONS } from "@loom/core";
import { randomUUID } from "crypto";
import { makeLoomDeps } from "../deps.js";
import { printBanner, printEvent, printFinished } from "../printer.js";

export async function cmdResume(partialId: string): Promise<void> {
  const { orchestratorDeps, sessionStore, config } = await makeLoomDeps();

  // Support short IDs — find the first session whose ID starts with the given prefix
  const sessions = await sessionStore.listSessions();
  const source = sessions.find((s) => s.id.startsWith(partialId));
  if (!source) {
    console.error(`No session found matching: ${partialId}`);
    process.exit(1);
  }

  const newId = randomUUID();
  const forked = await sessionStore.forkSession(source.id, newId);

  printBanner("resume", `${source.task.slice(0, 60)} (from ${source.id.slice(0, 8)})`);
  console.log(`Prior context: ${forked.events.length} events replayed\n`);

  // Let the orchestrator see where things left off
  const contextSummary = assembleContextPrompt(forked);
  const resumeTask = `${source.task}\n\n--- PRIOR WORK ---\n${contextSummary}\n\nPlease continue from where work left off.`;

  const result = await runOrchestrator(resumeTask, orchestratorDeps, {
    workingDir: process.cwd(),
    maxIterations: config.maxIterations ?? DEFAULT_MAX_ITERATIONS,
    sessionId: newId,
    onEvent: printEvent,
  });

  printFinished(result);
}
