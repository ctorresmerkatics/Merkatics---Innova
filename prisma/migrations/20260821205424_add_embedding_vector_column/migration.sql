-- Requiere la extensión pgvector, instalada previamente en el servidor
-- (ver docs/AI_PROVIDERS.md). IF NOT EXISTS la hace idempotente para
-- cualquier otro entorno que aplique esta migración desde cero.
CREATE EXTENSION IF NOT EXISTS vector;

-- AlterTable: columna nueva, nullable, sin valor por defecto — no destruye
-- ni transforma ninguna fila existente.
ALTER TABLE "brain_source_chunks" ADD COLUMN     "embedding" vector(1024);

-- Índice HNSW con distancia coseno (vector_cosine_ops), acorde al operador
-- `<=>` usado en src/lib/ai/retrieval.ts. Se construye solo sobre filas con
-- embedding no nulo (los PENDING/PROCESSING/ERROR aún no tienen vector).
CREATE INDEX "brain_source_chunks_embedding_hnsw_idx"
  ON "brain_source_chunks"
  USING hnsw (embedding vector_cosine_ops)
  WHERE embedding IS NOT NULL;
