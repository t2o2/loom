import React from "react";
import { describe, expect, it } from "vitest";
import { render } from "ink-testing-library";
import { SnapshotView } from "./SnapshotView.js";
import type { OrchestratorSnapshot } from "@loom/core";

const baseSnapshot: OrchestratorSnapshot = {
  sessionId: "abc12345-dead-beef-0000-000000000000",
  task: "build a REST API",
  iterationCount: 3,
  activeAgents: [
    {
      agentId: "agent-1",
      status: "running",
      modelId: "claude-sonnet-4-6",
      harnessType: "claude",
      task: "implement endpoints",
    },
  ],
  recentEvents: [
    {
      type: "tool_call",
      agentId: "agent-1",
      toolName: "read_file",
      toolInput: {},
      timestamp: 1000,
    },
  ],
};

describe("SnapshotView", () => {
  it("renders task description", () => {
    const { lastFrame } = render(
      <SnapshotView snapshot={baseSnapshot} cmdInput="" paused={false} wsStatus="connected" />,
    );
    expect(lastFrame()).toContain("build a REST API");
  });

  it("renders agent row with id and status", () => {
    const { lastFrame } = render(
      <SnapshotView snapshot={baseSnapshot} cmdInput="" paused={false} wsStatus="connected" />,
    );
    expect(lastFrame()).toContain("agent-1");
    expect(lastFrame()).toContain("running");
  });

  it("renders last event for agent", () => {
    const { lastFrame } = render(
      <SnapshotView snapshot={baseSnapshot} cmdInput="" paused={false} wsStatus="connected" />,
    );
    expect(lastFrame()).toContain("tool:read_file");
  });

  it("renders no active agents message when list is empty", () => {
    const empty: OrchestratorSnapshot = { ...baseSnapshot, activeAgents: [] };
    const { lastFrame } = render(
      <SnapshotView snapshot={empty} cmdInput="" paused={false} wsStatus="connected" />,
    );
    expect(lastFrame()).toContain("no active agents");
  });

  it("shows PAUSED indicator when paused", () => {
    const { lastFrame } = render(
      <SnapshotView snapshot={baseSnapshot} cmdInput="" paused={true} wsStatus="connected" />,
    );
    expect(lastFrame()).toContain("PAUSED");
  });

  it("reflects current command input", () => {
    const { lastFrame } = render(
      <SnapshotView snapshot={null} cmdInput="k agent-1" paused={false} wsStatus="connecting..." />,
    );
    expect(lastFrame()).toContain("k agent-1");
  });

  it("renders null snapshot gracefully", () => {
    const { lastFrame } = render(
      <SnapshotView snapshot={null} cmdInput="" paused={false} wsStatus="connecting..." />,
    );
    expect(lastFrame()).toContain("Loom Dashboard");
  });
});
