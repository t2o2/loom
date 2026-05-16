# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2025-05-16

### Added
- Core orchestrator loop with four composable primitives (Context, Session, Harness, Model)
- `@loom/cli` — CLI with `loom`, `loom chat`, `loom list`, `loom resume` commands
- `@loom/sdk` — Programmatic API via `createLoom()`
- `@loom/harness-claude` — Claude Code CLI adapter
- `@loom/harness-oss` — Codex, OpenCode, Pi adapters
- `@loom/reasoning-claude` — Claude CLI reasoning engine
- `@loom/store-sqlite` — Session and role persistence with SQLite
- `@loom/store-lance` — Context store with LanceDB (RAG retrieval)
- `@loom/source-git` — Git worktree isolation for agents
- `@loom/runtime-docker` — Docker container runtime
- `@loom/presets` — Default role definitions (implementer, fixer, refactorer, reviewer, tester, planner, debugger, researcher)
- `@loom/mcp-callback` — MCP callback server for agent↔orchestrator communication
- Model and harness allowlists for security
- `loom.config.json` and `loom.config.js` configuration support
- Auto-merge worktrees and auto-commit uncommitted changes before merge
- Activity-based idle timeout for agent processes
