import { detectAllProviders } from "../provider-catalog.js";

export async function cmdProviders(): Promise<void> {
  const providers = await detectAllProviders();

  if (providers.length === 0) {
    console.log("No coding agent binaries detected in PATH.");
    return;
  }

  for (const provider of providers) {
    const modelCount = provider.models.length;
    const suffix = modelCount === 0 ? "(no models listed)" : `${modelCount} model${modelCount === 1 ? "" : "s"}`;
    console.log(`\n${provider.harnessType}  [${suffix}]`);
    for (const model of provider.models) {
      const marker = model.isDefault ? " *" : "  ";
      const desc = model.description ? `  — ${model.description}` : "";
      console.log(`${marker} ${model.modelId}${desc}`);
    }
  }
  console.log("");
}
