import { createServer, IncomingMessage, ServerResponse } from "http";
import { readFile } from "fs/promises";
import { join, extname, resolve } from "path";
import { WebSocketServer, WebSocket } from "ws";
import type { OrchestratorSnapshot, SessionEvent, OrchestratorTool } from "@loom/core";

const MIME: Record<string, string> = {
  ".html": "text/html",
  ".js": "application/javascript",
  ".mjs": "application/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".png": "image/png",
  ".woff2": "font/woff2",
};

export class LoomWsServer {
  private server: ReturnType<typeof createServer>;
  private wss: WebSocketServer;
  private queue: OrchestratorTool[] = [];
  private userMessageQueue: Array<{ sessionId: string; content: string }> = [];
  private newTaskQueue: string[] = [];
  private paused = false;

  constructor(
    private readonly port: number,
    private readonly staticDir: string,
  ) {
    this.server = createServer(this.serveHttp.bind(this));
    this.wss = new WebSocketServer({ server: this.server });
    this.wss.on("connection", this.onConnection.bind(this));
  }

  start(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.server.once("error", reject);
      this.server.listen(this.port, "127.0.0.1", () => resolve());
    });
  }

  close(): void {
    this.wss.close();
    this.server.close();
  }

  drainCommands(): OrchestratorTool[] {
    const cmds = this.queue;
    this.queue = [];
    return cmds;
  }

  drainUserMessages(): Array<{ sessionId: string; content: string }> {
    const msgs = this.userMessageQueue;
    this.userMessageQueue = [];
    return msgs;
  }

  drainNewTasks(): string[] {
    const tasks = this.newTaskQueue;
    this.newTaskQueue = [];
    return tasks;
  }

  isPaused(): boolean {
    return this.paused;
  }

  broadcastSnapshot(snapshot: OrchestratorSnapshot): void {
    this.send({ type: "snapshot", snapshot });
  }

  broadcastEvent(event: SessionEvent): void {
    this.send({ type: "event", event });
  }

  broadcastReady(): void {
    this.send({ type: "ready" });
  }

  private send(msg: object): void {
    const data = JSON.stringify(msg);
    for (const client of this.wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(data);
      }
    }
  }

  private onConnection(ws: WebSocket): void {
    ws.on("message", (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as Record<string, unknown>;
        if (msg["type"] === "send_message" && typeof msg["agentId"] === "string" && typeof msg["content"] === "string") {
          this.queue.push({ tool: "send_message", agentId: msg["agentId"], content: msg["content"] });
        } else if (msg["type"] === "kill_agent" && typeof msg["agentId"] === "string") {
          this.queue.push({ tool: "kill_agent", agentId: msg["agentId"] });
        } else if (msg["type"] === "pause") {
          this.paused = true;
        } else if (msg["type"] === "resume") {
          this.paused = false;
        } else if (msg["type"] === "user_message" && typeof msg["sessionId"] === "string" && typeof msg["content"] === "string") {
          this.userMessageQueue.push({ sessionId: msg["sessionId"], content: msg["content"] });
        } else if (msg["type"] === "new_task" && typeof msg["content"] === "string") {
          this.newTaskQueue.push(msg["content"] as string);
        }
      } catch {
        // ignore malformed
      }
    });
  }

  private async serveHttp(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const rawPath = req.url?.split("?")[0] ?? "/";
    const urlPath = rawPath === "/" ? "/index.html" : rawPath;
    const filePath = resolve(join(this.staticDir, urlPath));

    if (!filePath.startsWith(resolve(this.staticDir) + "/") && filePath !== resolve(this.staticDir)) {
      res.writeHead(403);
      res.end("Forbidden");
      return;
    }

    try {
      const content = await readFile(filePath);
      const mime = MIME[extname(filePath)] ?? "application/octet-stream";
      res.writeHead(200, { "Content-Type": mime });
      res.end(content);
    } catch {
      try {
        const html = await readFile(join(this.staticDir, "index.html"));
        res.writeHead(200, { "Content-Type": "text/html" });
        res.end(html);
      } catch {
        res.writeHead(404);
        res.end("Not found");
      }
    }
  }
}
