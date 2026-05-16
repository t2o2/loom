import type { ContextEntry, ContextQuery } from "./types.js";

export interface ContextStore {
  store(entry: ContextEntry): Promise<void>;
  query(q: ContextQuery): Promise<ContextEntry[]>;
  delete(id: string): Promise<void>;
}
