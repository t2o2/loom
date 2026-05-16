import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { CreateRole } from "@loom/core";
import { SqliteRoleStore } from "./role-store.js";

const FIXTURE_ROLES: CreateRole[] = [
  { id: "implementer", name: "Implementer", systemPrompt: "Implement code." },
  { id: "reviewer", name: "Reviewer", systemPrompt: "Review code.", allowedTools: ["Read"] },
  { id: "planner", name: "Planner", systemPrompt: "Plan tasks.", allowedTools: ["Read"] },
  { id: "researcher", name: "Researcher", systemPrompt: "Research code." },
];

let store: SqliteRoleStore;

beforeEach(() => {
  store = new SqliteRoleStore(":memory:");
});

afterEach(() => {
  store.close();
});

describe("seedDefaults", () => {
  it("inserts provided roles", async () => {
    await store.seedDefaults(FIXTURE_ROLES);
    const roles = await store.list();
    expect(roles).toHaveLength(4);
  });

  it("is idempotent — calling twice does not duplicate", async () => {
    await store.seedDefaults(FIXTURE_ROLES);
    await store.seedDefaults(FIXTURE_ROLES);
    const roles = await store.list();
    expect(roles).toHaveLength(4);
  });

  it("seeds expected role ids", async () => {
    await store.seedDefaults(FIXTURE_ROLES);
    const ids = (await store.list()).map((r) => r.id);
    expect(ids).toContain("implementer");
    expect(ids).toContain("reviewer");
    expect(ids).toContain("planner");
    expect(ids).toContain("researcher");
  });

  it("seeds roles without hard-coded modelId", async () => {
    await store.seedDefaults(FIXTURE_ROLES);
    const implementer = await store.get("implementer");
    const reviewer = await store.get("reviewer");
    expect(implementer?.modelId).toBeUndefined();
    expect(reviewer?.modelId).toBeUndefined();
  });
});

describe("create and get", () => {
  it("creates a role and retrieves it by id", async () => {
    const role = await store.create({
      id: "custom",
      name: "Custom Role",
      systemPrompt: "You are a custom agent.",
      modelId: "claude-sonnet-4-6",
    });

    expect(role.id).toBe("custom");
    expect(role.name).toBe("Custom Role");
    expect(role.createdAt).toBeGreaterThan(0);

    const fetched = await store.get("custom");
    expect(fetched?.name).toBe("Custom Role");
  });

  it("returns null for unknown id", async () => {
    const role = await store.get("nonexistent");
    expect(role).toBeNull();
  });
});

describe("update", () => {
  it("updates systemPrompt and bumps updatedAt", async () => {
    const original = await store.create({
      id: "r1",
      name: "R1",
      systemPrompt: "original prompt",
      modelId: "claude-sonnet-4-6",
    });

    await new Promise((r) => setTimeout(r, 10));
    const updated = await store.update("r1", { systemPrompt: "new prompt" });

    expect(updated.systemPrompt).toBe("new prompt");
    expect(updated.updatedAt).toBeGreaterThan(original.updatedAt);
  });

  it("throws when updating non-existent role", async () => {
    await expect(store.update("missing", { name: "x" })).rejects.toThrow("Role not found");
  });
});

describe("delete", () => {
  it("removes the role", async () => {
    await store.create({ id: "temp", name: "Temp", systemPrompt: "s", modelId: "m" });
    await store.delete("temp");
    expect(await store.get("temp")).toBeNull();
  });
});

describe("allowedTools / disallowedTools round-trip", () => {
  it("stores and retrieves tool arrays correctly", async () => {
    await store.create({
      id: "limited",
      name: "Limited",
      systemPrompt: "read only",
      modelId: "claude-sonnet-4-6",
      allowedTools: ["Read", "Glob", "Grep"],
      disallowedTools: ["Bash", "Edit"],
    });

    const r = await store.get("limited");
    expect(r?.allowedTools).toEqual(["Read", "Glob", "Grep"]);
    expect(r?.disallowedTools).toEqual(["Bash", "Edit"]);
  });

  it("stores null tool lists as undefined", async () => {
    await store.create({
      id: "full",
      name: "Full Access",
      systemPrompt: "all tools",
      modelId: "claude-opus-4-6",
    });
    const r = await store.get("full");
    expect(r?.allowedTools).toBeUndefined();
    expect(r?.disallowedTools).toBeUndefined();
  });
});

describe("dockerImage", () => {
  it("stores and retrieves dockerImage", async () => {
    await store.create({
      id: "containerized",
      name: "Containerized",
      systemPrompt: "runs in docker",
      modelId: "claude-sonnet-4-6",
      dockerImage: "my-image:latest",
    });
    const r = await store.get("containerized");
    expect(r?.dockerImage).toBe("my-image:latest");
  });

  it("returns undefined dockerImage when not set", async () => {
    await store.create({
      id: "bare",
      name: "Bare",
      systemPrompt: "no docker",
      modelId: "claude-sonnet-4-6",
    });
    const r = await store.get("bare");
    expect(r?.dockerImage).toBeUndefined();
  });
});
