import type { EmbedFn } from "./store.js";

export function createLocalEmbedding(model = "jinaai/jina-embeddings-v2-base-code"): EmbedFn {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let pipelinePromise: Promise<any> | undefined;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function getPipeline(): Promise<any> {
    if (!pipelinePromise) {
      pipelinePromise = import("@xenova/transformers").then(({ env, pipeline }) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        if (process.env["HF_TOKEN"]) (env as any).accessToken = process.env["HF_TOKEN"];
        return pipeline("feature-extraction", model);
      });
    }
    return pipelinePromise;
  }

  return async (text: string): Promise<number[]> => {
    const pipe = await getPipeline();
    const out = await pipe(text, { pooling: "mean", normalize: true });
    return Array.from(out.data as Float32Array);
  };
}

export const localEmbedding: EmbedFn = createLocalEmbedding();
