# Loom

[![MIT License](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)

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
  "models": {
    "advisor": "claude-opus-4-6",
    "implementer": "claude-sonnet-4-6"
  },
  "reasoning": {
    "engine": "claude-cli"
  }
}
```

For advanced setups (custom roles, allowlists, embedding functions), use `loom.config.js`:

```js
import { ClaudeCliReasoningEngine } from "@loom/reasoning-claude";

export default {
  models: {
    advisor: "claude-opus-4-6",
    implementer: "claude-sonnet-4-6",
  },
  reasoning: (roles) => new ClaudeCliReasoningEngine("claude", process.cwd(), roles, {
    advisorModelId: "claude-opus-4-6",
    defaultAgentModelId: "claude-sonnet-4-6",
  }),
  allowedModelIds: ["claude-sonnet-4-6", "claude-opus-4-6"],
  allowedHarnessTypes: ["claude-code"],
};
```

### 2. Run a task

```bash
# One-shot orchestrated task
loom "build a REST API for managing todos"

# With real-time web UI (opens http://localhost:4400 in your browser)
loom --ui "build a REST API for managing todos"

# With inline terminal dashboard
loom --tui "build a REST API for managing todos"

# Interactive chat with an agent
loom chat "help me debug this TypeScript project"

# List past sessions
loom list

# Resume a session
loom resume abc12345
```

## Real-time Dashboard

Loom ships two live monitoring modes for watching and controlling a running orchestration.

### Terminal UI (`--tui`)

`--tui` renders an inline Ink dashboard directly in your terminal — no browser required.

```bash
loom --tui "build a REST API for managing todos"
```

The dashboard shows a live agent table (agent ID, status, model, harness, last event), the current task, session metadata, and a command prompt.

| Command | Action |
|---|---|
| `k <id>` | Kill the agent with that ID |
| `m <id> <msg>` | Send a message to a running agent |
| `p` | Pause the orchestrator loop |
| `r` | Resume after pause |
| `q` | Quit |

### Web UI (`--ui`)

`--ui` starts a local server on `http://localhost:4400` and opens it in your browser automatically.

```bash
loom --ui "build a REST API for managing todos"
```

The web UI shows:
- **Left panel** — agent cards with a live status indicator, model/harness badges, an inline message field, and a Kill button per agent.
- **Right panel** — a live event feed showing timestamped events (type, detail) as they stream in from the orchestrator.

### Command bus

Both modes share the same command bus. Messages sent from either the TUI or web UI are forwarded to the running orchestrator as `send_message` or `kill_agent` tool calls at the start of the next iteration. Pause/resume gates the orchestrator loop without terminating active agents.

## Configuration

### `loom.config.json` / `loom.config.js`

| Field | Type | Description |
|---|---|---|
| `reasoning` | `object \| ReasoningEngine \| function` | **Required.** The reasoning engine that drives the orchestrator. |
| `reasoning.engine` | `string` | Engine name (JSON config only). Use `"claude-cli"`. |
| `reasoning.cliPath` | `string` | Path to the CLI binary for the chosen engine (e.g. `"/usr/local/bin/claude"`). Defaults to `"claude"`. |
| `models.advisor` | `string` | Model used by the orchestrator for smart advice/planning decisions. |
| `models.implementer` | `string` | Default model used by launched heavy-lifting implementation agents. |
| `reasoning.advisorModelId` | `string` | Alias for `models.advisor` within the `reasoning` object. Prefer `models.advisor`. |
| `reasoning.defaultAgentModelId` | `string` | Alias for `models.implementer` within the `reasoning` object. Prefer `models.implementer`. |
| `reasoning.defaultModelId` | `string` | Deprecated alias for `models.advisor` (also used as an implementation fallback for old configs). |
| `reasoning.defaultHarnessType` | `string` | Default harness type for launched agents. |
| `reasoning.testCommand` | `string` | Test command passed to the reasoning engine's system prompt. |
| `reasoning.maxIterations` | `number` | Max orchestrator loop iterations. |
| `defaultModelId` | `string` | Deprecated alias for `models.implementer`; fallback model ID for agents that don't specify one. |
| `allowedModelIds` | `string[]` | If set, only these model IDs may be used. Unlisted models are rejected. |
| `allowedHarnessTypes` | `string[]` | If set, only these harness types may be used. Unlisted types are rejected. |
| `dataDir` | `string` | Directory for persisted data. Defaults to `~/.loom`. Also overridable via `LOOM_DATA_DIR` env var. |
| `seedFiles` | `string[]` | Files to seed into context on first run. Defaults to `["README.md", "PLAN.md"]`. |
| `testCommand` | `string` | Default test command for the `run_tests` tool. |
| `maxIterations` | `number` | Max orchestrator loop iterations (default: 100). |
| `roles` | `CreateRole[]` | Custom role presets. |
| `embed` | `EmbedFn` | Custom embedding function for context store (JS config only). |
| `harnessAdapters` | `Record<string, HarnessAdapter>` | Custom harness adapters (JS config only). |

### Allowlists

Use `allowedModelIds` and `allowedHarnessTypes` to restrict what the orchestrator can use. Without these, any model ID or registered harness type is permitted.

```json
{
  "models": { "advisor": "claude-opus-4-6", "implementer": "claude-sonnet-4-6" },
  "reasoning": { "engine": "claude-cli" },
  "allowedModelIds": ["claude-sonnet-4-6"],
  "allowedHarnessTypes": ["claude-code", "pi"]
}
```

If the reasoning engine attempts to `launch_agent` with a disallowed model or harness, the orchestrator throws an error with a clear message listing the allowed values.

### ZAI / Zhipu AI reasoning engine

Loom supports [Zhipu AI](https://bigmodel.cn) (ZAI) GLM models — including GLM-4 and the GLM-5.1 (Z1) series — as the orchestrator's reasoning engine via `@loom/reasoning-zai`. The engine uses an OpenAI-compatible SDK pointed at Zhipu's API, so it works wherever the `openai` package works.

Install the package and create a `loom.config.js`:

```js
import { ZaiReasoningEngine } from "@loom/reasoning-zai";

export default {
  reasoning: (roles) => new ZaiReasoningEngine(
    undefined,         // reads ZAI_API_KEY or ZHIPU_API_KEY from env
    "glm-z1-flash",    // GLM-5.1 (Z1 series); use "glm-4-flash" for GLM-4
    30_000,            // per-request timeout in ms
    roles,
    {
      defaultAgentModelId: "claude-sonnet-4-6",
      defaultHarnessType: "claude-code",
    }
  ),
};
```

Set your API key before running:

```bash
export ZAI_API_KEY="your-zhipu-api-key"
loom "build a REST API for managing todos"
```

Get an API key at [bigmodel.cn/usercenter/apikeys](https://bigmodel.cn/usercenter/apikeys).

**`ZaiReasoningEngine` constructor:**

| Parameter | Type | Default | Description |
|---|---|---|---|
| `apiKey` | `string \| undefined` | — | Reads `ZAI_API_KEY` or `ZHIPU_API_KEY` if omitted |
| `modelId` | `string` | `"glm-4-flash"` | Model ID (e.g. `"glm-z1-flash"` for GLM-5.1) |
| `timeoutMs` | `number` | `30000` | Per-request timeout in milliseconds |
| `roles` | `Role[]` | `[]` | Role definitions injected into the system prompt |
| `config.testCommand` | `string` | — | Test command for the `run_tests` tool |
| `config.maxIterations` | `number` | `100` | Max orchestrator iterations |
| `config.defaultAgentModelId` | `string` | — | Default model for launched agents |
| `config.defaultHarnessType` | `string` | `"claude-code"` | Default harness for launched agents |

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
| `@loom/loom-ui` | React + Tailwind web dashboard for real-time agent monitoring (`--ui`) |
| `@loom/reasoning-zai` | Zhipu AI (ZAI) GLM reasoning engine |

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

Loom is built on four composable primitives:

- **Harness** — the coding agent being orchestrated (Claude Code, Codex, OpenCode, Pi, etc.). Each harness wraps a different agent's CLI/protocol so Loom can launch and communicate with it uniformly.
- **Session** — the conversation history between the orchestrator and an agent. Sessions are portable across models, so you can pick up a conversation on a different LLM without losing context.
- **Context** — reusable snapshots of coding state (useful code, prior solutions, working patterns) that can be injected into future sessions. Think of them as living skills — real coding content that needs refreshing over time but carries valuable knowledge for solving problems.
- **Model** — the LLM driving each agent (e.g. `claude-opus-4-6`, `claude-sonnet-4-6`). Models can be swapped independently of the harness and session.

The orchestrator loop in `@loom/core` uses dependency injection through port interfaces, making each component pluggable and testable in isolation.

## Contributing

See [CONTRIBUTING.md](./CONTRIBUTING.md) for development setup and contribution guidelines.

## License

[MIT](./LICENSE) © t2o2
