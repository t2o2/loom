import type { Session, SessionEvent } from "./types.js";

export interface SessionStore {
  createSession(id: string, task: string): Promise<Session>;
  appendEvent(sessionId: string, event: SessionEvent): Promise<void>;
  getEvents(sessionId: string): Promise<SessionEvent[]>;
  getSession(sessionId: string): Promise<Session | null>;
  listSessions(): Promise<Session[]>;
  forkSession(sourceId: string, newId: string, upToEventIndex?: number): Promise<Session>;
}
