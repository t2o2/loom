import { runOrchestrator } from "@loom/core";
import { makeLoomDeps } from "../deps.js";
import { printBanner, printEvent, printFinished } from "../printer.js";
import { bootstrapProjectContext } from "../bootstrap-context.js";

export async function cmdRun(task: string): Promise<void> {
  const workingDir = process.cwd();
  const { orchestratorDeps, config } = await makeLoomDeps(workingDir);

  printBanner("run", task);

  await bootstrapProjectContext(orchestratorDeps.contextStore, workingDir, config.seedFiles);

  const result = await runOrchestrator(task, orchestratorDeps, {
    workingDir,
    maxIterations: config.maxIterations ?? 100,
    onEvent: printEvent,
  });

  printFinished(result);
}
