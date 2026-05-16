export interface ParsedArgs {
  ui: boolean;
  tui: boolean;
  args: string[];
}

const UI_FLAGS = new Set(["--ui", "-u"]);
const TUI_FLAGS = new Set(["--tui"]);

export function parseArgs(rawArgs: string[]): ParsedArgs {
  const ui = rawArgs.some((a) => UI_FLAGS.has(a));
  const tui = rawArgs.some((a) => TUI_FLAGS.has(a));
  const args = rawArgs.filter((a) => !UI_FLAGS.has(a) && !TUI_FLAGS.has(a));
  return { ui, tui, args };
}
