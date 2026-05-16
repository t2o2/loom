import { spawn, type ChildProcess } from "child_process";
import type { AgentHandle, AgentStatus, SessionEvent } from "@loom/core";
import { parseClaudeEvent } from "./parser.js";

export class ClaudeAgentHandle implements AgentHandle {
  agentId: string;
  status: AgentStatus = "starting";

  private proc: ChildProcess;
  private handlers: Array<(event: SessionEvent) => void> = [];
  private idleResolvers: Array<() => void> = [];
  private buffer = "";

  constructor(agentId: string, proc: ChildProcess) {
    this.agentId = agentId;
    this.proc = proc;
    this.attachStdout();
    this.attachExit();
  }

  private attachStdout(): void {
    this.proc.stdout?.setEncoding("utf8");
    this.proc.stdout?.on("data", (chunk: string) => {
      this.buffer += chunk;
      const lines = this.buffer.split("\n");
      this.buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (line.trim()) this.processLine(line);
      }
    });
  }

  private attachExit(): void {
    this.proc.on("close", (code) => {
      if (this.status !== "completed" && this.status !== "error") {
        const event: SessionEvent = {
          type: "agent_completed",
          agentId: this.agentId,
          exitCode: code ?? 0,
          timestamp: Date.now(),
        };
        this.status = "completed";
        this.emit(event);
        this.resolveIdle();
      }
    });
  }

  private processLine(line: string): void {
    const result = parseClaudeEvent(this.agentId, line);

    if (result.sessionId && this.status === "starting") {
      this.status = "running";
    }

    for (const event of result.sessionEvents) {
      this.emit(event);
    }

    if (result.isDone) {
      this.status = "idle";
      this.resolveIdle();
    }
  }

  private emit(event: SessionEvent): void {
    for (const h of this.handlers) h(event);
  }

  private resolveIdle(): void {
    const resolvers = [...this.idleResolvers];
    this.idleResolvers = [];
    for (const r of resolvers) r();
  }

  onEvent(handler: (event: SessionEvent) => void): void {
    this.handlers.push(handler);
  }

  async sendMessage(content: string): Promise<void> {
    const msg = JSON.stringify({
      type: "user",
      message: { role: "user", content },
    });
    await new Promise<void>((resolve, reject) => {
      this.proc.stdin?.write(msg + "\n", (err) => {
        if (err) reject(err);
        else resolve();
      });
    });
    this.status = "running";
  }

  async kill(): Promise<void> {
    this.status = "completed";
    this.proc.stdin?.end();
    this.proc.kill("SIGTERM");
    await new Promise<void>((resolve) => {
      this.proc.on("close", resolve);
      setTimeout(resolve, 3000);
    });
  }

  waitForIdle(timeoutMs = 120_000): Promise<void> {
    if (this.status === "idle" || this.status === "completed") {
      return Promise.resolve();
    }
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Agent ${this.agentId} idle timeout after ${timeoutMs}ms`));
      }, timeoutMs);
      this.idleResolvers.push(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
}
