// Fase 1 solo acepta texto plano y Markdown: son los únicos formatos para
// los que este proyecto extrae texto (ver src/lib/brain/extract.ts). PDF y
// DOCX se agregan cuando se apruebe incorporar sus librerías de parseo —
// aceptarlos sin poder extraer su contenido sería peor que rechazarlos.
export const ALLOWED_EXTENSIONS = [".txt", ".md"] as const;
export const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB

export type FileValidationResult = { ok: true } | { ok: false; reason: string };

export function validateUploadedFile(params: { fileName: string; sizeBytes: number }): FileValidationResult {
  const ext = params.fileName.toLowerCase().slice(params.fileName.lastIndexOf("."));

  if (!ALLOWED_EXTENSIONS.includes(ext as (typeof ALLOWED_EXTENSIONS)[number])) {
    return {
      ok: false,
      reason: `Tipo de archivo no permitido ("${ext || "sin extensión"}"). Formatos aceptados: ${ALLOWED_EXTENSIONS.join(", ")}.`,
    };
  }

  if (params.sizeBytes <= 0) {
    return { ok: false, reason: "El archivo está vacío." };
  }

  if (params.sizeBytes > MAX_FILE_SIZE_BYTES) {
    const maxMb = MAX_FILE_SIZE_BYTES / (1024 * 1024);
    return { ok: false, reason: `El archivo supera el límite de ${maxMb}MB.` };
  }

  return { ok: true };
}
