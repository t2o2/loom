import * as lancedb from "@lancedb/lancedb";
import type { ContextStore, ContextEntry, ContextQuery } from "@loom/core";
import { localEmbedding } from "./embed.js";

export type EmbedFn = (text: string) => Promise<number[]>;

interface LanceRow {
  id: string;
  session_id: string;
  kind: string;
  content: string;
  created_at: number;
  vector: number[];
}

// TODO: infer dimension from first embedding to support non-768-dim models
const EMBEDDING_DIM = 768;

export async function simpleEmbedding(text: string): Promise<number[]> {
  const vec = new Array<number>(EMBEDDING_DIM).fill(0);
  const bytes = Buffer.from(text.toLowerCase(), "utf8");
  for (let i = 0; i < bytes.length; i++) {
    vec[i % EMBEDDING_DIM] = ((vec[i % EMBEDDING_DIM] ?? 0) + (bytes[i] ?? 0)) / 128;
  }
  const magnitude = Math.sqrt(vec.reduce((s, v) => s + v * v, 0)) || 1;
  return vec.map((v) => v / magnitude);
}

function escapeSql(s: string): string {
  return s.replace(/'/g, "''");
}

export class LanceContextStore implements ContextStore {
  private db: lancedb.Connection | null = null;
  private table: lancedb.Table | null = null;
  private readonly dbPath: string;
  private readonly embed: EmbedFn;

  constructor(dbPath: string, embed: EmbedFn = localEmbedding) {
    this.dbPath = dbPath;
    this.embed = embed;
  }

  private async getTable(): Promise<lancedb.Table> {
    if (this.table) return this.table;

    this.db = await lancedb.connect(this.dbPath);

    const existing = await this.db.tableNames();
    if (existing.includes("context")) {
      this.table = await this.db.openTable("context");
    } else {
      this.table = await this.db.createTable("context", [
        {
          id: "init",
          session_id: "",
          kind: "note",
          content: "",
          created_at: 0,
          vector: new Array<number>(EMBEDDING_DIM).fill(0),
        } satisfies LanceRow,
      ]);
      await this.table.delete('id = "init"');
    }

    return this.table;
  }

  async store(entry: ContextEntry): Promise<void> {
    const table = await this.getTable();
    const row: LanceRow & Record<string, unknown> = {
      id: entry.id,
      session_id: entry.sessionId,
      kind: entry.kind,
      content: entry.content,
      created_at: entry.createdAt,
      vector: await this.embed(entry.content),
    };
    await table.add([row]);
  }

  async query(q: ContextQuery): Promise<ContextEntry[]> {
    const table = await this.getTable();
    const queryVec = await this.embed(q.text);

    let query = table.vectorSearch(queryVec).limit(q.limit ?? 5);

    if (q.sessionId) {
      query = query.where(`session_id = '${escapeSql(q.sessionId)}'`);
    }
    if (q.kind) {
      query = query.where(`kind = '${escapeSql(q.kind)}'`);
    }

    const rows = (await query.toArray()) as LanceRow[];
    return rows.map((r) => ({
      id: r.id,
      sessionId: r.session_id,
      kind: r.kind as ContextEntry["kind"],
      content: r.content,
      createdAt: r.created_at,
    }));
  }

  async delete(id: string): Promise<void> {
    const table = await this.getTable();
    await table.delete(`id = '${escapeSql(id)}'`);
  }
}
