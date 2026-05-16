import type { SessionEvent } from "@loom/core";

const RESET = "\x1b[0m";
const DIM = "\x1b[2m";
const BOLD = "\x1b[1m";
const CYAN = "\x1b[36m";
const GREEN = "\x1b[32m";
const YELLOW = "\x1b[33m";
const RED = "\x1b[31m";
const BLUE = "\x1b[34m";
const MAGENTA = "\x1b[35m";

function ts(): string {
  return `${DIM}${new Date().toLocaleTimeString()}${RESET}`;
}

export function printEvent(event: SessionEvent): void {
  switch (event.type) {
    case "agent_started":
      console.log(`\n${ts()} ${BLUE}${BOLD}▶ agent started${RESET} ${DIM}[${event.agentId.slice(0, 8)}] ${event.harnessType}/${event.modelId}${RESET}`);
      break;

    case "text_output":
      process.stdout.write(event.content);
      break;

    case "tool_call":
      console.log(`\n${ts()} ${MAGENTA}⚙ ${event.toolName}${RESET} ${DIM}${JSON.stringify(event.toolInput).slice(0, 120)}${RESET}`);
      break;

    case "tool_result":
      if (event.isError) {
        console.log(`${ts()} ${RED}✗ ${event.toolName}${RESET} ${DIM}${event.output.slice(0, 120)}${RESET}`);
      }
      break;

    case "error":
      console.log(`\n${ts()} ${RED}${BOLD}✗ error${RESET} ${event.message}`);
      break;

    case "agent_completed":
      console.log(`\n${ts()} ${event.exitCode === 0 ? GREEN : RED}${BOLD}■ agent done${RESET} ${DIM}exit=${event.exitCode}${RESET}`);
      break;

    case "user_message":
      console.log(`\n${ts()} ${CYAN}${BOLD}you${RESET} ${event.content}`);
      break;
  }
}

export function printSessionSummary(sessions: Array<{ id: string; task: string; createdAt: number; events: unknown[] }>): void {
  if (sessions.length === 0) {
    console.log("No sessions yet.");
    return;
  }
  console.log(`\n${BOLD}Past sessions:${RESET}\n`);
  for (const s of sessions) {
    const date = new Date(s.createdAt).toLocaleString();
    console.log(`  ${CYAN}${s.id.slice(0, 8)}${RESET}  ${s.task.slice(0, 60).padEnd(60)}  ${DIM}${date} · ${s.events.length} events${RESET}`);
  }
  console.log(`\n${DIM}Resume with: loom resume <id>${RESET}\n`);
}

export function printBanner(mode: string, detail: string): void {
  console.log(`\n${BOLD}Loom${RESET} ${DIM}${mode}${RESET}  ${detail}\n`);
}

export function printFinished(summary: string): void {
  console.log(`\n${GREEN}${BOLD}✓ done${RESET}  ${summary}\n`);
}
