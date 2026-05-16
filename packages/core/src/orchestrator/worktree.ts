import { execFile } from "child_process";
import { promisify } from "util";
import { join } from "path";
import { tmpdir } from "os";
import type { SourceControl, IsolationHandle } from "./ports.js";

const exec = promisify(execFile);

async function isGitRepo(dir: string): Promise<boolean> {
  try {
    await exec("git", ["rev-parse", "--git-dir"], { cwd: dir });
    return true;
  } catch {
    return false;
  }
}

export interface WorktreeHandle extends IsolationHandle {
  readonly branch: string;
}

export async function createWorktree(
  baseDir: string,
  agentId: string,
): Promise<WorktreeHandle | null> {
  if (!(await isGitRepo(baseDir))) return null;

  const branch = `loom/agent-${agentId.slice(0, 8)}`;
  const path = join(tmpdir(), `loom-${agentId.slice(0, 8)}`);

  await exec("git", ["worktree", "add", "-b", branch, path], { cwd: baseDir });

  return {
    path,
    branch,
    async remove() {
      try {
        await exec("git", ["worktree", "remove", "--force", path], { cwd: baseDir });
      } catch {
        // already gone
      }
      try {
        await exec("git", ["branch", "-D", branch], { cwd: baseDir });
      } catch {
        // already deleted
      }
    },
  };
}

export async function mergeWorktree(
  baseDir: string,
  branch: string,
  commitMessage?: string,
): Promise<{ merged: boolean; output: string }> {
  const msg = commitMessage ?? `Merge agent work from ${branch}`;
  try {
    const { stdout } = await exec(
      "git",
      ["merge", "--no-ff", branch, "-m", msg],
      { cwd: baseDir },
    );
    return { merged: true, output: stdout };
  } catch (err) {
    const output = err instanceof Error ? err.message : String(err);
    return { merged: false, output };
  }
}

interface GitIsolationHandle extends IsolationHandle {
  readonly branch: string;
}

export class GitSourceControl implements SourceControl {
  async createIsolation(baseDir: string, agentId: string): Promise<GitIsolationHandle | null> {
    const handle = await createWorktree(baseDir, agentId);
    return handle;
  }

  async mergeIsolation(
    baseDir: string,
    handle: IsolationHandle,
    commitMessage?: string,
  ): Promise<{ merged: boolean; output: string }> {
    const { branch } = handle as GitIsolationHandle;
    return mergeWorktree(baseDir, branch, commitMessage);
  }
}
