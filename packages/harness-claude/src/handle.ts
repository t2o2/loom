import type { ChildProcess } from "child_process";
import type { AgentHandle, AgentStatus, SessionEvent } from "@loom/core";
import { parseClaudeEvent } from "./parser.js";

const CALLBACK_TOOL_NAME = "mcp__loom__ask_orchestrator";

export class ClaudeAgentHandle implements AgentHandle {
  agentId: string;
  status: AgentStatus = "starting";

  private proc: ChildProcess;
  private handlers: Array<(event: SessionEvent) => void> = [];
  private idleResolvers: Array<() => void> = [];
  private buffer = "";
  private pendingReplyResolve: ((answer: string) => void) | null = null;
  private bufferedReply: string | null = null;

  constructor(agentId: string, proc: ChildProcess) {
    this.agentId = agentId;
    this.proc = proc;
    this.attachStdout();
    this.attachExit();
  }

  getReply(): Promise<string> | null {
    if (this.bufferedReply !== null) {
      const answer = this.bufferedReply;
      this.bufferedReply = null;
      return Promise.resolve(answer);
    }

    if (this.status !== "waiting" || !this.pendingReplyResolve) return null;

    return new Promise<string>((resolve) => {
      const original = this.pendingReplyResolve!;
      this.pendingReplyResolve = (answer: string) => {
        original(answer);
        resolve(answer);
      };
    });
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

      if (event.type === "tool_call" && event.toolName === CALLBACK_TOOL_NAME) {
        this.enterWaiting(event.toolInput as { question: string; context?: string });
      }
    }

    if (result.isDone) {
      this.status = "idle";
      this.resolveIdle();
    }
  }

  private enterWaiting(input: { question: string; context?: string }): void {
    this.status = "waiting";
    this.pendingReplyResolve = null;
    this.bufferedReply = null;

    const replyPromise = new Promise<string>((resolve) => {
      this.pendingReplyResolve = resolve;
    });
    // Keep the promise alive — the HTTP callback server will await getReply()
    void replyPromise;

    const questionEvent: SessionEvent = {
      type: "agent_question",
      agentId: this.agentId,
      question: input.question,
      context: input.context,
      timestamp: Date.now(),
    };
    this.emit(questionEvent);
    this.resolveIdle();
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
    if (this.status === "waiting") {
      this.bufferedReply = content;
      if (this.pendingReplyResolve) {
        this.pendingReplyResolve(content);
        this.pendingReplyResolve = null;
      }
      this.status = "running";
      return;
    }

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
    if (this.status === "idle" || this.status === "completed" || this.status === "waiting") {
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
