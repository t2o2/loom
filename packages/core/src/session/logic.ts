import type { Session, SessionEvent } from "./types.js";

export function createSession(id: string, task: string, now = Date.now()): Session {
  return { id, task, createdAt: now, events: [] };
}

export function appendEvent(session: Session, event: SessionEvent): Session {
  return { ...session, events: [...session.events, event] };
}

export function forkSession(
  source: Session,
  newId: string,
  upToEventIndex?: number,
  now = Date.now(),
): Session {
  const events =
    upToEventIndex !== undefined
      ? source.events.slice(0, upToEventIndex)
      : [...source.events];

  return {
    id: newId,
    task: source.task,
    forkedFromId: source.id,
    forkedAtEventIndex: upToEventIndex ?? source.events.length,
    createdAt: now,
    events,
  };
}

export function assembleContextPrompt(session: Session): string {
  const lines: string[] = [`Task: ${session.task}`, "", "Prior work:"];

  for (const event of session.events) {
    switch (event.type) {
      case "user_message":
        lines.push(`User: ${event.content}`);
        break;
      case "text_output":
        lines.push(`Agent: ${event.content}`);
        break;
      case "tool_call":
        lines.push(`Tool call: ${event.toolName}(${JSON.stringify(event.toolInput)})`);
        break;
      case "tool_result":
        lines.push(`Tool result [${event.toolName}]: ${event.output}`);
        break;
      case "error":
        lines.push(`Error: ${event.message}`);
        break;
      case "agent_completed":
        lines.push(`Agent completed with exit code ${event.exitCode}`);
        break;
      case "agent_started":
        lines.push(`Agent started: ${event.harnessType} / ${event.modelId}`);
        break;
    }
  }

  return lines.join("\n");
}
