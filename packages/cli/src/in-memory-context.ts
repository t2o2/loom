import type { ContextStore, ContextEntry, ContextQuery } from "@loom/core";

export class InMemoryContextStore implements ContextStore {
  private entries: ContextEntry[] = [];

  async store(entry: ContextEntry): Promise<void> {
    this.entries.push(entry);
  }

  async query(q: ContextQuery): Promise<ContextEntry[]> {
    let results = this.entries;

    if (q.sessionId) {
      results = results.filter((e) => e.sessionId === q.sessionId);
    }
    if (q.kind) {
      results = results.filter((e) => e.kind === q.kind);
    }

    return results.slice(0, q.limit ?? 5);
  }

  async delete(id: string): Promise<void> {
    this.entries = this.entries.filter((e) => e.id !== id);
  }
}
