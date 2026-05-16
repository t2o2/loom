import { describe, expect, it, afterEach } from "vitest";
import { execFile } from "child_process";
import { promisify } from "util";
import { mkdtempSync, rmSync, existsSync, writeFileSync, readFileSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { GitSourceControl } from "./git-source-control.js";

const exec = promisify(execFile);

function makeTempDir(): string {
  return mkdtempSync(join(tmpdir(), "loom-test-"));
}

async function initGitRepo(dir: string): Promise<void> {
  await exec("git", ["init"], { cwd: dir });
  await exec("git", ["config", "user.email", "test@loom.dev"], { cwd: dir });
  await exec("git", ["config", "user.name", "Loom Test"], { cwd: dir });
  // Create an initial commit so we have something to branch from
  writeFileSync(join(dir, "README.md"), "# test repo\n");
  await exec("git", ["add", "README.md"], { cwd: dir });
  await exec("git", ["commit", "-m", "initial commit"], { cwd: dir });
}

describe("GitSourceControl", () => {
  const cleanupDirs: string[] = [];

  afterEach(() => {
    for (const dir of cleanupDirs) {
      try { rmSync(dir, { recursive: true, force: true }); } catch { /* already gone */ }
    }
    cleanupDirs.length = 0;
  });

  function tempDir(): string {
    const dir = makeTempDir();
    cleanupDirs.push(dir);
    return dir;
  }

  it("creates an isolation worktree", async () => {
    const repo = tempDir();
    await initGitRepo(repo);
    const sc = new GitSourceControl();

    // Use a unique agent ID to avoid worktree path collisions
    const agentId = `test-${Date.now()}`;
    const handle = await sc.createIsolation(repo, agentId);
    expect(handle).not.toBeNull();
    expect(handle!.path).toContain("loom-");

    // The worktree should be a real directory
    expect(existsSync(handle!.path)).toBe(true);

    // Cleanup
    await handle!.remove();
    expect(existsSync(handle!.path)).toBe(false);
  });

  it("returns null when not a git repo", async () => {
    const dir = tempDir();
    const sc = new GitSourceControl();
    const handle = await sc.createIsolation(dir, "test-agent");
    expect(handle).toBeNull();
  });

  it("auto-commits uncommitted changes before merge", async () => {
    const repo = tempDir();
    await initGitRepo(repo);
    const sc = new GitSourceControl();

    const handle = await sc.createIsolation(repo, `impl-agent-${Date.now()}`);
    expect(handle).not.toBeNull();

    // Simulate agent work: write a file in the worktree WITHOUT committing
    writeFileSync(join(handle!.path, "feature.ts"), "export const FEATURE = true;\n");

    // Verify the worktree has uncommitted changes
    const { stdout: statusBefore } = await exec("git", ["status", "--porcelain"], { cwd: handle!.path });
    expect(statusBefore.trim()).toContain("feature.ts");

    // Merge should auto-commit and succeed
    const result = await sc.mergeIsolation(repo, handle!, "feat: new feature");
    expect(result.merged).toBe(true);

    // The file should now exist in the main repo
    expect(existsSync(join(repo, "feature.ts"))).toBe(true);
    expect(readFileSync(join(repo, "feature.ts"), "utf-8")).toContain("FEATURE = true");

    // Cleanup
    await handle!.remove();
  });

  it("merges already-committed agent work", async () => {
    const repo = tempDir();
    await initGitRepo(repo);
    const sc = new GitSourceControl();

    const handle = await sc.createIsolation(repo, `impl-agent-cm-${Date.now()}`);
    expect(handle).not.toBeNull();

    // Simulate agent that commits its own work
    writeFileSync(join(handle!.path, "committed.ts"), "export const COMMITTED = true;\n");
    await exec("git", ["add", "-A"], { cwd: handle!.path });
    await exec("git", ["commit", "-m", "agent: implement feature"], { cwd: handle!.path });

    const result = await sc.mergeIsolation(repo, handle!, "Merge committed agent work");
    expect(result.merged).toBe(true);
    expect(existsSync(join(repo, "committed.ts"))).toBe(true);

    await handle!.remove();
  });

  it("merge succeeds when worktree has no changes", async () => {
    const repo = tempDir();
    await initGitRepo(repo);
    const sc = new GitSourceControl();

    const handle = await sc.createIsolation(repo, `impl-agent-no-${Date.now()}`);
    expect(handle).not.toBeNull();

    // No changes made — merge should still succeed ("Already up to date")
    const result = await sc.mergeIsolation(repo, handle!);
    expect(result.merged).toBe(true);

    await handle!.remove();
  });

  it("uses commitMessage for the auto-commit when provided", async () => {
    const repo = tempDir();
    await initGitRepo(repo);
    const sc = new GitSourceControl();

    const handle = await sc.createIsolation(repo, `impl-agent-msg-${Date.now()}`);
    expect(handle).not.toBeNull();

    writeFileSync(join(handle!.path, "work.ts"), "export const WORK = true;\n");

    const result = await sc.mergeIsolation(repo, handle!, "feat: implement the thing");
    expect(result.merged).toBe(true);

    // The auto-commit on the worktree branch should use the provided message
    const { stdout: log } = await exec(
      "git", ["log", "--oneline", (handle as { branch: string }).branch],
      { cwd: repo },
    );
    expect(log).toContain("feat: implement the thing");

    await handle!.remove();
  });

  it("falls back to branch-based message when no commitMessage provided", async () => {
    const repo = tempDir();
    await initGitRepo(repo);
    const sc = new GitSourceControl();

    const handle = await sc.createIsolation(repo, `impl-agent-fb-${Date.now()}`);
    expect(handle).not.toBeNull();

    writeFileSync(join(handle!.path, "work.ts"), "export const WORK = true;\n");

    const result = await sc.mergeIsolation(repo, handle!);
    expect(result.merged).toBe(true);

    const { stdout: log } = await exec(
      "git", ["log", "--oneline", (handle as { branch: string }).branch],
      { cwd: repo },
    );
    expect(log).toContain("loom: auto-commit agent work");

    await handle!.remove();
  });

  it("merges into empty head using fast-forward", async () => {
    const repo = tempDir();
    // Initialize git repo WITHOUT an initial commit (empty HEAD)
    await exec("git", ["init"], { cwd: repo });
    await exec("git", ["config", "user.email", "test@loom.dev"], { cwd: repo });
    await exec("git", ["config", "user.name", "Loom Test"], { cwd: repo });
    const sc = new GitSourceControl();

    const handle = await sc.createIsolation(repo, `impl-agent-empty-${Date.now()}`);
    expect(handle).not.toBeNull();

    // Agent creates a file and commits in the worktree
    writeFileSync(join(handle!.path, "feature.ts"), "export const FEATURE = true;\n");
    await exec("git", ["add", "-A"], { cwd: handle!.path });
    await exec("git", ["commit", "-m", "agent: add feature"], { cwd: handle!.path });

    // Merge should succeed via fast-forward fallback
    const result = await sc.mergeIsolation(repo, handle!, "auto-merge into empty head");
    expect(result.merged).toBe(true);
    expect(result.output).toContain("Fast-forwarded");

    // File should exist in the main repo
    expect(existsSync(join(repo, "feature.ts"))).toBe(true);
    expect(readFileSync(join(repo, "feature.ts"), "utf-8")).toContain("FEATURE = true");

    await handle!.remove();
  });

  it("reports conflicts without auto-resolving", async () => {
    const repo = tempDir();
    await initGitRepo(repo);
    const sc = new GitSourceControl();

    // Create initial content that both sides will modify
    writeFileSync(join(repo, "shared.ts"), "export const VALUE = 1;\n");
    await exec("git", ["add", "-A"], { cwd: repo });
    await exec("git", ["commit", "-m", "add shared file"], { cwd: repo });

    // Create the worktree first (branches from current HEAD)
    const handle = await sc.createIsolation(repo, `impl-agent-conflict-${Date.now()}`);
    expect(handle).not.toBeNull();

    // Agent modifies the file in the worktree
    writeFileSync(join(handle!.path, "shared.ts"), "export const VALUE = 2; // agent change\n");
    await exec("git", ["add", "-A"], { cwd: handle!.path });
    await exec("git", ["commit", "-m", "agent: modify shared"], { cwd: handle!.path });

    // Modify the same file in the base repo (diverges from shared ancestor)
    writeFileSync(join(repo, "shared.ts"), "export const VALUE = 3; // base change\n");
    await exec("git", ["add", "-A"], { cwd: repo });
    await exec("git", ["commit", "-m", "base: modify shared"], { cwd: repo });

    // Merge should report the conflict for external resolution
    const result = await sc.mergeIsolation(repo, handle!, "Merge with conflict");
    expect(result.merged).toBe(false);
    expect(result.conflicts).toBeDefined();
    expect(result.conflicts!.length).toBe(1);
    expect(result.conflicts![0]).toContain("shared.ts");

    // Clean up the pending merge
    await sc.abortMerge(repo);
    await handle!.remove();
  });

  it("completeMerge finishes a pending merge after manual conflict resolution", async () => {
    const repo = tempDir();
    await initGitRepo(repo);
    const sc = new GitSourceControl();

    // Create diverging history
    writeFileSync(join(repo, "shared.ts"), "export const VALUE = 1;\n");
    await exec("git", ["add", "-A"], { cwd: repo });
    await exec("git", ["commit", "-m", "add shared file"], { cwd: repo });

    const handle = await sc.createIsolation(repo, `impl-agent-cm-${Date.now()}`);
    expect(handle).not.toBeNull();

    writeFileSync(join(handle!.path, "shared.ts"), "export const VALUE = 2; // agent\n");
    await exec("git", ["add", "-A"], { cwd: handle!.path });
    await exec("git", ["commit", "-m", "agent change"], { cwd: handle!.path });

    writeFileSync(join(repo, "shared.ts"), "export const VALUE = 3; // base\n");
    await exec("git", ["add", "-A"], { cwd: repo });
    await exec("git", ["commit", "-m", "base change"], { cwd: repo });

    // Start merge (will conflict)
    const mergeResult = await sc.mergeIsolation(repo, handle!, "Merge agent");
    expect(mergeResult.merged).toBe(false);
    expect(mergeResult.conflicts).toBeDefined();

    // Manually resolve the conflict (simulate AI resolution)
    writeFileSync(join(repo, "shared.ts"), "export const VALUE = 2; // merged resolution\n");

    // Complete the merge
    const completeResult = await sc.completeMerge(repo, "Merge agent (conflict resolved)");
    expect(completeResult.merged).toBe(true);

    // File should have our resolved content
    expect(readFileSync(join(repo, "shared.ts"), "utf-8")).toContain("merged resolution");

    // Verify merge commit exists
    const { stdout: log } = await exec("git", ["log", "--oneline", "-3"], { cwd: repo });
    expect(log).toContain("Merge agent (conflict resolved)");

    await handle!.remove();
  });

  it("auto-commits both modified and untracked files", async () => {
    const repo = tempDir();
    await initGitRepo(repo);
    const sc = new GitSourceControl();

    const handle = await sc.createIsolation(repo, `impl-agent-mx-${Date.now()}`);
    expect(handle).not.toBeNull();

    // Modify existing file
    writeFileSync(join(handle!.path, "README.md"), "# modified by agent\n");
    // Add new untracked file
    writeFileSync(join(handle!.path, "new-file.ts"), "export const NEW = true;\n");

    const result = await sc.mergeIsolation(repo, handle!);
    expect(result.merged).toBe(true);
    expect(readFileSync(join(repo, "README.md"), "utf-8")).toBe("# modified by agent\n");
    expect(existsSync(join(repo, "new-file.ts"))).toBe(true);

    await handle!.remove();
  });
});
