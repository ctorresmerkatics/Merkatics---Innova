export type ExtractResult = { text: string } | { error: string };

/**
 * Extrae texto de un archivo ya validado (ver src/lib/files/validate.ts,
 * solo .txt/.md en Fase 1). PDF/DOCX se agregan cuando se apruebe incorporar
 * sus librerías de parseo.
 */
export function extractText(params: { fileName: string; content: Buffer }): ExtractResult {
  const ext = params.fileName.toLowerCase().slice(params.fileName.lastIndexOf("."));

  if (ext !== ".txt" && ext !== ".md") {
    return { error: `No se puede extraer texto de archivos "${ext}" todavía.` };
  }

  const text = params.content.toString("utf-8").trim();
  if (!text) {
    return { error: "El archivo no contiene texto." };
  }

  return { text };
}
