#!/usr/bin/env node
import "dotenv/config";
import { cmdRun } from "./commands/run.js";
import { cmdList } from "./commands/list.js";
import { cmdResume } from "./commands/resume.js";
import { cmdChat } from "./commands/chat.js";
import { cmdProviders } from "./commands/providers.js";
import { cmdSend } from "./commands/send.js";
import { parseArgs } from "./parseArgs.js";

const HELP = `
Loom — multi-agent coding orchestrator

Usage:
  loom <task>              Run a one-shot task (orchestrated)
  loom chat <task>         Start an interactive chat session with an agent
  loom list                List past sessions
  loom resume <id>         Resume a past session (short ID prefix works)
  loom send <id> <msg>     Inject a user message into a running session
  loom providers           List available coding agents and their models
  loom help                Show this help

Flags:
  --ui, -u                 Open real-time web UI at http://localhost:4400
  --tui                    Open terminal UI dashboard (inline TUI)

Examples:
  loom "build a REST API for managing todos"
  loom --ui "build a REST API for managing todos"
  loom --ui
  loom --tui "build a REST API for managing todos"
  loom chat "help me debug this TypeScript project"
  loom list
  loom resume abc12345
  loom send abc12345 "Focus on error handling next"
`;

async function main(): Promise<void> {
  const { ui, tui, args } = parseArgs(process.argv.slice(2));
  const cmd = args[0];

  if (cmd === "help" || cmd === "--help" || cmd === "-h") {
    console.log(HELP);
    return;
  }

  if (!cmd && !ui && !tui) {
    console.log(HELP);
    return;
  }

  if (cmd === "list") {
    await cmdList();
    return;
  }

  if (cmd === "providers") {
    await cmdProviders();
    return;
  }

  if (cmd === "resume") {
    const id = args[1];
    if (!id) {
      console.error("Usage: loom resume <session-id>");
      process.exit(1);
    }
    await cmdResume(id);
    return;
  }

  if (cmd === "send") {
    const id = args[1];
    const message = args.slice(2).join(" ");
    if (!id || !message) {
      console.error('Usage: loom send <session-id> <message>');
      process.exit(1);
    }
    await cmdSend(id, message);
    return;
  }

  if (cmd === "chat") {
    const task = args.slice(1).join(" ");
    if (!task) {
      console.error("Usage: loom chat <task>");
      process.exit(1);
    }
    await cmdChat(task);
    return;
  }

  // Default: treat all remaining args as a task (may be empty when only --ui/--tui given)
  const task = args.join(" ");
  await cmdRun(task, { ui, tui });
}

main().catch((err: unknown) => {
  console.error("Error:", err);
  process.exit(1);
});
