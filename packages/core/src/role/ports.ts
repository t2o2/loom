import type { Role, CreateRole } from "./types.js";

export interface RoleStore {
  create(role: CreateRole): Promise<Role>;
  get(id: string): Promise<Role | null>;
  list(): Promise<Role[]>;
  update(id: string, patch: Partial<Omit<CreateRole, "id">>): Promise<Role>;
  delete(id: string): Promise<void>;
  seedDefaults(): Promise<void>;
}
