import { describe, expect, it } from "vitest";
import { DockerRuntime } from "./runtime.js";

// These tests require Docker daemon running — skip in CI
const describeIf = process.env["CI"] ? describe.skip : describe;

describeIf("DockerRuntime", () => {
  it("creates a container, runs a command, and destroys it", async () => {
    const runtime = new DockerRuntime();

    const handle = await runtime.create({
      image: "alpine:latest",
      workingDir: "/workspace",
    });

    expect(handle.containerId).toBeTruthy();

    const result = await handle.exec(["echo", "hello from docker"]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout.trim()).toBe("hello from docker");

    await handle.destroy();
  }, 30_000);

  it("lists running containers", async () => {
    const runtime = new DockerRuntime();
    const ids = await runtime.list();
    expect(Array.isArray(ids)).toBe(true);
  });
});
