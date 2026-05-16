import React, { useState, useEffect, useRef } from "react";
import { useInput, useApp } from "ink";
import { WebSocket } from "ws";
import type { OrchestratorSnapshot } from "@loom/core";
import { SnapshotView } from "./SnapshotView.js";
import { parseCommand } from "./parseCommand.js";

interface Props {
  wsUrl: string;
}

export function App({ wsUrl }: Props): React.ReactElement {
  const { exit } = useApp();
  const [snapshot, setSnapshot] = useState<OrchestratorSnapshot | null>(null);
  const [cmdInput, setCmdInput] = useState("");
  const [wsStatus, setWsStatus] = useState("connecting...");
  const [paused, setPaused] = useState(false);
  const wsRef = useRef<InstanceType<typeof WebSocket> | null>(null);
  // Use a ref so the useInput callback always sees the latest cmdInput
  const cmdInputRef = useRef("");

  useEffect(() => {
    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    ws.on("open", () => setWsStatus("connected"));
    ws.on("close", () => setWsStatus("disconnected"));
    ws.on("error", (err: Error) => setWsStatus(`error: ${err.message}`));
    ws.on("message", (raw: Buffer | string) => {
      try {
        const msg = JSON.parse(raw.toString()) as { type: string; snapshot?: OrchestratorSnapshot };
        if (msg.type === "snapshot" && msg.snapshot) {
          setSnapshot(msg.snapshot);
        }
      } catch {
        // ignore malformed
      }
    });

    return () => {
      ws.close();
      wsRef.current = null;
    };
  }, [wsUrl]);

  useInput((char, key) => {
    if (key.return) {
      const raw = cmdInputRef.current;
      setCmdInput("");
      cmdInputRef.current = "";

      const cmd = parseCommand(raw);
      const ws = wsRef.current;

      switch (cmd.type) {
        case "quit":
          wsRef.current?.close();
          exit();
          process.exit(0);
        case "pause":
          setPaused(true);
          ws?.send(JSON.stringify({ type: "pause" }));
          return;
        case "resume":
          setPaused(false);
          ws?.send(JSON.stringify({ type: "resume" }));
          return;
        case "kill":
          ws?.send(JSON.stringify({ type: "kill_agent", agentId: cmd.agentId }));
          return;
        case "message":
          ws?.send(JSON.stringify({ type: "send_message", agentId: cmd.agentId, content: cmd.content }));
          return;
        default:
          return;
      }
    }

    if (key.backspace || key.delete) {
      const next = cmdInputRef.current.slice(0, -1);
      cmdInputRef.current = next;
      setCmdInput(next);
      return;
    }

    if (key.escape) {
      cmdInputRef.current = "";
      setCmdInput("");
      return;
    }

    if (!key.ctrl && !key.meta && char) {
      const next = cmdInputRef.current + char;
      cmdInputRef.current = next;
      setCmdInput(next);
    }
  });

  return (
    <SnapshotView
      snapshot={snapshot}
      cmdInput={cmdInput}
      paused={paused}
      wsStatus={wsStatus}
    />
  );
}
