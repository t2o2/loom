import { useState } from "react";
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

// Full class strings — do not interpolate, Tailwind purge requires literals
const AGENT_PALETTES = [
  { bg: "bg-blue-700", text: "text-blue-200" },
  { bg: "bg-purple-700", text: "text-purple-200" },
  { bg: "bg-teal-700", text: "text-teal-200" },
  { bg: "bg-orange-700", text: "text-orange-200" },
  { bg: "bg-pink-700", text: "text-pink-200" },
  { bg: "bg-indigo-700", text: "text-indigo-200" },
  { bg: "bg-amber-700", text: "text-amber-200" },
  { bg: "bg-cyan-700", text: "text-cyan-200" },
];

function agentPalette(agentId: string) {
  let hash = 0;
  for (const c of agentId) hash = (hash * 31 + c.charCodeAt(0)) | 0;
  return AGENT_PALETTES[Math.abs(hash) % AGENT_PALETTES.length];
}

function AgentCard({ agent, isSelected, onSelect, onSendMessage, onKill }: {
  agent: AgentSnapshot;
  isSelected: boolean;
  onSelect: () => void;
  onSendMessage: (agentId: string, content: string) => void;
  onKill: (agentId: string) => void;
}) {
  const [msg, setMsg] = useState("");
  const dot = STATUS_COLOR[agent.status] ?? "bg-gray-400";
  const palette = agentPalette(agent.agentId);

  return (
    <div
      className={`rounded-lg border bg-gray-800 p-4 space-y-2 cursor-pointer transition-colors ${
        isSelected ? "border-blue-500 ring-1 ring-blue-500" : "border-gray-700 hover:border-gray-600"
      }`}
      onClick={onSelect}
    >
      <div className="flex items-center gap-2">
        <span className={`inline-block h-2.5 w-2.5 rounded-full ${dot}`} />
        <span className={`rounded px-1.5 py-0.5 font-mono text-xs font-semibold ${palette.bg} ${palette.text}`}>
          {agent.agentId.slice(0, 10)}
        </span>
        <span className="ml-auto text-xs text-gray-400">{agent.status}</span>
      </div>
      <div className="text-xs text-gray-400 truncate">{agent.task}</div>
      <div className="flex gap-1 text-xs text-gray-500">
        <span className="rounded bg-gray-700 px-1.5 py-0.5">{agent.modelId}</span>
        <span className="rounded bg-gray-700 px-1.5 py-0.5">{agent.harnessType}</span>
      </div>
      <div className="flex gap-2 pt-1" onClick={(e) => e.stopPropagation()}>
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

function AgentDetailPanel({ agent, eventCount, onClose }: {
  agent: AgentSnapshot;
  eventCount: number;
  onClose: () => void;
}) {
  const dot = STATUS_COLOR[agent.status] ?? "bg-gray-400";
  const palette = agentPalette(agent.agentId);

  return (
    <div className="shrink-0 border-b border-gray-700 bg-gray-800 p-4">
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2">
          <span className={`inline-block h-2.5 w-2.5 rounded-full ${dot}`} />
          <span className={`rounded px-1.5 py-0.5 font-mono text-xs font-semibold ${palette.bg} ${palette.text}`}>
            {agent.agentId.slice(0, 10)}
          </span>
          <h3 className="text-sm font-semibold text-white">Agent Details</h3>
        </div>
        <button
          className="text-xs text-gray-400 hover:text-white px-2 py-0.5 rounded hover:bg-gray-700"
          onClick={onClose}
        >
          × clear filter
        </button>
      </div>
      <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-xs mb-3">
        <div>
          <span className="text-gray-500">id </span>
          <span className="font-mono text-gray-200 break-all">{agent.agentId}</span>
        </div>
        <div>
          <span className="text-gray-500">status </span>
          <span className="text-gray-200">{agent.status}</span>
        </div>
        <div>
          <span className="text-gray-500">model </span>
          <span className="text-gray-200">{agent.modelId}</span>
        </div>
        <div>
          <span className="text-gray-500">harness </span>
          <span className="text-gray-200">{agent.harnessType}</span>
        </div>
        <div>
          <span className="text-gray-500">events </span>
          <span className="text-gray-200">{eventCount}</span>
        </div>
      </div>
      <div className="text-xs text-gray-500 mb-1">task</div>
      <div className="text-xs text-gray-200 bg-gray-900 rounded p-2 max-h-20 overflow-y-auto whitespace-pre-wrap break-words">
        {agent.task}
      </div>
    </div>
  );
}

function OrchestratorDetailPanel({ task, iterationCount, agents, onClose }: {
  task: string;
  iterationCount: number;
  agents: AgentSnapshot[];
  onClose: () => void;
}) {
  return (
    <div className="shrink-0 border-b border-gray-700 bg-gray-800 p-4">
      <div className="flex items-center justify-between mb-3">
        <h3 className="text-sm font-semibold text-white">Orchestrator Details</h3>
        <button
          className="text-xs text-gray-400 hover:text-white px-2 py-0.5 rounded hover:bg-gray-700"
          onClick={onClose}
        >
          ×
        </button>
      </div>
      <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-xs mb-3">
        <div>
          <span className="text-gray-500">iteration </span>
          <span className="text-gray-200">{iterationCount}</span>
        </div>
        <div>
          <span className="text-gray-500">agents </span>
          <span className="text-gray-200">{agents.length}</span>
        </div>
      </div>
      {agents.length > 0 && (
        <div className="text-xs mb-3">
          <div className="text-gray-500 mb-1">agent assignments</div>
          <div className="space-y-1">
            {agents.map((a) => {
              const p = agentPalette(a.agentId);
              const dot = STATUS_COLOR[a.status] ?? "bg-gray-400";
              return (
                <div key={a.agentId} className="flex items-center gap-2">
                  <span className={`inline-block h-2 w-2 rounded-full shrink-0 ${dot}`} />
                  <span className={`rounded px-1.5 py-0.5 font-mono shrink-0 ${p.bg} ${p.text}`}>
                    {a.agentId.slice(0, 10)}
                  </span>
                  <span className="text-gray-400 truncate">{a.task}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}
      <div className="text-xs text-gray-500 mb-1">task</div>
      <div className="text-xs text-gray-200 bg-gray-900 rounded p-2 max-h-24 overflow-y-auto whitespace-pre-wrap break-words">
        {task}
      </div>
    </div>
  );
}

function EventRow({ event, onSelectAgent }: {
  event: SessionEvent;
  onSelectAgent: (agentId: string) => void;
}) {
  const time = new Date(event.timestamp).toLocaleTimeString();
  const label = event["type"] as string;
  const agentId = event["agentId"] as string | undefined;

  let detail = "";
  if (label === "text_output") detail = String(event["content"] ?? "").slice(0, 120);
  else if (label === "tool_call") detail = String(event["toolName"] ?? "");
  else if (label === "error") detail = String(event["message"] ?? "");
  else if (label === "agent_started") detail = `${String(event["agentId"] ?? "")} — ${String(event["harnessType"] ?? "")}/${String(event["modelId"] ?? "")}`;
  else if (label === "orchestrator_status") detail = String(event["message"] ?? "");
  else detail = JSON.stringify(event).slice(0, 80);

  const palette = agentId ? agentPalette(agentId) : null;

  return (
    <div className="flex gap-2 py-0.5 text-xs items-center">
      <span className="shrink-0 text-gray-500">{time}</span>
      {agentId && palette ? (
        <button
          className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] ${palette.bg} ${palette.text} hover:opacity-80 transition-opacity`}
          onClick={() => onSelectAgent(agentId)}
          title={`Filter events for ${agentId}`}
        >
          {agentId.slice(0, 8)}
        </button>
      ) : (
        <span className="shrink-0 rounded px-1.5 py-0.5 bg-gray-700 text-gray-500 text-[10px]">system</span>
      )}
      <span className="shrink-0 w-28 text-gray-400 truncate">{label}</span>
      <span className="text-gray-300 truncate">{detail}</span>
    </div>
  );
}

export function App() {
  const { snapshot, events, connected, send } = useOrchestrator();
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [showOrchestratorDetail, setShowOrchestratorDetail] = useState(false);

  function sendMessage(agentId: string, content: string) {
    send({ type: "send_message", agentId, content });
  }

  function killAgent(agentId: string) {
    send({ type: "kill_agent", agentId });
  }

  function selectAgent(agentId: string) {
    setShowOrchestratorDetail(false);
    setSelectedAgentId((prev) => (prev === agentId ? null : agentId));
  }

  function toggleOrchestratorDetail() {
    setSelectedAgentId(null);
    setShowOrchestratorDetail((prev) => !prev);
  }

  const selectedAgent = selectedAgentId
    ? snapshot?.activeAgents.find((a) => a.agentId === selectedAgentId)
    : undefined;

  const filteredEvents = selectedAgentId
    ? events.filter((e) => (e["agentId"] as string | undefined) === selectedAgentId)
    : events;

  return (
    <div className="min-h-screen bg-gray-900 text-white">
      {/* Header */}
      <header className="border-b border-gray-700 px-6 py-3 flex items-center gap-4">
        <h1 className="text-lg font-bold tracking-tight">Loom</h1>
        <span
          className={`text-xs rounded-full px-2 py-0.5 ${
            connected ? "bg-green-700 text-green-100" : "bg-red-800 text-red-200"
          }`}
        >
          {connected ? "connected" : "disconnected"}
        </span>
        {snapshot && (
          <button
            className={`ml-auto text-xs truncate max-w-md text-left transition-colors ${
              showOrchestratorDetail
                ? "text-white"
                : "text-gray-400 hover:text-gray-200"
            }`}
            onClick={toggleOrchestratorDetail}
            title="Click to view orchestrator details"
          >
            {snapshot.task}
          </button>
        )}
        {snapshot && (
          <span className="text-xs text-gray-500 shrink-0">iter {snapshot.iterationCount}</span>
        )}
      </header>

      <div className="flex h-[calc(100vh-53px)]">
        {/* Left: agent cards */}
        <aside className="w-80 shrink-0 border-r border-gray-700 overflow-y-auto p-4 space-y-3">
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
                isSelected={selectedAgentId === agent.agentId}
                onSelect={() => selectAgent(agent.agentId)}
                onSendMessage={sendMessage}
                onKill={killAgent}
              />
            ))
          )}
        </aside>

        {/* Right: detail panel + event feed */}
        <div className="flex-1 flex flex-col overflow-hidden">
          {showOrchestratorDetail && snapshot && (
            <OrchestratorDetailPanel
              task={snapshot.task}
              iterationCount={snapshot.iterationCount}
              agents={snapshot.activeAgents}
              onClose={() => setShowOrchestratorDetail(false)}
            />
          )}
          {selectedAgent && (
            <AgentDetailPanel
              agent={selectedAgent}
              eventCount={filteredEvents.length}
              onClose={() => setSelectedAgentId(null)}
            />
          )}

          <main className="flex-1 overflow-y-auto p-4">
            <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-gray-500">
              {selectedAgentId
                ? `Events — ${selectedAgentId.slice(0, 10)} (${filteredEvents.length})`
                : `Event Feed (${events.length})`}
            </h2>
            <div className="font-mono space-y-0">
              {filteredEvents.length === 0 ? (
                <p className="text-xs text-gray-600">
                  {selectedAgentId ? "No events for this agent." : "Waiting for events…"}
                </p>
              ) : (
                [...filteredEvents].reverse().map((e, i) => (
                  <EventRow key={i} event={e} onSelectAgent={selectAgent} />
                ))
              )}
            </div>
          </main>
        </div>
      </div>
    </div>
  );
}
