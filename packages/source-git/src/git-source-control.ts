import { execFile } from "child_process";
import { promisify } from "util";
import { join } from "path";
import { tmpdir } from "os";
import { randomBytes } from "crypto";
import { rmSync, existsSync } from "fs";
import type { SourceControl, IsolationHandle, MergeResult } from "@loom/core";

const exec = promisify(execFile);

async function isGitRepo(dir: string): Promise<boolean> {
  try {
    await exec("git", ["rev-parse", "--git-dir"], { cwd: dir });
    return true;
  } catch {
    return false;
  }
}

interface WorktreeHandle extends IsolationHandle {
  readonly branch: string;
}

async function createWorktree(baseDir: string, agentId: string): Promise<WorktreeHandle | null> {
  if (!(await isGitRepo(baseDir))) return null;

  // Include a random suffix so the same agent can run multiple concurrent
  // tasks without colliding on branch / directory names.
  const nonce = randomBytes(4).toString("hex");
  const slug = `${agentId.slice(0, 8)}-${nonce}`;
  const branch = `loom/agent-${slug}`;
  const path = join(tmpdir(), `loom-${slug}`);

  // Clean up stale worktree / branch / directory from a previous run.
  // If a prior process crashed or was killed, the worktree, branch, and
  // temp directory may still be registered.  Removing them first avoids
  // "already exists" fatal errors.
  try {
    await exec("git", ["worktree", "remove", "--force", path], { cwd: baseDir });
  } catch {
    // not a registered worktree — that's fine
  }
  try {
    await exec("git", ["branch", "-D", branch], { cwd: baseDir });
  } catch {
    // branch doesn't exist — that's fine
  }
  if (existsSync(path)) {
    rmSync(path, { recursive: true, force: true });
  }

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

async function hasUncommittedChanges(worktreePath: string): Promise<boolean> {
  try {
    await exec("git", ["diff", "--quiet"], { cwd: worktreePath });
    await exec("git", ["diff", "--cached", "--quiet"], { cwd: worktreePath });
    // Also check untracked files
    const { stdout } = await exec("git", ["ls-files", "--others", "--exclude-standard"], { cwd: worktreePath });
    return stdout.trim().length > 0;
  } catch {
    // git diff --quiet exits with 1 when there are differences
    return true;
  }
}

async function autoCommitWorktree(
  worktreePath: string,
  branch: string,
  commitMessage?: string,
): Promise<{ committed: boolean; output: string }> {
  const hasChanges = await hasUncommittedChanges(worktreePath);
  if (!hasChanges) {
    return { committed: false, output: "No uncommitted changes" };
  }
  const message = commitMessage ?? `loom: auto-commit agent work (${branch})`;
  try {
    await exec("git", ["add", "-A"], { cwd: worktreePath });
    const { stdout } = await exec(
      "git", ["commit", "-m", message, "--allow-empty"],
      { cwd: worktreePath },
    );
    return { committed: true, output: stdout };
  } catch (err) {
    const output = err instanceof Error ? err.message : String(err);
    return { committed: false, output };
  }
}

async function getConflictedFiles(baseDir: string): Promise<string[]> {
  try {
    const { stdout } = await exec("git", ["diff", "--name-only", "--diff-filter=U"], { cwd: baseDir });
    return stdout.trim().split("\n").filter(Boolean).map(f => join(baseDir, f));
  } catch {
    return [];
  }
}

async function mergeWorktree(
  baseDir: string,
  worktreePath: string,
  branch: string,
  commitMessage?: string,
): Promise<{ merged: boolean; output: string; conflicts?: string[] }> {
  // Auto-commit any uncommitted agent work before merging.
  // Agents often leave changes uncommitted; without this, git merge
  // reports "Already up to date" and the work is silently lost.
  const autoCommit = await autoCommitWorktree(worktreePath, branch, commitMessage);
  if (autoCommit.committed) {
    // no-op: committed successfully
  } else if (autoCommit.output !== "No uncommitted changes") {
    return { merged: false, output: `Failed to auto-commit: ${autoCommit.output}` };
  }

  const msg = commitMessage ?? `Merge agent work from ${branch}`;

  // 1. Try standard --no-ff merge
  try {
    const { stdout } = await exec("git", ["merge", "--no-ff", branch, "-m", msg], { cwd: baseDir });
    return { merged: true, output: stdout };
  } catch (err) {
    const output = err instanceof Error ? err.message : String(err);
    // git emits CONFLICT to stdout, which Node exposes on error.stdout
    const combinedOutput = output + ((err as any)?.stdout ?? "");

    // 2. "empty head" — base has no commits, use fast-forward instead
    if (combinedOutput.includes("empty head")) {
      try {
        const { stdout } = await exec("git", ["merge", "--ff", branch], { cwd: baseDir });
        return { merged: true, output: `Fast-forwarded into empty head: ${stdout}` };
      } catch (ffErr) {
        const ffOutput = ffErr instanceof Error ? ffErr.message : String(ffErr);
        return { merged: false, output: `Fast-forward into empty head also failed: ${ffOutput}` };
      }
    }

    // 3. Merge conflict — leave conflicted state for caller to resolve
    if (combinedOutput.includes("CONFLICT") || combinedOutput.includes("Merge conflict")) {
      const conflicts = await getConflictedFiles(baseDir);
      if (conflicts.length > 0) {
        return {
          merged: false,
          output: `Merge conflict in ${conflicts.length} file(s): ${conflicts.map(f => f.replace(baseDir + "/", "")).join(", ")}`,
          conflicts,
        };
      }
    }

    return { merged: false, output };
  }
}

export class GitSourceControl implements SourceControl {
  async createIsolation(baseDir: string, agentId: string): Promise<WorktreeHandle | null> {
    return createWorktree(baseDir, agentId);
  }

  async mergeIsolation(
    baseDir: string,
    handle: IsolationHandle,
    commitMessage?: string,
  ): Promise<MergeResult> {
    const { branch, path: worktreePath } = handle as WorktreeHandle;
    return mergeWorktree(baseDir, worktreePath, branch, commitMessage);
  }

  async completeMerge(baseDir: string, commitMessage?: string): Promise<{ merged: boolean; output: string }> {
    const msg = commitMessage ?? "Merge (resolved conflicts)";
    try {
      await exec("git", ["add", "-A"], { cwd: baseDir });
      const { stdout } = await exec("git", ["commit", "--no-edit"], { cwd: baseDir });
      // Rename the merge commit if a custom message was provided
      if (commitMessage) {
        try {
          await exec("git", ["commit", "--amend", "-m", msg], { cwd: baseDir });
        } catch {
          // amend is best-effort
        }
      }
      return { merged: true, output: stdout };
    } catch (err) {
      const output = err instanceof Error ? err.message : String(err);
      return { merged: false, output };
    }
  }

  async abortMerge(baseDir: string): Promise<void> {
    try {
      await exec("git", ["merge", "--abort"], { cwd: baseDir });
    } catch {
      // not in a merge state — that's fine
    }
  }
}
