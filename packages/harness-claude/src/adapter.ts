import { spawn } from "child_process";
import { homedir } from "os";
import type { HarnessAdapter, HarnessSpec, ModelConfig, AgentHandle } from "@loom/core";
import { ClaudeAgentHandle } from "./handle.js";

export class ClaudeCodeAdapter implements HarnessAdapter {
  readonly harnessType = "claude-code";

  async launch(agentId: string, task: string, harness: HarnessSpec, model: ModelConfig): Promise<AgentHandle> {
    const claudeArgs = buildClaudeArgs(model);

    let executable: string;
    let args: string[];

    if (harness.dockerImage) {
      // Run the claude CLI inside a Docker container.
      // Mount the worktree as /workspace and the host's ~/.claude for OAuth auth.
      executable = "docker";
      args = [
        "run", "--rm", "-i",
        "--workdir", "/workspace",
        "-v", `${harness.workingDir}:/workspace`,
        "-v", `${homedir()}/.claude:/root/.claude:ro`,
        ...(harness.env ? Object.entries(harness.env).flatMap(([k, v]) => ["-e", `${k}=${v}`]) : []),
        harness.dockerImage,
        harness.executablePath ?? "claude",
        ...claudeArgs,
      ];
    } else {
      executable = harness.executablePath ?? "claude";
      args = claudeArgs;
    }

    const proc = spawn(executable, args, {
      cwd: harness.dockerImage ? undefined : harness.workingDir,
      env: harness.dockerImage ? process.env : { ...process.env, ...harness.env },
      stdio: ["pipe", "pipe", "pipe"],
    });

    proc.stderr?.on("data", (_chunk: Buffer) => {
      // stderr is noise (progress bars, etc); ignore in harness
    });

    const handle = new ClaudeAgentHandle(agentId, proc);

    const initialMsg = JSON.stringify({
      type: "user",
      message: { role: "user", content: task },
    });
    proc.stdin?.write(initialMsg + "\n");

    return handle;
  }
}

function buildClaudeArgs(model: ModelConfig): string[] {
  const args = [
    "--print",
    "--output-format", "stream-json",
    "--input-format", "stream-json",
    "--no-session-persistence",
    "--model", model.modelId,
  ];

  // allowedTools restricts the agent to a specific set — no skip-permissions.
  // disallowedTools blocks specific tools but otherwise grants full trust.
  // Neither: grant full permissions via --dangerously-skip-permissions.
  if (model.allowedTools?.length) {
    args.push("--allowed-tools", model.allowedTools.join(" "));
  } else if (model.disallowedTools?.length) {
    args.push("--disallowed-tools", model.disallowedTools.join(" "));
    args.push("--dangerously-skip-permissions");
  } else {
    args.push("--dangerously-skip-permissions");
  }

  if (model.systemPrompt) {
    args.push("--append-system-prompt", model.systemPrompt);
  }

  return args;
}
