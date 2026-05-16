export interface ContainerSpec {
  image: string;
  env?: Record<string, string>;
  workingDir?: string;
  mounts?: Array<{ hostPath: string; containerPath: string; readOnly?: boolean }>;
}

export interface ContainerHandle {
  containerId: string;
  exec(command: string[]): Promise<{ stdout: string; stderr: string; exitCode: number }>;
  destroy(): Promise<void>;
}

export interface ContainerRuntime {
  create(spec: ContainerSpec): Promise<ContainerHandle>;
  list(): Promise<string[]>;
}
