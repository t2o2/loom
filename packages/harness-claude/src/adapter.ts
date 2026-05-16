import { spawn } from "child_process";
import { homedir, tmpdir } from "os";
import { join } from "path";
import { writeFileSync, mkdirSync } from "fs";
import { randomUUID } from "crypto";
import type { HarnessAdapter, HarnessSpec, ModelConfig, AgentHandle } from "@loom/core";
import { ClaudeAgentHandle } from "./handle.js";
import { startCallbackServer, type CallbackServer } from "./callback-server.js";

export class ClaudeCodeAdapter implements HarnessAdapter {
  readonly harnessType = "claude-code";

  private callbackServers = new Map<string, CallbackServer>();
  private handles = new Map<string, ClaudeAgentHandle>();

  async launch(agentId: string, task: string, harness: HarnessSpec, model: ModelConfig): Promise<AgentHandle> {
    const callbackServer = await startCallbackServer(() => this.handles.get(agentId));
    this.callbackServers.set(agentId, callbackServer);

    const mcpConfigPath = writeMcpConfig(agentId, callbackServer.port);
    const claudeArgs = buildClaudeArgs(model, mcpConfigPath);

    let executable: string;
    let args: string[];

    if (harness.dockerImage) {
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

    proc.stderr?.on("data", (_chunk: Buffer) => {});

    const handle = new ClaudeAgentHandle(agentId, proc);
    this.handles.set(agentId, handle);

    proc.on("close", () => {
      void callbackServer.close();
      this.callbackServers.delete(agentId);
      this.handles.delete(agentId);
    });

    const initialMsg = JSON.stringify({
      type: "user",
      message: { role: "user", content: task },
    });
    proc.stdin?.write(initialMsg + "\n");

    return handle;
  }
}

function writeMcpConfig(agentId: string, callbackPort: number): string {
  const dir = join(tmpdir(), "loom-mcp", agentId + "-" + randomUUID().slice(0, 8));
  mkdirSync(dir, { recursive: true });

  const config = {
    mcpServers: {
      loom: {
        command: "npx",
        args: ["@loom/mcp-callback"],
        env: {
          LOOM_CALLBACK_PORT: String(callbackPort),
        },
      },
    },
  };

  const configPath = join(dir, "mcp.json");
  writeFileSync(configPath, JSON.stringify(config));
  return configPath;
}

function buildClaudeArgs(model: ModelConfig, mcpConfigPath: string): string[] {
  const args = [
    "--print",
    "--output-format", "stream-json",
    "--input-format", "stream-json",
    "--no-session-persistence",
    "--model", model.modelId,
    "--mcp-config", mcpConfigPath,
  ];

  if (model.allowedTools?.length) {
    args.push("--allowed-tools", [...model.allowedTools, "mcp__loom__ask_orchestrator"].join(" "));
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
