"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { resolveProjectContext } from "@/lib/project/resolve";
import { withOrgContext } from "@/lib/db/tenant-context";
import { assertRole, ForbiddenError } from "@/lib/auth/permissions";
import {
  createManualSource,
  createFileSource,
  retrySourceProcessing,
  reprocessSourceEmbeddings,
  BrainActionError,
} from "@/lib/brain/queries";
import { validateUploadedFile } from "@/lib/files/validate";
import { saveBrainSourceFile } from "@/lib/files/storage";
import { extractText } from "@/lib/brain/extract";
import { randomUUID } from "node:crypto";

function sourcesPath(orgSlug: string, projectId: string) {
  return `/o/${orgSlug}/projects/${projectId}/brain/sources`;
}

function errorRedirect(orgSlug: string, projectId: string, message: string): never {
  redirect(`${sourcesPath(orgSlug, projectId)}?error=${encodeURIComponent(message)}`);
}

async function requireEditorContext(orgSlug: string, projectId: string) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const ctx = await resolveProjectContext(session.user.id, orgSlug, projectId);
  if (!ctx) errorRedirect(orgSlug, projectId, "Proyecto no encontrado.");

  try {
    assertRole(ctx.membership.role, "EDITOR", "agregar fuentes de conocimiento");
  } catch (err) {
    if (err instanceof ForbiddenError) errorRedirect(orgSlug, projectId, err.message);
    throw err;
  }

  return { userId: session.user.id, ctx };
}

export async function createManualSourceAction(
  orgSlug: string,
  projectId: string,
  formData: FormData
): Promise<void> {
  const { userId, ctx } = await requireEditorContext(orgSlug, projectId);

  const title = String(formData.get("title") ?? "").trim();
  const text = String(formData.get("text") ?? "").trim();
  if (!title) errorRedirect(orgSlug, projectId, "El título es obligatorio.");
  if (!text) errorRedirect(orgSlug, projectId, "El contenido no puede estar vacío.");

  await withOrgContext(userId, ctx.organization.id, (tx) =>
    createManualSource(tx, { projectId, organizationId: ctx.organization.id, actorId: userId, title, text })
  );

  revalidatePath(sourcesPath(orgSlug, projectId));
  redirect(sourcesPath(orgSlug, projectId));
}

export async function retrySourceAction(orgSlug: string, projectId: string, formData: FormData): Promise<void> {
  const { userId, ctx } = await requireEditorContext(orgSlug, projectId);
  const sourceId = String(formData.get("sourceId") ?? "");
  if (!sourceId) errorRedirect(orgSlug, projectId, "Fuente inválida.");

  try {
    await withOrgContext(userId, ctx.organization.id, (tx) =>
      retrySourceProcessing(tx, { projectId, organizationId: ctx.organization.id, actorId: userId, sourceId })
    );
  } catch (err) {
    if (err instanceof BrainActionError) errorRedirect(orgSlug, projectId, err.message);
    throw err;
  }

  revalidatePath(sourcesPath(orgSlug, projectId));
  redirect(sourcesPath(orgSlug, projectId));
}

export async function reprocessEmbeddingsAction(orgSlug: string, projectId: string, formData: FormData): Promise<void> {
  const { userId, ctx } = await requireEditorContext(orgSlug, projectId);
  const sourceId = String(formData.get("sourceId") ?? "");
  if (!sourceId) errorRedirect(orgSlug, projectId, "Fuente inválida.");

  try {
    await withOrgContext(userId, ctx.organization.id, (tx) =>
      reprocessSourceEmbeddings(tx, { projectId, organizationId: ctx.organization.id, actorId: userId, sourceId })
    );
  } catch (err) {
    if (err instanceof BrainActionError) errorRedirect(orgSlug, projectId, err.message);
    throw err;
  }

  revalidatePath(sourcesPath(orgSlug, projectId));
  redirect(sourcesPath(orgSlug, projectId));
}

export async function uploadFileSourceAction(
  orgSlug: string,
  projectId: string,
  formData: FormData
): Promise<void> {
  const { userId, ctx } = await requireEditorContext(orgSlug, projectId);

  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) {
    errorRedirect(orgSlug, projectId, "Debes seleccionar un archivo.");
  }

  const validation = validateUploadedFile({ fileName: file.name, sizeBytes: file.size });
  if (!validation.ok) {
    errorRedirect(orgSlug, projectId, validation.reason);
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const extraction = extractText({ fileName: file.name, content: buffer });

  const sourceId = randomUUID();
  const { storagePath } = await saveBrainSourceFile({
    organizationId: ctx.organization.id,
    projectId,
    sourceId,
    fileName: file.name,
    content: buffer,
  });

  await withOrgContext(userId, ctx.organization.id, (tx) =>
    createFileSource(tx, {
      id: sourceId,
      projectId,
      organizationId: ctx.organization.id,
      actorId: userId,
      title: file.name,
      fileName: file.name,
      mimeType: file.type || "text/plain",
      fileSizeBytes: file.size,
      storagePath,
      extractedText: "text" in extraction ? extraction.text : null,
      extractionError: "error" in extraction ? extraction.error : null,
    })
  );

  revalidatePath(sourcesPath(orgSlug, projectId));
  redirect(sourcesPath(orgSlug, projectId));
}
