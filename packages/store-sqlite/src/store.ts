import Database from "better-sqlite3";
import type { SessionStore } from "@loom/core";
import type { Session, SessionEvent } from "@loom/core";

export class SqliteSessionStore implements SessionStore {
  private db: Database.Database;

  constructor(dbPath: string) {
    this.db = new Database(dbPath);
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        task TEXT NOT NULL,
        forked_from_id TEXT,
        forked_at_event_index INTEGER,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL REFERENCES sessions(id),
        event_json TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_events_session ON events(session_id);
    `);
  }

  async createSession(id: string, task: string): Promise<Session> {
    const now = Date.now();
    const result = this.db
      .prepare(
        "INSERT OR IGNORE INTO sessions (id, task, created_at) VALUES (?, ?, ?)",
      )
      .run(id, task, now);

    if (result.changes === 0) {
      const existing = await this.getSession(id);
      if (existing) return existing;
    }

    return { id, task, createdAt: now, events: [] };
  }

  async appendEvent(sessionId: string, event: SessionEvent): Promise<void> {
    this.db
      .prepare(
        "INSERT INTO events (session_id, event_json, created_at) VALUES (?, ?, ?)",
      )
      .run(sessionId, JSON.stringify(event), Date.now());
  }

  async getEvents(sessionId: string): Promise<SessionEvent[]> {
    const rows = this.db
      .prepare<string, { event_json: string }>(
        "SELECT event_json FROM events WHERE session_id = ? ORDER BY id ASC",
      )
      .all(sessionId);
    return rows.map((r) => JSON.parse(r.event_json) as SessionEvent);
  }

  async getSession(sessionId: string): Promise<Session | null> {
    const row = this.db
      .prepare<string, {
        id: string;
        task: string;
        forked_from_id: string | null;
        forked_at_event_index: number | null;
        created_at: number;
      }>("SELECT * FROM sessions WHERE id = ?")
      .get(sessionId);

    if (!row) return null;

    const events = await this.getEvents(sessionId);
    return {
      id: row.id,
      task: row.task,
      ...(row.forked_from_id != null && { forkedFromId: row.forked_from_id }),
      ...(row.forked_at_event_index != null && {
        forkedAtEventIndex: row.forked_at_event_index,
      }),
      createdAt: row.created_at,
      events,
    };
  }

  async listSessions(): Promise<Session[]> {
    const rows = this.db
      .prepare<[], { id: string }>("SELECT id FROM sessions ORDER BY created_at DESC")
      .all();
    const sessions: Session[] = [];
    for (const row of rows) {
      const s = await this.getSession(row.id);
      if (s) sessions.push(s);
    }
    return sessions;
  }

  async forkSession(
    sourceId: string,
    newId: string,
    upToEventIndex?: number,
  ): Promise<Session> {
    const source = await this.getSession(sourceId);
    if (!source) throw new Error(`Session not found: ${sourceId}`);

    const now = Date.now();
    const eventsToFork =
      upToEventIndex !== undefined
        ? source.events.slice(0, upToEventIndex)
        : source.events;

    this.db.transaction(() => {
      this.db
        .prepare(
          "INSERT INTO sessions (id, task, forked_from_id, forked_at_event_index, created_at) VALUES (?, ?, ?, ?, ?)",
        )
        .run(
          newId,
          source.task,
          sourceId,
          upToEventIndex ?? source.events.length,
          now,
        );

      const insertEvent = this.db.prepare(
        "INSERT INTO events (session_id, event_json, created_at) VALUES (?, ?, ?)",
      );
      for (const event of eventsToFork) {
        insertEvent.run(newId, JSON.stringify(event), now);
      }
    })();

    return {
      id: newId,
      task: source.task,
      forkedFromId: sourceId,
      forkedAtEventIndex: upToEventIndex ?? source.events.length,
      createdAt: now,
      events: eventsToFork,
    };
  }

  close(): void {
    this.db.close();
  }
}
