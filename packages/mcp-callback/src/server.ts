#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const CALLBACK_PORT = process.env["LOOM_CALLBACK_PORT"];
if (!CALLBACK_PORT) {
  process.stderr.write("LOOM_CALLBACK_PORT env var is required\n");
  process.exit(1);
}

const callbackUrl = `http://127.0.0.1:${CALLBACK_PORT}/question`;

const server = new McpServer({
  name: "loom",
  version: "0.0.1",
});

server.registerTool(
  "ask_orchestrator",
  {
    description: "Ask the orchestrator a question and wait for a reply. Use this when you need guidance, are uncertain about an approach, or want to confirm a decision before proceeding.",
    inputSchema: { question: z.string(), context: z.string().optional() },
  },
  async ({ question, context }) => {
    const resp = await fetch(callbackUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question, context }),
    });

    if (!resp.ok) {
      return {
        content: [{ type: "text" as const, text: `Callback server error: ${resp.status}` }],
        isError: true,
      };
    }

    const { answer } = (await resp.json()) as { answer: string };
    return { content: [{ type: "text" as const, text: answer }] };
  },
);

const transport = new StdioServerTransport();
await server.connect(transport);
