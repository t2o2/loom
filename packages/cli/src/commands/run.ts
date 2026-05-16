import { runOrchestrator, DEFAULT_MAX_ITERATIONS } from "@loom/core";
import { makeLoomDeps } from "../deps.js";
import { printBanner, printEvent, printFinished } from "../printer.js";
import { bootstrapProjectContext } from "../bootstrap-context.js";
import { LoomWsServer } from "../ws-server.js";
import type { TuiHandle } from "../tui/index.js";
import { createRequire } from "module";
import { dirname, join, resolve } from "path";
import { spawn } from "child_process";

const WS_PORT = 4400;

function openBrowser(url: string): void {
  const cmd = process.platform === "darwin" ? "open"
    : process.platform === "win32" ? "start"
    : "xdg-open";
  spawn(cmd, [url], { stdio: "ignore", detached: true }).unref();
}

function resolveUiDist(): string {
  const req = createRequire(import.meta.url);
  const pkgJson = req.resolve("@loom/loom-ui/package.json");
  return join(dirname(pkgJson), "dist");
}

export interface RunOpts {
  ui?: boolean;
  tui?: boolean;
}

async function startUiServer(opts: RunOpts): Promise<void> {
  const distDir = resolveUiDist();
  const useTui = opts.tui === true;
  const wsServer = new LoomWsServer(WS_PORT, distDir);

  try {
    await wsServer.start();
    const url = `http://localhost:${WS_PORT}`;
    console.log(`\nUI running at ${url}\n`);
    if (opts.ui) openBrowser(url);
    if (useTui) {
      const { launchTui } = await import("../tui/index.js");
      launchTui(`ws://127.0.0.1:${WS_PORT}`);
    }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes("EADDRINUSE")) {
      console.warn(`Warning: port ${WS_PORT} already in use — skipping UI server`);
      return;
    }
    throw err;
  }

  await new Promise<void>((resolve) => {
    process.once("SIGINT", () => {
      wsServer.close();
      resolve();
    });
  });
}

export async function cmdRun(task: string, opts: RunOpts = {}): Promise<void> {
  const useTui = opts.tui === true;

  // UI-only mode: no task provided — start the server and wait for Ctrl+C
  if (!task) {
    if (!opts.ui && !useTui) {
      console.error("No task provided. Usage: loom <task> [--ui|-u|--tui]");
      process.exit(1);
    }
    await startUiServer(opts);
    return;
  }

  const workingDir = process.cwd();
  const { orchestratorDeps, config, dataDir } = await makeLoomDeps(workingDir);

  if (!useTui) {
    printBanner("run", task);
  }

  let wsServer: LoomWsServer | undefined;
  let tui: TuiHandle | undefined;

  if (opts.ui || useTui) {
    const distDir = resolveUiDist();
    wsServer = new LoomWsServer(WS_PORT, distDir);
    try {
      await wsServer.start();
      if (opts.ui) {
        const url = `http://localhost:${WS_PORT}`;
        console.log(`\nUI running at ${url}\n`);
        openBrowser(url);
      }
      if (useTui) {
        const { launchTui } = await import("../tui/index.js");
        tui = launchTui(`ws://127.0.0.1:${WS_PORT}`);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes("EADDRINUSE")) {
        if (!useTui) {
          console.warn(`Warning: port ${WS_PORT} already in use — skipping UI server`);
        }
        wsServer = undefined;
      } else {
        throw err;
      }
    }
  }

  await bootstrapProjectContext(
    orchestratorDeps.contextStore,
    workingDir,
    config.seedFiles,
    resolve(dataDir, ".bootstrap-complete"),
  );

  const result = await runOrchestrator(task, orchestratorDeps, {
    workingDir,
    maxIterations: config.maxIterations ?? DEFAULT_MAX_ITERATIONS,
    onEvent: (event) => {
      if (!useTui) printEvent(event);
      wsServer?.broadcastEvent(event);
    },
    onSnapshot: (snapshot) => {
      wsServer?.broadcastSnapshot(snapshot);
    },
    ...(wsServer ? { commandBus: wsServer } : {}),
  });

  tui?.cleanup();
  wsServer?.close();
  if (!useTui) printFinished(result);
}
