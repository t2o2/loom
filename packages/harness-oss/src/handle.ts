import type { ChildProcess } from "child_process";
import type { AgentHandle, AgentStatus, SessionEvent } from "@loom/core";
import type { AgentProtocol } from "./protocol.js";

export class GenericCliHandle implements AgentHandle {
  agentId: string;
  status: AgentStatus = "starting";

  private proc: ChildProcess;
  private protocol: AgentProtocol;
  private handlers: Array<(event: SessionEvent) => void> = [];
  private idleResolvers: Array<() => void> = [];
  private buffer = "";

  constructor(agentId: string, proc: ChildProcess, protocol: AgentProtocol) {
    this.agentId = agentId;
    this.proc = proc;
    this.protocol = protocol;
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
        if (!line.trim()) continue;
        if (this.status === "starting") this.status = "running";
        const result = this.protocol.processLine(this.agentId, line);
        for (const event of result.events) {
          this.emit(event);
        }
        if (result.isDone) {
          this.status = "idle";
          this.resolveIdle();
        }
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
    const encoded = this.protocol.encodeMessage
      ? this.protocol.encodeMessage(content)
      : content;
    await new Promise<void>((resolve, reject) => {
      this.proc.stdin?.write(encoded + "\n", (err) => {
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
      setTimeout(resolve, 3_000);
    });
  }

  waitForIdle(timeoutMs = 120_000): Promise<void> {
    if (this.status === "idle" || this.status === "completed") {
      return Promise.resolve();
    }
    const handle = this;
    return new Promise<void>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout>;
      let settled = false;

      const resetTimer = (): void => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          settled = true;
          cleanup();
          reject(new Error(`Agent ${handle.agentId} idle timeout after ${timeoutMs}ms`));
        }, timeoutMs);
      };

      // Reset the timer on every event — active agents should not time out
      const activityHandler = (): void => {
        if (settled) return;
        resetTimer();
      };
      handle.handlers.push(activityHandler);

      const cleanup = (): void => {
        clearTimeout(timer);
        const idx = handle.handlers.indexOf(activityHandler);
        if (idx !== -1) handle.handlers.splice(idx, 1);
      };

      resetTimer();

      handle.idleResolvers.push(() => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve();
      });
    });
  }
}
