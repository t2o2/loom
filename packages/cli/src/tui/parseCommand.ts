export type TuiCommand =
  | { type: "kill"; agentId: string }
  | { type: "message"; agentId: string; content: string }
  | { type: "pause" }
  | { type: "resume" }
  | { type: "quit" }
  | { type: "unknown"; input: string };

export function parseCommand(input: string): TuiCommand {
  const trimmed = input.trim();

  if (trimmed === "q") return { type: "quit" };
  if (trimmed === "p") return { type: "pause" };
  if (trimmed === "r") return { type: "resume" };

  const parts = trimmed.split(/\s+/);
  const verb = parts[0];

  if (verb === "k" && parts.length >= 2) {
    const agentId = parts[1];
    if (agentId) return { type: "kill", agentId };
  }

  if (verb === "m" && parts.length >= 3) {
    const agentId = parts[1];
    if (agentId) return { type: "message", agentId, content: parts.slice(2).join(" ") };
  }

  return { type: "unknown", input: trimmed };
}
