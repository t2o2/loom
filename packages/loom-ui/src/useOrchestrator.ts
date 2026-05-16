import { useEffect, useRef, useState } from "react";
import type { OrchestratorSnapshot, SessionEvent, WsMessage, ClientCommand } from "./types";

const WS_URL = `ws://${window.location.host}`;
const MAX_EVENTS = 200;

export function useOrchestrator() {
  const [snapshot, setSnapshot] = useState<OrchestratorSnapshot | null>(null);
  const [events, setEvents] = useState<SessionEvent[]>([]);
  const [connected, setConnected] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    let ws: WebSocket;
    let retryTimer: ReturnType<typeof setTimeout>;

    function connect() {
      ws = new WebSocket(WS_URL);
      wsRef.current = ws;

      ws.onopen = () => setConnected(true);

      ws.onclose = () => {
        setConnected(false);
        retryTimer = setTimeout(connect, 2000);
      };

      ws.onerror = () => ws.close();

      ws.onmessage = (e) => {
        try {
          const msg = JSON.parse(e.data as string) as WsMessage;
          if (msg.type === "snapshot") {
            setSnapshot(msg.snapshot);
            // Seed event history from snapshot on first receipt so late-joining
            // clients see prior events without waiting for the live stream.
            setEvents((prev) => {
              if (prev.length === 0 && msg.snapshot.recentEvents.length > 0) {
                return msg.snapshot.recentEvents.slice(-MAX_EVENTS);
              }
              return prev;
            });
          } else if (msg.type === "event") {
            setEvents((prev) => [...prev.slice(-(MAX_EVENTS - 1)), msg.event]);
          } else if (msg.type === "ready") {
            setSnapshot(null);
            setEvents([]);
          }
        } catch {
          // ignore malformed
        }
      };
    }

    connect();
    return () => {
      clearTimeout(retryTimer);
      ws.onclose = null;
      ws.close();
    };
  }, []);

  function send(cmd: ClientCommand) {
    const ws = wsRef.current;
    if (ws?.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(cmd));
    }
  }

  return { snapshot, events, connected, send };
}
