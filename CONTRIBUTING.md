# Contributing to Loom

Thank you for your interest in contributing to Loom! This document provides guidelines and instructions for contributing.

## Development Setup

### Prerequisites

- **Node.js** ≥ 20
- **pnpm** ≥ 9

### Install & Build

```bash
pnpm install
pnpm build
```

### Run Tests

```bash
pnpm test          # run all tests
pnpm test:watch    # watch mode
```

### Other Commands

```bash
pnpm typecheck     # type-check all packages
pnpm lint          # eslint
```

## Project Structure

Loom is a pnpm monorepo. Each package lives under `packages/`:

| Package | Description |
|---|---|
| `@loom/core` | Domain models, port interfaces, orchestrator loop |
| `@loom/cli` | CLI entry point, DI wiring, commands |
| `@loom/sdk` | Programmatic API (`createLoom`) |
| `@loom/harness-claude` | Claude Code CLI adapter |
| `@loom/harness-oss` | Codex, OpenCode, Pi adapters |
| `@loom/reasoning-claude` | Claude CLI reasoning engine |
| `@loom/store-sqlite` | Session + role persistence (SQLite) |
| `@loom/store-lance` | Context store (LanceDB) |
| `@loom/source-git` | Git worktree isolation for agents |
| `@loom/runtime-docker` | Docker container runtime |
| `@loom/presets` | Default role definitions |
| `@loom/mcp-callback` | MCP callback server for agent↔orchestrator communication |

## How to Contribute

### Bug Reports

1. Search [existing issues](https://github.com/t2o2/loom/issues) to avoid duplicates.
2. Open a new issue using the **Bug Report** template.
3. Include reproduction steps, expected behavior, and your environment details.

### Feature Requests

1. Open an issue using the **Feature Request** template.
2. Describe the use case and proposed solution.

### Pull Requests

1. **Fork** the repository and create your branch from `main`.
2. Make your changes with clear, descriptive commit messages.
3. Add or update tests as needed.
4. Run the full check suite:
   ```bash
   pnpm typecheck && pnpm lint && pnpm test
   ```
5. Push your branch and open a pull request against `main`.
6. Fill in the PR template with a description of your changes.

### Code Style

- TypeScript strict mode across all packages.
- Follow existing ESLint rules (`pnpm lint`).
- Prefer explicit types over `any`.

## Architecture Overview

Loom orchestrates coding agents using four composable primitives:

1. **Harness** — the coding agent being orchestrated (Claude Code, Codex, OpenCode, Pi, etc.). Each harness wraps a different agent's CLI/protocol.
2. **Session** — the conversation history between orchestrator and agent. Sessions are portable across models, so you can continue a conversation on a different LLM.
3. **Context** — reusable snapshots of coding state (prior solutions, working patterns) that can be injected into future sessions. Like living skills — real coding content that needs refreshing but carries valuable knowledge.
4. **Model** — the LLM driving each agent. Models can be swapped independently of harness and session.

The orchestrator loop in `@loom/core` uses dependency injection through port interfaces, making each component pluggable and testable in isolation.

## License

By contributing, you agree that your contributions will be licensed under the [MIT License](./LICENSE).
