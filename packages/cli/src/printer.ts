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

function short(agentId: string): string {
  return agentId.slice(0, 6);
}

// Track whether each agent's output stream is at the start of a new line,
// so we can insert a "[agentId] " prefix at the right position.
const agentLineState = new Map<string, boolean>();

function summarizeToolInput(toolName: string, input: Record<string, unknown>): string {
  switch (toolName) {
    case "Bash": return String(input.command ?? "").slice(0, 100);
    case "Read": return String(input.file_path ?? "").slice(0, 100);
    case "Write": return String(input.file_path ?? "").slice(0, 100);
    case "Edit": return String(input.file_path ?? "").slice(0, 100);
    case "Grep": return `${input.pattern} ${input.path ? `in ${input.path}` : ""}`.trim().slice(0, 100);
    case "Glob": return String(input.pattern ?? "").slice(0, 100);
    default: return JSON.stringify(input).slice(0, 100);
  }
}

export function printEvent(event: SessionEvent): void {
  switch (event.type) {
    case "agent_started":
      console.log(`\n${ts()} ${BLUE}${BOLD}▶ agent started${RESET}  ${DIM}[${event.agentId.slice(0, 8)}] ${event.harnessType}/${event.modelId}${RESET}`);
      break;

    case "text_output": {
      if (!event.content) break;
      // System messages print without a prefix
      if (event.agentId === "system") {
        process.stdout.write(`${DIM}${event.content}${RESET}`);
        break;
      }
      const prefix = `${DIM}[${short(event.agentId)}] ${RESET}`;
      let atStart = agentLineState.get(event.agentId) ?? true;
      let out = "";
      for (const ch of event.content) {
        if (atStart && ch !== "\n") {
          out += prefix;
          atStart = false;
        }
        out += ch;
        if (ch === "\n") atStart = true;
      }
      agentLineState.set(event.agentId, atStart);
      process.stdout.write(out);
      break;
    }

    case "tool_call": {
      const summary = summarizeToolInput(event.toolName, event.toolInput);
      const atLineStart = agentLineState.get(event.agentId) ?? true;
      const prefix = atLineStart ? "" : "\n";
      process.stdout.write(`${prefix}${ts()} ${DIM}[${short(event.agentId)}]${RESET} ${MAGENTA}⚙ ${event.toolName}${RESET}  ${DIM}${summary}${RESET}\n`);
      agentLineState.set(event.agentId, true);
      break;
    }

    case "tool_result":
      if (event.isError) {
        console.log(`${ts()} ${DIM}[${short(event.agentId)}]${RESET} ${RED}✗ ${event.toolName}${RESET}  ${DIM}${event.output.slice(0, 200)}${RESET}`);
        agentLineState.set(event.agentId, true);
      }
      break;

    case "error":
      console.log(`\n${ts()} ${event.agentId ? `${DIM}[${short(event.agentId)}]${RESET} ` : ""}${RED}${BOLD}✗ error${RESET}  ${event.message}`);
      break;

    case "agent_completed":
      console.log(`\n${ts()} ${DIM}[${short(event.agentId)}]${RESET} ${event.exitCode === 0 ? GREEN : RED}${BOLD}■ agent done${RESET}  ${DIM}exit=${event.exitCode}${RESET}`);
      agentLineState.delete(event.agentId);
      break;

    case "agent_result": {
      const icon = event.exitCode === 0 ? `${GREEN}✓${RESET}` : `${RED}✗${RESET}`;
      console.log(`\n${ts()} ${DIM}[${event.agentId.slice(0, 8)}]${RESET} ${icon} ${BOLD}agent result${RESET}  ${DIM}${event.summary.slice(0, 200)}${RESET}`);
      break;
    }

    case "user_message":
      console.log(`\n${ts()} ${CYAN}${BOLD}you${RESET}  ${event.content}`);
      break;

    case "orchestrator_status": {
      switch (event.status) {
        case "thinking":
          console.log(`\n${ts()} ${DIM}◈ ${event.message}${RESET}`);
          break;
        case "waiting":
          console.log(`${ts()} ${YELLOW}⏳ waiting${RESET}  ${DIM}${event.agentId ?? ""}${RESET}`);
          break;
        case "merging":
          console.log(`${ts()} ${BLUE}⎇  merging${RESET}  ${DIM}${event.agentId ?? ""}${RESET}`);
          break;
        case "killed":
          console.log(`${ts()} ${YELLOW}✕ killed${RESET}  ${DIM}${event.agentId ? `[${short(event.agentId)}] ` : ""}${event.message}${RESET}`);
          break;
        case "finish":
          console.log(`${ts()} ${GREEN}◆ finish${RESET}  ${DIM}${event.message}${RESET}`);
          break;
        default:
          console.log(`${ts()} ${DIM}→ ${event.message}${RESET}`);
      }
      break;
    }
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
