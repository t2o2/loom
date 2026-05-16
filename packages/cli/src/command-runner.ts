import { spawn } from "child_process";
import type { CommandRunner } from "@loom/core";

export class ProcessCommandRunner implements CommandRunner {
  async run(command: string, cwd: string, timeoutMs: number): Promise<{ exitCode: number; output: string }> {
    return new Promise((resolve, reject) => {
      const [cmd, ...args] = command.split(" ");
      if (!cmd) return reject(new Error("Empty command"));

      const proc = spawn(cmd, args, { cwd, shell: true, stdio: ["ignore", "pipe", "pipe"] });
      let output = "";

      proc.stdout.setEncoding("utf8");
      proc.stdout.on("data", (chunk: string) => { output += chunk; });
      proc.stderr.setEncoding("utf8");
      proc.stderr.on("data", (chunk: string) => { output += chunk; });

      const timer = setTimeout(() => {
        proc.kill();
        resolve({ exitCode: 124, output: output + `\n[timed out after ${timeoutMs}ms]` });
      }, timeoutMs);

      proc.on("close", (code) => {
        clearTimeout(timer);
        resolve({ exitCode: code ?? 1, output });
      });

      proc.on("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
  }
}
