import * as readline from "readline";
import { randomUUID } from "crypto";
import { ClaudeCodeAdapter } from "@loom/harness-claude";
import type { SessionEvent } from "@loom/core";
import { makeLoomDeps } from "../deps.js";
import { printBanner, printEvent } from "../printer.js";

const RESET = "\x1b[0m";
const BOLD = "\x1b[1m";
const CYAN = "\x1b[36m";
const DIM = "\x1b[2m";

export async function cmdChat(task: string): Promise<void> {
  const { sessionStore } = await makeLoomDeps();
  const adapter = new ClaudeCodeAdapter();
  const sessionId = randomUUID();
  const agentId = randomUUID();

  await sessionStore.createSession(sessionId, task);

  printBanner("chat", task);
  console.log(`${DIM}Session: ${sessionId.slice(0, 8)}  ·  Ctrl+C to exit${RESET}\n`);

  const startEvent: SessionEvent = {
    type: "agent_started",
    agentId,
    harnessType: "claude-code",
    modelId: "claude-opus-4-6",
    timestamp: Date.now(),
  };
  await sessionStore.appendEvent(sessionId, startEvent);
  printEvent(startEvent);

  const handle = await adapter.launch(agentId, task, {
    type: "claude-code",
    workingDir: process.cwd(),
  });

  handle.onEvent(async (event: SessionEvent) => {
    await sessionStore.appendEvent(sessionId, event);
    printEvent(event);
  });

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: true,
  });

  process.on("SIGINT", () => {
    console.log(`\n\n${DIM}Goodbye. Session ${sessionId.slice(0, 8)} saved.${RESET}\n`);
    rl.close();
    void handle.kill();
    process.exit(0);
  });

  async function promptLoop(): Promise<void> {
    await handle.waitForIdle(300_000);

    rl.question(`\n${BOLD}${CYAN}you${RESET} `, async (input) => {
      const trimmed = input.trim();
      if (!trimmed) {
        void promptLoop();
        return;
      }

      const msgEvent: SessionEvent = {
        type: "user_message",
        content: trimmed,
        timestamp: Date.now(),
      };
      await sessionStore.appendEvent(sessionId, msgEvent);

      await handle.sendMessage(trimmed);
      void promptLoop();
    });
  }

  void promptLoop();
}
