import { spawn } from "child_process";
import type { HarnessAdapter, HarnessSpec, ModelConfig, AgentHandle } from "@loom/core";
import { GenericCliHandle } from "./handle.js";
import { PiProtocol } from "./protocol-pi.js";

export class PiAdapter implements HarnessAdapter {
  readonly harnessType = "pi";

  async launch(agentId: string, task: string, harness: HarnessSpec, model: ModelConfig): Promise<AgentHandle> {
    const args = ["--mode", "json", "--print", "--no-session"];
    if (model.modelId) args.push("--model", model.modelId);
    args.push(task);

    const proc = spawn(harness.executablePath ?? "pi", args, {
      cwd: harness.workingDir,
      env: { ...process.env, ...harness.env },
      stdio: ["pipe", "pipe", "pipe"],
    });

    proc.stderr?.on("data", () => {});

    const handle = new GenericCliHandle(agentId, proc, new PiProtocol());
    // Pi print mode waits for stdin EOF when stdio is piped.
    // The task is passed as an argv prompt, so close stdin to let the process finish.
    proc.stdin?.end();

    return handle;
  }
}
