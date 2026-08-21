import type { EmbeddingProvider, EmbedParams, EmbedResult } from "../types";
import { aiConfig, EMBEDDING_DIMENSIONS } from "../config";
import { AIProviderError } from "../errors";

// Voyage AI no publica un SDK oficial de Node.js/TypeScript (confirmado en su
// documentación, 2026-08-21) — se llama al endpoint REST directamente. Ver
// docs/AI_PROVIDERS.md para el modelo/dimensión verificados.
const VOYAGE_ENDPOINT = "https://api.voyageai.com/v1/embeddings";

type VoyageResponse = {
  data: Array<{ embedding: number[] }>;
  usage: { total_tokens: number };
};

export class VoyageEmbeddingProvider implements EmbeddingProvider {
  readonly name = "voyage";
  readonly dimensions = EMBEDDING_DIMENSIONS;

  async embed(params: EmbedParams): Promise<EmbedResult> {
    let response: Response;
    try {
      response = await fetch(VOYAGE_ENDPOINT, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${aiConfig.VOYAGE_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: aiConfig.EMBEDDING_MODEL,
          input: params.texts,
          output_dimension: this.dimensions,
        }),
        signal: params.signal,
      });
    } catch (err) {
      throw new AIProviderError("Error de red al llamar a Voyage AI.", true, err);
    }

    if (!response.ok) {
      const retryable = response.status === 429 || response.status >= 500;
      throw new AIProviderError(`Error de Voyage AI (código ${response.status}).`, retryable);
    }

    const data = (await response.json()) as VoyageResponse;

    return {
      embeddings: data.data.map((d) => d.embedding),
      model: aiConfig.EMBEDDING_MODEL,
      dimensions: this.dimensions,
      tokensUsed: data.usage.total_tokens,
    };
  }
}
