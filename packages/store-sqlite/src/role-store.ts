import Database from "better-sqlite3";
import type { RoleStore, Role, CreateRole } from "@loom/core";
import { DEFAULT_ROLES } from "@loom/core";

interface RoleRow {
  id: string;
  name: string;
  system_prompt: string;
  allowed_tools: string | null;
  disallowed_tools: string | null;
  model_id: string | null;
  temperature: number | null;
  docker_image: string | null;
  created_at: number;
  updated_at: number;
}

function rowToRole(row: RoleRow): Role {
  return {
    id: row.id,
    name: row.name,
    systemPrompt: row.system_prompt,
    allowedTools: row.allowed_tools != null ? (JSON.parse(row.allowed_tools) as string[]) : undefined,
    disallowedTools: row.disallowed_tools != null ? (JSON.parse(row.disallowed_tools) as string[]) : undefined,
    modelId: row.model_id ?? undefined,
    temperature: row.temperature ?? undefined,
    dockerImage: row.docker_image ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class SqliteRoleStore implements RoleStore {
  private db: Database.Database;

  constructor(dbPath: string) {
    this.db = new Database(dbPath);
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS roles (
        id              TEXT PRIMARY KEY,
        name            TEXT NOT NULL,
        system_prompt   TEXT NOT NULL,
        allowed_tools   TEXT,
        disallowed_tools TEXT,
        model_id        TEXT,
        temperature     REAL,
        docker_image    TEXT,
        created_at      INTEGER NOT NULL,
        updated_at      INTEGER NOT NULL
      );
    `);

    // Add docker_image column to existing databases that predate this field
    try {
      this.db.exec(`ALTER TABLE roles ADD COLUMN docker_image TEXT;`);
    } catch {
      // Column already exists — safe to ignore
    }
  }

  async create(role: CreateRole): Promise<Role> {
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO roles
           (id, name, system_prompt, allowed_tools, disallowed_tools, model_id, temperature, docker_image, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        role.id,
        role.name,
        role.systemPrompt,
        role.allowedTools != null ? JSON.stringify(role.allowedTools) : null,
        role.disallowedTools != null ? JSON.stringify(role.disallowedTools) : null,
        role.modelId ?? null,
        role.temperature ?? null,
        role.dockerImage ?? null,
        now,
        now,
      );
    return { ...role, createdAt: now, updatedAt: now };
  }

  async get(id: string): Promise<Role | null> {
    const row = this.db
      .prepare<string, RoleRow>("SELECT * FROM roles WHERE id = ?")
      .get(id);
    return row ? rowToRole(row) : null;
  }

  async list(): Promise<Role[]> {
    const rows = this.db
      .prepare<[], RoleRow>("SELECT * FROM roles ORDER BY created_at ASC")
      .all();
    return rows.map(rowToRole);
  }

  async update(id: string, patch: Partial<Omit<CreateRole, "id">>): Promise<Role> {
    const existing = await this.get(id);
    if (!existing) throw new Error(`Role not found: ${id}`);

    const now = Date.now();
    const merged: Role = {
      ...existing,
      ...patch,
      id,
      updatedAt: now,
    };

    this.db
      .prepare(
        `UPDATE roles
         SET name = ?, system_prompt = ?, allowed_tools = ?, disallowed_tools = ?,
             model_id = ?, temperature = ?, docker_image = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        merged.name,
        merged.systemPrompt,
        merged.allowedTools != null ? JSON.stringify(merged.allowedTools) : null,
        merged.disallowedTools != null ? JSON.stringify(merged.disallowedTools) : null,
        merged.modelId ?? null,
        merged.temperature ?? null,
        merged.dockerImage ?? null,
        now,
        id,
      );

    return merged;
  }

  async delete(id: string): Promise<void> {
    this.db.prepare<string>("DELETE FROM roles WHERE id = ?").run(id);
  }

  async seedDefaults(): Promise<void> {
    const insert = this.db.prepare(
      `INSERT OR IGNORE INTO roles
         (id, name, system_prompt, allowed_tools, disallowed_tools, model_id, temperature, docker_image, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    const now = Date.now();
    this.db.transaction(() => {
      for (const role of DEFAULT_ROLES) {
        insert.run(
          role.id,
          role.name,
          role.systemPrompt,
          role.allowedTools != null ? JSON.stringify(role.allowedTools) : null,
          role.disallowedTools != null ? JSON.stringify(role.disallowedTools) : null,
          role.modelId,
          role.temperature ?? null,
          role.dockerImage ?? null,
          now,
          now,
        );
      }
    })();
  }

  close(): void {
    this.db.close();
  }
}
