import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SqliteSessionStore } from "./store.js";
import type { SessionEvent } from "@loom/core";

let store: SqliteSessionStore;

beforeEach(() => {
  store = new SqliteSessionStore(":memory:");
});

afterEach(() => {
  store.close();
});

describe("createSession", () => {
  it("creates a session and returns it", async () => {
    const s = await store.createSession("s1", "build a REST API");
    expect(s.id).toBe("s1");
    expect(s.task).toBe("build a REST API");
    expect(s.events).toHaveLength(0);
  });

  it("persists across getSession", async () => {
    await store.createSession("s1", "task");
    const s = await store.getSession("s1");
    expect(s?.task).toBe("task");
  });

  it("returns the existing session when createSession is called with a duplicate id", async () => {
    await store.createSession("s1", "original task");
    await store.appendEvent("s1", { type: "user_message", content: "hello", timestamp: 1 });

    const duplicate = await store.createSession("s1", "new task");

    expect(duplicate.task).toBe("original task");
    expect(duplicate.events).toHaveLength(1);
  });
});

describe("appendEvent / getEvents", () => {
  it("appends and retrieves events in order", async () => {
    await store.createSession("s1", "task");

    const e1: SessionEvent = { type: "user_message", content: "hello", timestamp: 1 };
    const e2: SessionEvent = { type: "user_message", content: "world", timestamp: 2 };

    await store.appendEvent("s1", e1);
    await store.appendEvent("s1", e2);

    const events = await store.getEvents("s1");
    expect(events).toHaveLength(2);
    expect(events[0]).toEqual(e1);
    expect(events[1]).toEqual(e2);
  });
});

describe("forkSession", () => {
  it("forks all events", async () => {
    await store.createSession("s1", "task");
    await store.appendEvent("s1", { type: "user_message", content: "msg1", timestamp: 1 });
    await store.appendEvent("s1", { type: "user_message", content: "msg2", timestamp: 2 });

    const forked = await store.forkSession("s1", "s2");
    expect(forked.forkedFromId).toBe("s1");
    expect(forked.events).toHaveLength(2);
    expect(forked.forkedAtEventIndex).toBe(2);
  });

  it("forks up to event index", async () => {
    await store.createSession("s1", "task");
    await store.appendEvent("s1", { type: "user_message", content: "msg1", timestamp: 1 });
    await store.appendEvent("s1", { type: "user_message", content: "msg2", timestamp: 2 });

    const forked = await store.forkSession("s1", "s2", 1);
    expect(forked.events).toHaveLength(1);
    expect(forked.forkedAtEventIndex).toBe(1);
  });

  it("forked session is independent — new events don't pollute source", async () => {
    await store.createSession("s1", "task");
    await store.appendEvent("s1", { type: "user_message", content: "a", timestamp: 1 });

    await store.forkSession("s1", "s2");
    await store.appendEvent("s2", { type: "user_message", content: "b", timestamp: 2 });

    const sourceEvents = await store.getEvents("s1");
    expect(sourceEvents).toHaveLength(1);

    const forkEvents = await store.getEvents("s2");
    expect(forkEvents).toHaveLength(2);
  });

  it("throws if source session not found", async () => {
    await expect(store.forkSession("missing", "s2")).rejects.toThrow("Session not found");
  });
});

describe("listSessions", () => {
  it("returns all sessions", async () => {
    await store.createSession("s1", "task1");
    await store.createSession("s2", "task2");
    const sessions = await store.listSessions();
    expect(sessions).toHaveLength(2);
  });
});
