import Dockerode from "dockerode";
import type { ContainerRuntime, ContainerSpec, ContainerHandle } from "@loom/core";

export class DockerContainerHandle implements ContainerHandle {
  containerId: string;
  private container: Dockerode.Container;

  constructor(containerId: string, container: Dockerode.Container) {
    this.containerId = containerId;
    this.container = container;
  }

  async exec(command: string[]): Promise<{ stdout: string; stderr: string; exitCode: number }> {
    const exec = await this.container.exec({
      Cmd: command,
      AttachStdout: true,
      AttachStderr: true,
    });

    const stream = await exec.start({ hijack: true, stdin: false });

    return new Promise((resolve, reject) => {
      let stdout = "";
      let stderr = "";

      stream.on("data", (chunk: Buffer) => {
        const header = chunk.readUInt8(0);
        const payload = chunk.slice(8).toString("utf8");
        if (header === 1) stdout += payload;
        else stderr += payload;
      });

      stream.on("end", () => {
        exec.inspect().then((info) => {
          resolve({ stdout, stderr, exitCode: info.ExitCode ?? 0 });
        }).catch(reject);
      });

      stream.on("error", reject);
    });
  }

  async destroy(): Promise<void> {
    try {
      await this.container.stop({ t: 5 });
    } catch {
      // already stopped
    }
    await this.container.remove({ force: true });
  }
}

export class DockerRuntime implements ContainerRuntime {
  private docker: Dockerode;

  constructor(socketPath?: string) {
    this.docker = socketPath ? new Dockerode({ socketPath }) : new Dockerode();
  }

  async create(spec: ContainerSpec): Promise<ContainerHandle> {
    const container = await this.docker.createContainer({
      Image: spec.image,
      WorkingDir: spec.workingDir ?? "/workspace",
      Env: spec.env
        ? Object.entries(spec.env).map(([k, v]) => `${k}=${v}`)
        : [],
      HostConfig: {
        Binds: spec.mounts?.map(
          (m) => `${m.hostPath}:${m.containerPath}${m.readOnly ? ":ro" : ""}`,
        ),
        AutoRemove: false,
      },
      Cmd: ["sleep", "infinity"],
      Tty: false,
    });

    await container.start();
    return new DockerContainerHandle(container.id, container);
  }

  async list(): Promise<string[]> {
    const containers = await this.docker.listContainers();
    return containers.map((c) => c.Id);
  }
}
