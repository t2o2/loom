import { useState, useMemo } from "react";
import { useOrchestrator } from "./useOrchestrator";
import type { AgentSnapshot, SessionEvent } from "./types";

const STATUS_COLOR: Record<string, string> = {
  starting: "bg-yellow-500",
  running: "bg-green-500",
  idle: "bg-blue-500",
  waiting: "bg-purple-500",
  completed: "bg-gray-500",
  error: "bg-red-500",
};

// Deterministic colour per agent ID
const AGENT_PALETTE = [
  "bg-blue-500", "bg-green-500", "bg-purple-500", "bg-orange-500",
  "bg-pink-500", "bg-teal-500", "bg-yellow-500", "bg-red-500",
];
function agentColor(agentId: string): string {
  let hash = 0;
  for (let i = 0; i < agentId.length; i++) hash = ((hash << 5) - hash + agentId.charCodeAt(i)) | 0;
  return AGENT_PALETTE[Math.abs(hash) % AGENT_PALETTE.length];
}
function shortId(id: string, len = 8): string {
  return id.length > len ? id.slice(0, len) + "…" : id;
}

function AgentCard({ agent, onSendMessage, onKill }: {
  agent: AgentSnapshot;
  onSendMessage: (agentId: string, content: string) => void;
  onKill: (agentId: string) => void;
}) {
  const [msg, setMsg] = useState("");
  const dot = STATUS_COLOR[agent.status] ?? "bg-gray-400";

  return (
    <div className="rounded-lg border border-gray-700 bg-gray-800 p-4 space-y-2">
      <div className="flex items-center gap-2">
        <span className={`inline-block h-2.5 w-2.5 rounded-full ${dot}`} />
        <span className="font-mono text-sm font-semibold text-white">{agent.agentId.slice(0, 10)}</span>
        <span className="ml-auto text-xs text-gray-400">{agent.status}</span>
      </div>
      <div className="text-xs text-gray-400 truncate">{agent.task}</div>
      <div className="flex gap-1 text-xs text-gray-500">
        <span className="rounded bg-gray-700 px-1.5 py-0.5">{agent.modelId}</span>
        <span className="rounded bg-gray-700 px-1.5 py-0.5">{agent.harnessType}</span>
      </div>
      <div className="flex gap-2 pt-1">
        <input
          className="flex-1 rounded bg-gray-700 px-2 py-1 text-xs text-white placeholder-gray-500 focus:outline-none"
          placeholder="Send message…"
          value={msg}
          onChange={(e) => setMsg(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && msg.trim()) {
              onSendMessage(agent.agentId, msg.trim());
              setMsg("");
            }
          }}
        />
        <button
          className="rounded bg-red-700 px-2 py-1 text-xs text-white hover:bg-red-600"
          onClick={() => onKill(agent.agentId)}
        >
          Kill
        </button>
      </div>
    </div>
  );
}

function EventRow({ event, onFilterAgent }: { event: SessionEvent; onFilterAgent: (agentId: string | null) => void }) {
  const time = new Date(event.timestamp).toLocaleTimeString();
  const label = event["type"] as string;
  const agentId = event["agentId"] != null ? String(event["agentId"]) : null;

  let detail = "";
  if (label === "text_output") detail = String(event["content"] ?? "").slice(0, 120);
  else if (label === "tool_call") detail = `${String(event["toolName"] ?? "")}`;
  else if (label === "error") detail = String(event["message"] ?? "");
  else if (label === "agent_started") detail = `${String(event["harnessType"] ?? "")}/${String(event["modelId"] ?? "")}`;
  else if (label === "orchestrator_status") detail = String(event["message"] ?? "");
  else if (label === "agent_completed") detail = `exit=${event["exitCode"] ?? "?"}`;
  else if (label === "agent_result") detail = `exit=${event["exitCode"] ?? "?"}: ${String(event["summary"] ?? "").slice(0, 80)}`;
  else detail = JSON.stringify(event).slice(0, 80);

  return (
    <div className="flex gap-3 py-0.5 text-xs">
      <span className="shrink-0 text-gray-500">{time}</span>
      {agentId ? (
        <button
          className={`shrink-0 rounded px-1.5 py-0 text-[10px] font-mono text-white cursor-pointer hover:opacity-80 ${agentColor(agentId)}`}
          onClick={() => onFilterAgent(agentId)}
          title={`Filter to agent ${agentId}`}
        >
          {shortId(agentId)}
        </button>
      ) : label === "user_message" ? (
        <span className="shrink-0 rounded px-1.5 py-0 text-[10px] font-mono bg-gray-600 text-gray-200">user</span>
      ) : label === "orchestrator_status" ? (
        <span className="shrink-0 rounded px-1.5 py-0 text-[10px] font-mono bg-indigo-600 text-indigo-100">orch</span>
      ) : (
        <span className="shrink-0 w-14" />
      )}
      <span className="shrink-0 w-28 text-gray-400 truncate">{label}</span>
      <span className="text-gray-300 truncate">{detail}</span>
    </div>
  );
}

export function App() {
  const { snapshot, events, connected, send } = useOrchestrator();
  const [filterAgent, setFilterAgent] = useState<string | null>(null);

  function sendMessage(agentId: string, content: string) {
    send({ type: "send_message", agentId, content });
  }

  function killAgent(agentId: string) {
    send({ type: "kill_agent", agentId });
  }

  const filteredEvents = useMemo(() => {
    if (!filterAgent) return events;
    return events.filter((e) => String(e["agentId"]) === filterAgent);
  }, [events, filterAgent]);

  return (
    <div className="min-h-screen bg-gray-900 text-white">
      {/* Header */}
      <header className="border-b border-gray-700 px-6 py-3 flex items-center gap-4">
        <h1 className="text-lg font-bold tracking-tight">Loom</h1>
        <span className={`text-xs rounded-full px-2 py-0.5 ${connected ? "bg-green-700 text-green-100" : "bg-red-800 text-red-200"}`}>
          {connected ? "connected" : "disconnected"}
        </span>
        {snapshot && (
          <span className="text-xs text-gray-500">
            iter {snapshot.iterationCount}
          </span>
        )}
      </header>

      <div className="flex h-[calc(100vh-53px)]">
        {/* Left: task details + agent cards */}
        <aside className="w-80 shrink-0 border-r border-gray-700 overflow-y-auto p-4 space-y-3">
          {/* Task details panel */}
          {snapshot && (
            <div className="rounded-lg border border-gray-700 bg-gray-800 p-4 space-y-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-gray-500">Task</h2>
              <p className="text-sm text-gray-200 whitespace-pre-wrap break-words">{snapshot.task}</p>
              <div className="flex gap-2 text-xs text-gray-500 pt-1">
                <span className="rounded bg-gray-700 px-1.5 py-0.5 font-mono">{shortId(snapshot.sessionId, 12)}</span>
              </div>
            </div>
          )}

          <h2 className="text-xs font-semibold uppercase tracking-wider text-gray-500">
            Agents {snapshot ? `(${snapshot.activeAgents.length})` : ""}
          </h2>
          {!snapshot || snapshot.activeAgents.length === 0 ? (
            <p className="text-xs text-gray-600">No active agents</p>
          ) : (
            snapshot.activeAgents.map((agent) => (
              <AgentCard
                key={agent.agentId}
                agent={agent}
                onSendMessage={sendMessage}
                onKill={killAgent}
              />
            ))
          )}
        </aside>

        {/* Right: event feed */}
        <main className="flex-1 overflow-y-auto p-4">
          <div className="flex items-center gap-2 mb-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-gray-500">
              Event Feed ({filteredEvents.length})
            </h2>
            {filterAgent && (
              <button
                className="text-[10px] rounded bg-gray-700 px-2 py-0.5 text-gray-300 hover:bg-gray-600"
                onClick={() => setFilterAgent(null)}
              >
                ✕ clear filter ({shortId(filterAgent)})
              </button>
            )}
          </div>
          <div className="font-mono space-y-0">
            {filteredEvents.length === 0 ? (
              <p className="text-xs text-gray-600">Waiting for events…</p>
            ) : (
              [...filteredEvents].reverse().map((e, i) => (
                <EventRow key={i} event={e} onFilterAgent={setFilterAgent} />
              ))
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
