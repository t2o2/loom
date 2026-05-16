import { useState, useMemo, useEffect, useRef, useCallback } from "react";
import { marked } from "marked";
import hljs from "highlight.js";
import DOMPurify from "dompurify";
import "highlight.js/styles/github-dark.css";
import { useOrchestrator } from "./useOrchestrator";
import type { AgentSnapshot, SessionEvent } from "./types";

// Configure marked to syntax-highlight code blocks
marked.use({
  renderer: {
    code({ text, lang }: { text: string; lang?: string }) {
      const language = lang && hljs.getLanguage(lang) ? lang : "plaintext";
      const highlighted = hljs.highlight(text, { language }).value;
      return `<pre class="hljs-pre"><code class="hljs language-${language}">${highlighted}</code></pre>`;
    },
  },
});

function renderMarkdown(content: string): string {
  const raw = marked.parse(content, { async: false }) as string;
  return DOMPurify.sanitize(raw);
}

const MARKDOWN_TYPES = new Set(["text_output", "agent_result", "agent_question", "user_message"]);

function MarkdownContent({ html }: { html: string }) {
  return (
    <div
      className="markdown-body text-xs text-gray-200 leading-relaxed"
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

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
  { bg: "bg-blue-700", text: "text-blue-200", border: "border-blue-700" },
  { bg: "bg-purple-700", text: "text-purple-200", border: "border-purple-700" },
  { bg: "bg-teal-700", text: "text-teal-200", border: "border-teal-700" },
  { bg: "bg-orange-700", text: "text-orange-200", border: "border-orange-700" },
  { bg: "bg-pink-700", text: "text-pink-200", border: "border-pink-700" },
  { bg: "bg-indigo-700", text: "text-indigo-200", border: "border-indigo-700" },
  { bg: "bg-amber-700", text: "text-amber-200", border: "border-amber-700" },
  { bg: "bg-cyan-700", text: "text-cyan-200", border: "border-cyan-700" },
];

function agentPalette(agentId: string) {
  let hash = 0;
  for (const c of agentId) hash = (hash * 31 + c.charCodeAt(0)) | 0;
  return AGENT_PALETTES[Math.abs(hash) % AGENT_PALETTES.length];
}

function shortId(id: string, len = 8): string {
  return id.length > len ? id.slice(0, len) + "…" : id;
}

function deriveSessionStatus(agents: AgentSnapshot[]): string {
  if (agents.length === 0) return "idle";
  if (agents.some((a) => a.status === "error")) return "error";
  if (agents.some((a) => a.status === "running" || a.status === "starting")) return "running";
  if (agents.some((a) => a.status === "waiting")) return "waiting";
  if (agents.every((a) => a.status === "completed")) return "completed";
  return "idle";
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
          {shortId(agent.agentId)}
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
            {shortId(agent.agentId)}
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
                    {shortId(a.agentId)}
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

function MessageInput({ sessionId, onSend, onNewTask, disabled }: {
  sessionId?: string;
  onSend: (sessionId: string, content: string) => void;
  onNewTask: (content: string) => void;
  disabled: boolean;
}) {
  const [msg, setMsg] = useState("");

  function handleSend() {
    if (msg.trim()) {
      if (sessionId) {
        onSend(sessionId, msg.trim());
      } else {
        onNewTask(msg.trim());
      }
      setMsg("");
    }
  }

  return (
    <div className="shrink-0 border-t border-gray-700 bg-gray-800 p-3 flex gap-2">
      <input
        className="flex-1 rounded bg-gray-700 px-3 py-2 text-sm text-white placeholder-gray-500 focus:outline-none focus:ring-1 focus:ring-blue-500 disabled:opacity-50"
        placeholder={sessionId ? "Message orchestrator…" : "Enter a task to start…"}
        value={msg}
        onChange={(e) => setMsg(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) handleSend(); }}
        disabled={disabled}
      />
      <button
        className="rounded bg-blue-600 px-3 py-2 text-sm text-white hover:bg-blue-500 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
        onClick={handleSend}
        disabled={disabled || !msg.trim()}
      >
        Send
      </button>
    </div>
  );
}

const EXPANDABLE_TYPES = new Set([
  "text_output", "tool_call", "tool_result", "agent_result", "agent_question",
  "error", "orchestrator_status", "user_message",
]);

function ExpandedDetail({ event }: { event: SessionEvent }) {
  const label = event["type"] as string;
  let content = "";

  if (label === "text_output") {
    content = String(event["content"] ?? "");
  } else if (label === "tool_call") {
    const input = event["toolInput"];
    content = `tool: ${String(event["toolName"] ?? "")}\n\n${JSON.stringify(input, null, 2)}`;
  } else if (label === "tool_result") {
    const isError = event["isError"] as boolean;
    content = `tool: ${String(event["toolName"] ?? "")}${isError ? "  [ERROR]" : ""}\n\n${String(event["output"] ?? "")}`;
  } else if (label === "agent_result") {
    content = String(event["summary"] ?? "");
  } else if (label === "agent_question") {
    const ctx = event["context"];
    content = `question:\n${String(event["question"] ?? "")}${ctx ? `\n\ncontext:\n${String(ctx)}` : ""}`;
  } else if (label === "error") {
    content = String(event["message"] ?? "");
  } else if (label === "orchestrator_status") {
    content = String(event["message"] ?? "");
  } else if (label === "user_message") {
    content = String(event["content"] ?? "");
  } else {
    content = JSON.stringify(event, null, 2);
  }

  if (MARKDOWN_TYPES.has(label) && content) {
    return (
      <div className="mt-1 mb-0.5 ml-2 mr-1 rounded bg-gray-900 p-2 max-h-80 overflow-y-auto">
        <MarkdownContent html={renderMarkdown(content)} />
      </div>
    );
  }

  return (
    <pre className="mt-1 mb-0.5 ml-2 mr-1 rounded bg-gray-900 p-2 text-xs text-gray-300 whitespace-pre-wrap break-words max-h-80 overflow-y-auto">
      {content}
    </pre>
  );
}

function EventRow({ event, onSelectAgent }: {
  event: SessionEvent;
  onSelectAgent: (agentId: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const time = new Date(event.timestamp).toLocaleTimeString();
  const label = event["type"] as string;
  const agentId = event["agentId"] != null ? String(event["agentId"]) : null;
  const palette = agentId ? agentPalette(agentId) : null;
  const canExpand = EXPANDABLE_TYPES.has(label);

  let summary = "";
  if (label === "text_output") summary = String(event["content"] ?? "").slice(0, 120);
  else if (label === "tool_call") summary = String(event["toolName"] ?? "");
  else if (label === "tool_result") summary = `${String(event["toolName"] ?? "")}${event["isError"] ? " [err]" : ""}`;
  else if (label === "error") summary = String(event["message"] ?? "").slice(0, 120);
  else if (label === "agent_started") summary = `${String(event["harnessType"] ?? "")}/${String(event["modelId"] ?? "")}`;
  else if (label === "orchestrator_status") summary = String(event["message"] ?? "").slice(0, 120);
  else if (label === "agent_completed") summary = `exit=${event["exitCode"] ?? "?"}`;
  else if (label === "agent_result") summary = `exit=${event["exitCode"] ?? "?"}: ${String(event["summary"] ?? "").slice(0, 80)}`;
  else if (label === "user_message") summary = String(event["content"] ?? "").slice(0, 120);
  else if (label === "agent_question") summary = String(event["question"] ?? "").slice(0, 120);
  else summary = JSON.stringify(event).slice(0, 80);

  const borderClass = palette
    ? palette.border
    : label === "user_message"
    ? "border-gray-500"
    : label === "orchestrator_status"
    ? "border-indigo-600"
    : "border-gray-700";

  return (
    <div className={`border-l-4 pl-2 mb-0.5 ${borderClass}`}>
      <div
        className={`flex gap-2 py-0.5 text-xs items-center${canExpand ? " cursor-pointer hover:bg-gray-800/60 rounded-r" : ""}`}
        onClick={canExpand ? () => setExpanded((p) => !p) : undefined}
      >
        <span className="shrink-0 text-gray-500">{time}</span>
        {agentId && palette ? (
          <button
            className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] ${palette.bg} ${palette.text} hover:opacity-80 transition-opacity`}
            onClick={(e) => { e.stopPropagation(); onSelectAgent(agentId); }}
            title={`Filter events for ${agentId}`}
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
        <span className="flex-1 text-gray-300 truncate">{summary}</span>
        {canExpand && (
          <span className="shrink-0 text-gray-600 text-[9px] pr-1">{expanded ? "▲" : "▼"}</span>
        )}
      </div>
      {expanded && canExpand && <ExpandedDetail event={event} />}
    </div>
  );
}

export function App() {
  const { snapshot, events, connected, send } = useOrchestrator();
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [showOrchestratorDetail, setShowOrchestratorDetail] = useState(false);
  const [autoScroll, setAutoScroll] = useState(true);
  const mainRef = useRef<HTMLDivElement>(null);

  // Auto-scroll to top when new events arrive (events are newest-first)
  useEffect(() => {
    if (autoScroll && mainRef.current) {
      mainRef.current.scrollTop = 0;
    }
  }, [events.length, autoScroll]);

  const handleScroll = useCallback(() => {
    const el = mainRef.current;
    if (!el) return;
    setAutoScroll(el.scrollTop < 20);
  }, []);

  function sendMessage(agentId: string, content: string) {
    send({ type: "send_message", agentId, content });
  }

  function killAgent(agentId: string) {
    send({ type: "kill_agent", agentId });
  }

  function sendUserMessage(sessionId: string, content: string) {
    send({ type: "user_message", sessionId, content });
  }

  function sendNewTask(content: string) {
    send({ type: "new_task", content });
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

  const filteredEvents = useMemo(() => {
    if (!selectedAgentId) return events;
    return events.filter((e) => String(e["agentId"]) === selectedAgentId);
  }, [events, selectedAgentId]);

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
              showOrchestratorDetail ? "text-white" : "text-gray-400 hover:text-gray-200"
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
        {/* Left: task details + agent cards */}
        <aside className="w-80 shrink-0 border-r border-gray-700 overflow-y-auto p-4 space-y-3">
          {/* Task details panel */}
          {snapshot && (
            <div className="rounded-lg border border-gray-700 bg-gray-800 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-gray-500">Task</h2>
                <span
                  className={`rounded px-1.5 py-0.5 text-[10px] font-semibold text-white ${STATUS_COLOR[deriveSessionStatus(snapshot.activeAgents)] ?? "bg-gray-500"}`}
                >
                  {deriveSessionStatus(snapshot.activeAgents)}
                </span>
              </div>
              <p className="text-sm text-gray-200 whitespace-pre-wrap break-words">{snapshot.task}</p>
              <div className="flex flex-wrap gap-1.5 text-xs text-gray-500">
                <span className="rounded bg-gray-700 px-1.5 py-0.5 font-mono">{shortId(snapshot.sessionId, 12)}</span>
                <span className="rounded bg-gray-700 px-1.5 py-0.5">iter {snapshot.iterationCount}</span>
              </div>
              {snapshot.activeAgents.length > 0 && (
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-gray-500 mb-1.5">
                    Agents ({snapshot.activeAgents.length})
                  </div>
                  <div className="space-y-1">
                    {snapshot.activeAgents.map((a) => {
                      const p = agentPalette(a.agentId);
                      const dot = STATUS_COLOR[a.status] ?? "bg-gray-400";
                      return (
                        <div key={a.agentId} className="flex items-center gap-2 text-xs">
                          <span className={`shrink-0 h-2 w-2 rounded-full ${dot}`} />
                          <span className={`shrink-0 rounded px-1.5 py-0.5 font-mono ${p.bg} ${p.text}`}>
                            {shortId(a.agentId)}
                          </span>
                          <span className="text-gray-400 truncate">{a.status}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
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
                isSelected={selectedAgentId === agent.agentId}
                onSelect={() => selectAgent(agent.agentId)}
                onSendMessage={sendMessage}
                onKill={killAgent}
              />
            ))
          )}
        </aside>

        {/* Right: detail panels + event feed */}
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

          <main ref={mainRef} className="flex-1 overflow-y-auto p-4" onScroll={handleScroll}>
            <div className="flex items-center gap-2 mb-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-gray-500">
                {selectedAgentId
                  ? `Events — ${shortId(selectedAgentId)} (${filteredEvents.length})`
                  : `Event Feed (${events.length})`}
              </h2>
              {selectedAgentId && (
                <button
                  className="text-[10px] rounded bg-gray-700 px-2 py-0.5 text-gray-300 hover:bg-gray-600"
                  onClick={() => setSelectedAgentId(null)}
                >
                  ✕ clear filter
                </button>
              )}
              {!autoScroll && (
                <button
                  className="ml-auto text-[10px] rounded bg-indigo-700 px-2 py-0.5 text-indigo-200 hover:bg-indigo-600"
                  onClick={() => {
                    setAutoScroll(true);
                    if (mainRef.current) mainRef.current.scrollTop = 0;
                  }}
                >
                  ↑ Latest
                </button>
              )}
            </div>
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
          <MessageInput
            sessionId={snapshot?.sessionId}
            onSend={sendUserMessage}
            onNewTask={sendNewTask}
            disabled={!connected}
          />
        </div>
      </div>
    </div>
  );
}
