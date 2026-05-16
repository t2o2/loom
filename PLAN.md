# Loom — Build Plan

## What is Loom
A meta-orchestrator over existing coding agents (Claude Code, Codex, etc.). It does NOT implement a coding agent — it orchestrates existing ones using four composable primitives.

## Four Primitives
- **Context** — task knowledge (plans, diffs, errors) stored as vector embeddings in LanceDB for RAG retrieval
- **Session** — append-only event log in SQLite; supports forking to try different approaches
- **Harness** — adapter wrapping each coding agent CLI (Claude Code, Codex, etc.)
- **Model** — LLM + role config, decoupled from harness

## Three Design Decisions
1. **Orchestrator tool schema** — defined in `core/orchestrator/` as TypeScript types with zod schemas. `reasoning-claude` converts to Claude tool-use format.
2. **Session ↔ Harness boundary** — harness adapter parses CLI output into structured `SessionEvent`s. Raw output not stored.
3. **Fork semantics (MVP)** — fork = new agent with forked session's events replayed as initial prompt context. No container snapshotting.

## Monorepo Structure
```
loom/
├── package.json              # pnpm workspace root
├── pnpm-workspace.yaml
├── tsconfig.base.json
├── vitest.workspace.ts
├── packages/
│   ├── core/                 # Domain models + port interfaces (ZERO external deps)
│   ├── store-sqlite/         # SessionStore impl via better-sqlite3
│   ├── store-lance/          # ContextStore impl via LanceDB
│   ├── harness-claude/       # Claude Code CLI adapter
│   ├── reasoning-claude/     # ReasoningEngine impl via Claude API
│   ├── runtime-docker/       # ContainerRuntime impl via Docker
│   └── cli/                  # Wiring + DI + entry point
```

## Phases

### Phase 1: Scaffolding + Core Domain ✅/🔄/⏳
- pnpm workspace, TypeScript strict, vitest, eslint
- Domain types: `Context`, `Session`, `SessionEvent`, `Model`, `HarnessConfig`
- Port interfaces: `ContextStore`, `SessionStore`, `HarnessAdapter`, `ReasoningEngine`, `ContainerRuntime`
- Orchestrator tool schemas with zod
- Pure domain logic: session append, session fork, context assembly
- 100% unit tested with fakes

### Phase 2: Harness Spike (Claude Code)
- Spawn `claude` CLI process, stream stdout/stderr, send via stdin
- Parse output into `SessionEvent`s
- Handle lifecycle: start, message, idle detection, kill
- Integration tests against real Claude Code CLI

### Phase 3: Session Persistence
- SQLite sessions + events tables (append-only)
- Fork support: copy events to new session ID
- `createSession`, `appendEvent`, `getEvents`, `forkSession`, `listSessions`
- Integration tests with real SQLite

### Phase 4: Orchestrator MVP
- `reasoning-claude`: Claude API client implementing `ReasoningEngine`
- Orchestrator loop: observe → reason → act
- Wire harness-claude + store-sqlite + reasoning-claude in CLI
- `loom run "task description"` works end-to-end

### Phase 5: Context & RAG
- LanceDB adapter for `ContextStore`
- Embed session summaries/diffs/errors
- `query_context` tool in orchestrator

### Phase 6: Container Isolation
- Docker runtime adapter
- Agents launch inside containers
- Orchestrator manages container lifecycle

## Progress Tracking
See task list for current status.
