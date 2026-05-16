export interface ProviderModelDefinition {
  harnessType: string;
  modelId: string;
  label: string;
  description?: string;
  isDefault?: boolean;
}

/** A provider that can be queried for availability and models. */
export interface ProviderEntry {
  harnessType: string;
  /** Binary name or path used for detection. */
  executableName: string;
  isAvailable(): Promise<boolean>;
  listModels(): Promise<ProviderModelDefinition[]>;
}

/** A provider confirmed to be installed with its model list resolved. */
export interface AvailableProvider {
  harnessType: string;
  models: ProviderModelDefinition[];
}
