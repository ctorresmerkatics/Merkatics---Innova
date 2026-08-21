/**
 * Fragmenta texto en chunks de tamaño acotado con solapamiento, listos para
 * generar embeddings más adelante (ver src/lib/ai/embedding-provider.ts).
 * Corta por caracteres, no por tokens — suficiente para Fase 1, donde no hay
 * proveedor de embeddings conectado todavía.
 */
export function chunkText(text: string, chunkSize = 800, overlap = 100): string[] {
  const normalized = text.replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];
  if (chunkSize <= 0) throw new Error("chunkSize debe ser mayor que 0");
  if (overlap >= chunkSize) throw new Error("overlap debe ser menor que chunkSize");

  const chunks: string[] = [];
  let start = 0;
  while (start < normalized.length) {
    const end = Math.min(start + chunkSize, normalized.length);
    const chunk = normalized.slice(start, end).trim();
    if (chunk) chunks.push(chunk);
    if (end === normalized.length) break;
    start = end - overlap;
  }
  return chunks;
}
