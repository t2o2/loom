import { spawn } from "child_process";
import type { HarnessAdapter, HarnessSpec, ModelConfig, AgentHandle } from "@loom/core";
import { GenericCliHandle } from "./handle.js";
import { OpenCodeProtocol } from "./protocol-opencode.js";

export class OpenCodeAdapter implements HarnessAdapter {
  readonly harnessType = "opencode";

  async launch(agentId: string, task: string, harness: HarnessSpec, model: ModelConfig): Promise<AgentHandle> {
    const args = ["run", "--format", "json"];
    if (model.modelId) args.push("--model", model.modelId);
    args.push(task);

    const proc = spawn(harness.executablePath ?? "opencode", args, {
      cwd: harness.workingDir,
      env: { ...process.env, ...harness.env },
      stdio: ["pipe", "pipe", "pipe"],
    });

    proc.stderr?.on("data", () => {});

    return new GenericCliHandle(agentId, proc, new OpenCodeProtocol());
  }
}
