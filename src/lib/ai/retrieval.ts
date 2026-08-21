import type { Prisma } from "@prisma/client";

type TxClient = Prisma.TransactionClient;

// Ajustables sin tocar el resto del pipeline si se necesita afinar la calidad
// de recuperación más adelante.
const MAX_RETRIEVED_CHUNKS = 6;
const MIN_RELEVANCE_SCORE = 0.2; // similitud de coseno (0 a 1); por debajo se descarta como no relevante
const MAX_CONTEXT_CHARS_PER_CHUNK_BUDGET = 6000; // ~1500 tokens de fragmentos, deja margen para el resto del prompt

function toVectorLiteral(embedding: number[]): string {
  return `[${embedding.join(",")}]`;
}

export type RetrievedChunk = {
  chunkId: string;
  sourceId: string;
  sourceTitle: string;
  sourceType: "MANUAL" | "FILE";
  chunkIndex: number;
  content: string;
  similarity: number;
};

/**
 * Búsqueda semántica por similitud de coseno, limitada estrictamente al
 * proyecto activo. El filtro por `project_id`/`organization_id` es
 * explícito a propósito (mismo patrón que el resto de la capa de datos
 * desde Fase 1): RLS ya aísla por organización, pero no sabe de
 * "proyectos", así que sin este filtro un chunk de OTRO proyecto de la
 * misma organización podría colarse.
 */
export async function retrieveRelevantChunks(
  tx: TxClient,
  params: { projectId: string; organizationId: string; queryEmbedding: number[] }
): Promise<RetrievedChunk[]> {
  const vectorLiteral = toVectorLiteral(params.queryEmbedding);

  const rows = await tx.$queryRaw<
    Array<{
      id: string;
      source_id: string;
      source_title: string;
      source_type: "MANUAL" | "FILE";
      chunk_index: number;
      content: string;
      similarity: number;
    }>
  >`
    SELECT
      c.id,
      c.source_id,
      s.title AS source_title,
      s.source_type AS source_type,
      c.chunk_index,
      c.content,
      1 - (c.embedding <=> ${vectorLiteral}::vector) AS similarity
    FROM brain_source_chunks c
    JOIN brain_sources s ON s.id = c.source_id
    WHERE c.project_id = ${params.projectId}
      AND c.organization_id = ${params.organizationId}
      AND c.embedding IS NOT NULL
    ORDER BY c.embedding <=> ${vectorLiteral}::vector
    LIMIT ${MAX_RETRIEVED_CHUNKS}
  `;

  const relevant = rows
    .filter((r) => r.similarity >= MIN_RELEVANCE_SCORE)
    .map((r) => ({
      chunkId: r.id,
      sourceId: r.source_id,
      sourceTitle: r.source_title,
      sourceType: r.source_type,
      chunkIndex: r.chunk_index,
      content: r.content,
      similarity: r.similarity,
    }));

  // Límite de contexto: se incluyen los fragmentos de mayor similitud hasta
  // agotar el presupuesto de caracteres, nunca todos indiscriminadamente.
  const budgeted: RetrievedChunk[] = [];
  let used = 0;
  for (const chunk of relevant) {
    if (used + chunk.content.length > MAX_CONTEXT_CHARS_PER_CHUNK_BUDGET) break;
    budgeted.push(chunk);
    used += chunk.content.length;
  }

  return budgeted;
}

/** Etiqueta legible de relevancia para mostrar en la UI (Fase 2.4) — puramente descriptiva, no cambia el ranking ni el filtrado. */
export function relevanceLabel(similarity: number): "alta" | "media" | "baja" {
  if (similarity >= 0.6) return "alta";
  if (similarity >= MIN_RELEVANCE_SCORE + 0.15) return "media";
  return "baja";
}
