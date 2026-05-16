import { createServer, type Server } from "http";
import type { ClaudeAgentHandle } from "./handle.js";

export interface CallbackServer {
  port: number;
  close(): Promise<void>;
}

export async function startCallbackServer(
  getHandle: () => ClaudeAgentHandle | undefined,
): Promise<CallbackServer> {
  const server = createServer((req, res) => {
    if (req.method !== "POST" || req.url !== "/question") {
      res.writeHead(404);
      res.end();
      return;
    }

    let body = "";
    req.on("data", (chunk: Buffer) => { body += chunk.toString(); });
    req.on("end", () => {
      void handleQuestion(body, getHandle, res);
    });
  });

  const port = await listen(server);
  return {
    port,
    async close() {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

async function handleQuestion(
  body: string,
  getHandle: () => ClaudeAgentHandle | undefined,
  res: import("http").ServerResponse,
): Promise<void> {
  const handle = getHandle();
  if (!handle) {
    res.writeHead(503);
    res.end(JSON.stringify({ error: "agent not found" }));
    return;
  }

  const replyPromise = handle.getReply();
  if (!replyPromise) {
    res.writeHead(409);
    res.end(JSON.stringify({ error: "agent not in waiting state" }));
    return;
  }

  const answer = await replyPromise;
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ answer }));
}

function listen(server: Server): Promise<number> {
  return new Promise((resolve, reject) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (addr && typeof addr === "object") {
        resolve(addr.port);
      } else {
        reject(new Error("Failed to bind callback server"));
      }
    });
    server.on("error", reject);
  });
}
