import { aiConfig } from "./config";
import { VoyageEmbeddingProvider } from "./providers/voyage";
import { SimulatedEmbeddingProvider } from "./providers/simulated-embeddings";
import { estimateEmbeddingCostUsd } from "./cost";
import type { EmbeddingProvider } from "./types";

function buildProvider(): EmbeddingProvider {
  if (aiConfig.EMBEDDING_PROVIDER === "voyage") return new VoyageEmbeddingProvider();
  return new SimulatedEmbeddingProvider();
}

let cachedProvider: EmbeddingProvider | null = null;

/** Selección de proveedor mediante EMBEDDING_PROVIDER — nunca se instancia un proveedor concreto fuera de aquí. */
export function getEmbeddingProvider(): EmbeddingProvider {
  if (!cachedProvider) cachedProvider = buildProvider();
  return cachedProvider;
}

export async function embedTexts(texts: string[], signal?: AbortSignal) {
  const provider = getEmbeddingProvider();
  const result = await provider.embed({ texts, signal });
  return { ...result, costUsd: estimateEmbeddingCostUsd(result.model, result.tokensUsed) };
}
