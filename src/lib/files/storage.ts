import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

// Fuera de `public/` a propósito: los archivos nunca se sirven directo por
// la web, solo se leen desde el servidor (extracción de texto). No hay
// endpoint de descarga en Fase 1.
const STORAGE_ROOT = path.join(process.cwd(), "storage", "brain-sources");

function sanitizeFileName(fileName: string): string {
  const base = path.basename(fileName).replace(/[^a-zA-Z0-9_.-]/g, "_");
  return base || "archivo";
}

/**
 * Guarda un archivo subido en una ruta aislada por organización, proyecto y
 * fuente (organizationId/projectId/sourceId-nombre). Nunca reutiliza rutas
 * entre organizaciones o proyectos, ni siquiera si el nombre de archivo
 * coincide.
 */
export async function saveBrainSourceFile(params: {
  organizationId: string;
  projectId: string;
  sourceId: string;
  fileName: string;
  content: Buffer;
}): Promise<{ storagePath: string; absolutePath: string }> {
  const dir = path.join(STORAGE_ROOT, params.organizationId, params.projectId);
  await mkdir(dir, { recursive: true });

  const safeName = sanitizeFileName(params.fileName);
  const relativePath = path.join(
    params.organizationId,
    params.projectId,
    `${params.sourceId}-${safeName}`
  );
  const absolutePath = path.join(STORAGE_ROOT, relativePath);

  await writeFile(absolutePath, params.content);

  return { storagePath: relativePath, absolutePath };
}

/** Relee un archivo previamente guardado (usado por el reintento de procesamiento). */
export async function readBrainSourceFile(storagePath: string): Promise<Buffer> {
  return readFile(path.join(STORAGE_ROOT, storagePath));
}
