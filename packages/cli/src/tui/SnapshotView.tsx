import React from "react";
import { Box, Text } from "ink";
import type { OrchestratorSnapshot, SessionEvent } from "@loom/core";

interface Props {
  snapshot: OrchestratorSnapshot | null;
  cmdInput: string;
  paused: boolean;
  wsStatus: string;
}

type EventWithAgentId = Extract<SessionEvent, { agentId: string }>;

function lastEventForAgent(events: SessionEvent[], agentId: string): string {
  const agentEvents = events.filter((e): e is EventWithAgentId => "agentId" in e && e.agentId === agentId);
  const last = agentEvents.at(-1);
  if (!last) return "-";
  switch (last.type) {
    case "tool_call": return `tool:${last.toolName}`;
    case "text_output": return "text_output";
    case "agent_completed": return `completed(${last.exitCode})`;
    case "error": return `error: ${last.message.slice(0, 25)}`;
    default: return last.type;
  }
}

const COL_ID = 24;
const COL_STATUS = 12;
const COL_MODEL = 22;
const COL_HARNESS = 12;
const COL_LAST = 30;

function pad(s: string, n: number): string {
  return s.length >= n ? s.slice(0, n - 1) + "…" : s.padEnd(n);
}

export function SnapshotView({ snapshot, cmdInput, paused, wsStatus }: Props): React.ReactElement {
  const header = `${pad("AGENT ID", COL_ID)}${pad("STATUS", COL_STATUS)}${pad("MODEL", COL_MODEL)}${pad("HARNESS", COL_HARNESS)}${pad("LAST EVENT", COL_LAST)}`;
  const divider = "─".repeat(COL_ID + COL_STATUS + COL_MODEL + COL_HARNESS + COL_LAST);

  return (
    <Box flexDirection="column" padding={1}>
      {/* Header bar */}
      <Box marginBottom={1}>
        <Text bold color="cyan">Loom Dashboard</Text>
        <Text> │ ws: </Text>
        <Text color={wsStatus === "connected" ? "green" : "red"}>{wsStatus}</Text>
        {paused && <Text color="yellow"> │ PAUSED</Text>}
      </Box>

      {/* Task */}
      {snapshot && (
        <Box marginBottom={1}>
          <Text bold>Task: </Text>
          <Text>{snapshot.task}</Text>
        </Box>
      )}

      {/* Orchestrator status */}
      {snapshot && (
        <Box marginBottom={1}>
          <Text dimColor>session: {snapshot.sessionId.slice(0, 8)}  iteration: {snapshot.iterationCount}</Text>
        </Box>
      )}

      {/* Agent table */}
      <Box flexDirection="column" marginBottom={1}>
        <Text bold dimColor>{header}</Text>
        <Text dimColor>{divider}</Text>
        {snapshot && snapshot.activeAgents.length > 0 ? (
          snapshot.activeAgents.map((agent) => {
            const lastEvt = lastEventForAgent(snapshot.recentEvents, agent.agentId);
            const statusColor = agent.status === "running" ? "green"
              : agent.status === "completed" ? "cyan"
              : agent.status === "error" ? "red"
              : "white";
            return (
              <Text key={agent.agentId}>
                {pad(agent.agentId, COL_ID)}
                <Text color={statusColor}>{pad(agent.status, COL_STATUS)}</Text>
                {pad(agent.modelId, COL_MODEL)}
                {pad(agent.harnessType, COL_HARNESS)}
                <Text dimColor>{pad(lastEvt, COL_LAST)}</Text>
              </Text>
            );
          })
        ) : (
          <Text dimColor>  no active agents</Text>
        )}
      </Box>

      {/* Command input */}
      <Box borderStyle="single" borderColor="gray" paddingX={1}>
        <Text dimColor>cmd› </Text>
        <Text>{cmdInput}</Text>
        <Text color="gray">█</Text>
      </Box>

      {/* Help */}
      <Box marginTop={1}>
        <Text dimColor>k &lt;id&gt; kill  m &lt;id&gt; &lt;msg&gt; send  p pause  r resume  q quit</Text>
      </Box>
    </Box>
  );
}
