# Loom

A meta-orchestrator for coding agents. Loom doesn't implement a coding agent — it orchestrates existing ones (Claude Code, Codex, OpenCode, Pi) using four composable primitives.

## Install

```bash
pnpm install
pnpm build
```

Requires Node ≥ 20, pnpm ≥ 9.

## Quick Start

### 1. Create a config file

In your project root, create `loom.config.json`:

```json
{
  "reasoning": {
    "engine": "claude-cli",
    "defaultModelId": "claude-sonnet-4-6"
  }
}
```

For advanced setups (custom roles, allowlists, embedding functions), use `loom.config.js`:

```js
import { ClaudeCliReasoningEngine } from "@loom/reasoning-claude";

export default {
  reasoning: (roles) => new ClaudeCliReasoningEngine("claude", process.cwd(), roles, {
    defaultModelId: "claude-sonnet-4-6",
  }),
  allowedModelIds: ["claude-sonnet-4-6", "claude-opus-4-6"],
  allowedHarnessTypes: ["claude-code"],
};
```

### 2. Run a task

```bash
# One-shot orchestrated task
loom "build a REST API for managing todos"

# Interactive chat with an agent
loom chat "help me debug this TypeScript project"

# List past sessions
loom list

# Resume a session
loom resume abc12345
```

## Configuration

### `loom.config.json` / `loom.config.js`

| Field | Type | Description |
|---|---|---|
| `reasoning` | `object \| ReasoningEngine \| function` | **Required.** The reasoning engine that drives the orchestrator. |
| `reasoning.engine` | `string` | Engine name (JSON config only). Use `"claude-cli"`. |
| `reasoning.defaultModelId` | `string` | Default model for the reasoning engine. |
| `reasoning.defaultHarnessType` | `string` | Default harness type for launched agents. |
| `reasoning.testCommand` | `string` | Test command passed to the reasoning engine's system prompt. |
| `reasoning.maxIterations` | `number` | Max orchestrator loop iterations. |
| `defaultModelId` | `string` | Fallback model ID for agents that don't specify one. |
| `allowedModelIds` | `string[]` | If set, only these model IDs may be used. Unlisted models are rejected. |
| `allowedHarnessTypes` | `string[]` | If set, only these harness types may be used. Unlisted types are rejected. |
| `dataDir` | `string` | Directory for persisted data. Defaults to `~/.loom`. |
| `seedFiles` | `string[]` | Files to seed into context on first run. Defaults to `["README.md", "PLAN.md"]`. |
| `testCommand` | `string` | Default test command for the `run_tests` tool. |
| `maxIterations` | `number` | Max orchestrator loop iterations (default: 20). |
| `roles` | `CreateRole[]` | Custom role presets. |
| `embed` | `EmbedFn` | Custom embedding function for context store (JS config only). |
| `harnessAdapters` | `Record<string, HarnessAdapter>` | Custom harness adapters (JS config only). |

### Allowlists

Use `allowedModelIds` and `allowedHarnessTypes` to restrict what the orchestrator can use. Without these, any model ID or registered harness type is permitted.

```json
{
  "reasoning": { "engine": "claude-cli", "defaultModelId": "claude-sonnet-4-6" },
  "allowedModelIds": ["claude-sonnet-4-6"],
  "allowedHarnessTypes": ["claude-code", "pi"]
}
```

If the reasoning engine attempts to `launch_agent` with a disallowed model or harness, the orchestrator throws an error with a clear message listing the allowed values.

## Built-in Harnesses

| Type | Package | CLI |
|---|---|---|
| `claude-code` | `@loom/harness-claude` | `claude` |
| `codex` | `@loom/harness-oss` | `codex` |
| `opencode` | `@loom/harness-oss` | `opencode` |
| `pi` | `@loom/harness-oss` | `pi` |

## Built-in Roles

| Role ID | Name | Description |
|---|---|---|
| `implementer` | Implementer | Focused code implementation |
| `fixer` | Bug Fixer | Root-cause bug fixing |
| `refactorer` | Refactorer | Code quality improvements |
| `reviewer` | Code Reviewer | Read-only code review |
| `tester` | Test Writer | TDD test creation |
| `planner` | Planner | Step-by-step implementation plans |
| `debugger` | Debugger | Error investigation and reproduction |
| `researcher` | Researcher | Read-only codebase exploration |

## Packages

| Package | Description |
|---|---|
| `@loom/core` | Domain models, port interfaces, orchestrator loop (zero external deps) |
| `@loom/cli` | CLI entry point, DI wiring, commands |
| `@loom/sdk` | Programmatic API (`createLoom`) |
| `@loom/harness-claude` | Claude Code CLI adapter |
| `@loom/harness-oss` | Codex, OpenCode, Pi adapters |
| `@loom/reasoning-claude` | Claude CLI reasoning engine |
| `@loom/store-sqlite` | Session + role persistence (SQLite) |
| `@loom/store-lance` | Context store (LanceDB, RAG retrieval) |
| `@loom/source-git` | Git worktree isolation for agents |
| `@loom/runtime-docker` | Docker container runtime |
| `@loom/presets` | Default role definitions |
| `@loom/mcp-callback` | MCP callback server for agent↔orchestrator communication |

## Development

```bash
pnpm install
pnpm build
pnpm test          # run all tests
pnpm test:watch    # watch mode
pnpm typecheck     # type-check all packages
pnpm lint          # eslint
```

## Architecture

See [PLAN.md](./PLAN.md) for the full architecture: four primitives (Context, Session, Harness, Model), design decisions, and implementation phases.
