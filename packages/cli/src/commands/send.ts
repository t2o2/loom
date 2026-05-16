import { resolve } from "path";
import { SqliteSessionStore } from "@loom/store-sqlite";
import { loadConfig } from "../config.js";

export async function cmdSend(partialId: string, content: string): Promise<void> {
  const workingDir = process.cwd();
  const config = await loadConfig(workingDir);

  const dataDir = process.env.LOOM_DATA_DIR
    ?? config.dataDir
    ?? resolve(workingDir, ".loom");

  const sessionStore = new SqliteSessionStore(resolve(dataDir, "sessions.db"));

  const sessions = await sessionStore.listSessions();
  const matches = sessions.filter((s) => s.id.startsWith(partialId));

  if (matches.length === 0) {
    console.error(`No session found matching: ${partialId}`);
    process.exit(1);
  }

  if (matches.length > 1) {
    console.error(`Ambiguous session ID prefix '${partialId}' — matches:`);
    for (const s of matches) {
      console.error(`  ${s.id.slice(0, 12)}  ${s.task.slice(0, 60)}`);
    }
    process.exit(1);
  }

  // matches.length === 1 guaranteed by checks above
  const session = matches[0]!;
  await sessionStore.appendEvent(session.id, {
    type: "user_message",
    content,
    timestamp: Date.now(),
  });

  console.log(`Message sent to session ${session.id.slice(0, 8)}: ${content}`);
}
