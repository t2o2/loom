import { makeLoomDeps } from "../deps.js";
import { printSessionSummary } from "../printer.js";

export async function cmdList(): Promise<void> {
  const { sessionStore } = await makeLoomDeps();
  const sessions = await sessionStore.listSessions();
  printSessionSummary(sessions);
}
