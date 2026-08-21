import type { EmbeddingProvider, EmbedParams, EmbedResult } from "../types";
import { EMBEDDING_DIMENSIONS } from "../config";

/**
 * Genera un vector determinista y normalizado a partir de un hash simple del
 * texto — no es un embedding semántico real, pero es reproducible, lo que
 * permite escribir pruebas de recuperación/orden sin llamar a ningún
 * servicio externo. Textos idénticos producen siempre el mismo vector.
 */
function deterministicVector(text: string, dimensions: number): number[] {
  let seed = 0;
  for (let i = 0; i < text.length; i++) seed = (seed * 31 + text.charCodeAt(i)) >>> 0;

  const vector: number[] = [];
  for (let i = 0; i < dimensions; i++) {
    seed = (seed * 1103515245 + 12345) >>> 0;
    vector.push((seed / 0xffffffff) * 2 - 1);
  }

  const norm = Math.sqrt(vector.reduce((acc, v) => acc + v * v, 0)) || 1;
  return vector.map((v) => v / norm);
}

export class SimulatedEmbeddingProvider implements EmbeddingProvider {
  readonly name = "simulated";
  readonly dimensions = EMBEDDING_DIMENSIONS;

  async embed(params: EmbedParams): Promise<EmbedResult> {
    return {
      embeddings: params.texts.map((t) => deterministicVector(t, this.dimensions)),
      model: "simulated-embedding",
      dimensions: this.dimensions,
      tokensUsed: params.texts.reduce((acc, t) => acc + Math.max(1, Math.ceil(t.length / 4)), 0),
    };
  }
}
