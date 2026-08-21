import type { Prisma } from "@prisma/client";
import { EMPTY_BRAIN_CONTENT, parseBrainContent, type BrainContent, type BrainSectionKey } from "./schema";
import { chunkText } from "./chunk";

type TxClient = Prisma.TransactionClient;

export class BrainActionError extends Error {}

// --- Cerebro / versiones ---
//
// Todas las funciones reciben `projectId` explícito y lo usan para resolver
// el `ProjectBrain` correspondiente ANTES de tocar `brain_versions`. Las
// políticas RLS de estas tablas solo aíslan por organización (ver
// scripts/setup-db-roles.mjs); el aislamiento entre dos proyectos de la
// MISMA organización depende enteramente de que este filtro nunca se omita
// — el mismo patrón que ya causó un hallazgo en Fase 0 con `memberships`.

async function ensureBrainRow(
  tx: TxClient,
  params: { projectId: string; organizationId: string }
): Promise<string> {
  const existing = await tx.projectBrain.findUnique({
    where: { projectId: params.projectId },
    select: { id: true },
  });
  if (existing) return existing.id;

  const created = await tx.projectBrain.create({
    data: { projectId: params.projectId, organizationId: params.organizationId },
    select: { id: true },
  });
  return created.id;
}

async function nextVersionNumber(tx: TxClient, brainId: string): Promise<number> {
  const last = await tx.brainVersion.findFirst({
    where: { brainId },
    orderBy: { versionNumber: "desc" },
    select: { versionNumber: true },
  });
  return (last?.versionNumber ?? 0) + 1;
}

export async function getBrainSummary(tx: TxClient, projectId: string) {
  const brain = await tx.projectBrain.findUnique({
    where: { projectId },
    include: { draftVersion: true, approvedVersion: true },
  });
  if (!brain) return { brain: null, draft: null, approved: null };

  return {
    brain,
    draft: brain.draftVersion
      ? { ...brain.draftVersion, content: parseBrainContent(brain.draftVersion.content) }
      : null,
    approved: brain.approvedVersion
      ? { ...brain.approvedVersion, content: parseBrainContent(brain.approvedVersion.content) }
      : null,
  };
}

export async function getOrCreateDraftVersion(
  tx: TxClient,
  params: { projectId: string; organizationId: string; actorId: string }
) {
  const brainId = await ensureBrainRow(tx, params);
  const brain = await tx.projectBrain.findUniqueOrThrow({
    where: { id: brainId },
    include: { draftVersion: true, approvedVersion: true },
  });
  if (brain.draftVersion) return brain.draftVersion;

  const baseContent: BrainContent = brain.approvedVersion
    ? parseBrainContent(brain.approvedVersion.content)
    : EMPTY_BRAIN_CONTENT;

  const versionNumber = await nextVersionNumber(tx, brainId);
  const version = await tx.brainVersion.create({
    data: {
      brainId,
      organizationId: params.organizationId,
      versionNumber,
      status: "DRAFT",
      content: baseContent,
      createdById: params.actorId,
    },
  });
  await tx.projectBrain.update({ where: { id: brainId }, data: { draftVersionId: version.id } });
  return version;
}

export async function updateDraftSection(
  tx: TxClient,
  params: {
    projectId: string;
    organizationId: string;
    actorId: string;
    section: BrainSectionKey;
    sectionData: unknown;
  }
) {
  const draft = await getOrCreateDraftVersion(tx, params);
  if (draft.status !== "DRAFT") {
    throw new BrainActionError(
      `No se puede editar: la versión está en estado ${draft.status}. Debe rechazarse a borrador primero.`
    );
  }

  const content = parseBrainContent(draft.content);
  const updatedContent: BrainContent = { ...content, [params.section]: params.sectionData };

  const updated = await tx.brainVersion.update({
    where: { id: draft.id },
    data: { content: updatedContent },
  });

  await tx.auditLog.create({
    data: {
      organizationId: params.organizationId,
      actorUserId: params.actorId,
      action: "brain.section_updated",
      targetType: "brain_version",
      targetId: updated.id,
      metadata: { section: params.section, projectId: params.projectId },
    },
  });

  return updated;
}

export async function submitForReview(
  tx: TxClient,
  params: { projectId: string; organizationId: string; actorId: string }
) {
  const brain = await tx.projectBrain.findUnique({
    where: { projectId: params.projectId },
    include: { draftVersion: true },
  });
  if (!brain?.draftVersion) throw new BrainActionError("No hay una versión en borrador para enviar a revisión.");
  if (brain.draftVersion.status !== "DRAFT") {
    throw new BrainActionError(`La versión ya está en estado ${brain.draftVersion.status}.`);
  }

  const updated = await tx.brainVersion.update({
    where: { id: brain.draftVersion.id },
    data: { status: "IN_REVIEW", submittedAt: new Date() },
  });

  await tx.auditLog.create({
    data: {
      organizationId: params.organizationId,
      actorUserId: params.actorId,
      action: "brain.submitted_for_review",
      targetType: "brain_version",
      targetId: updated.id,
      metadata: { projectId: params.projectId },
    },
  });

  return updated;
}

export async function approveVersion(
  tx: TxClient,
  params: { projectId: string; organizationId: string; actorId: string }
) {
  const brain = await tx.projectBrain.findUnique({
    where: { projectId: params.projectId },
    include: { draftVersion: true },
  });
  if (!brain?.draftVersion) throw new BrainActionError("No hay una versión pendiente de aprobación.");
  if (brain.draftVersion.status !== "IN_REVIEW") {
    throw new BrainActionError(
      `Solo se puede aprobar una versión en revisión (estado actual: ${brain.draftVersion.status}).`
    );
  }

  const versionId = brain.draftVersion.id;
  const updated = await tx.brainVersion.update({
    where: { id: versionId },
    data: { status: "APPROVED", approvedById: params.actorId, approvedAt: new Date() },
  });
  // La versión aprobada deja de ser "el borrador": a partir de aquí queda
  // protegida — la próxima edición crea una versión nueva, nunca la muta.
  await tx.projectBrain.update({
    where: { id: brain.id },
    data: { approvedVersionId: versionId, draftVersionId: null },
  });

  await tx.auditLog.create({
    data: {
      organizationId: params.organizationId,
      actorUserId: params.actorId,
      action: "brain.approved",
      targetType: "brain_version",
      targetId: versionId,
      metadata: { projectId: params.projectId },
    },
  });

  return updated;
}

export async function rejectVersion(
  tx: TxClient,
  params: { projectId: string; organizationId: string; actorId: string }
) {
  const brain = await tx.projectBrain.findUnique({
    where: { projectId: params.projectId },
    include: { draftVersion: true },
  });
  if (!brain?.draftVersion) throw new BrainActionError("No hay una versión pendiente de revisión.");
  if (brain.draftVersion.status !== "IN_REVIEW") {
    throw new BrainActionError(
      `Solo se puede rechazar una versión en revisión (estado actual: ${brain.draftVersion.status}).`
    );
  }

  const updated = await tx.brainVersion.update({
    where: { id: brain.draftVersion.id },
    data: { status: "DRAFT", submittedAt: null },
  });

  await tx.auditLog.create({
    data: {
      organizationId: params.organizationId,
      actorUserId: params.actorId,
      action: "brain.rejected",
      targetType: "brain_version",
      targetId: updated.id,
      metadata: { projectId: params.projectId },
    },
  });

  return updated;
}

export async function listVersions(tx: TxClient, projectId: string) {
  const brain = await tx.projectBrain.findUnique({ where: { projectId }, select: { id: true } });
  if (!brain) return [];

  const versions = await tx.brainVersion.findMany({
    where: { brainId: brain.id },
    orderBy: { versionNumber: "desc" },
    include: {
      createdBy: { select: { name: true, email: true } },
      approvedBy: { select: { name: true, email: true } },
    },
  });

  return versions.map((v) => ({ ...v, content: parseBrainContent(v.content) }));
}

export async function restoreVersion(
  tx: TxClient,
  params: { projectId: string; organizationId: string; actorId: string; versionId: string }
) {
  const brain = await tx.projectBrain.findUnique({
    where: { projectId: params.projectId },
    include: { draftVersion: true },
  });
  if (!brain) throw new BrainActionError("Este proyecto todavía no tiene cerebro.");

  // Filtro explícito por brainId (no solo por id): evita restaurar una
  // versión que pertenezca al cerebro de OTRO proyecto, aunque el versionId
  // llegue manipulado en el request.
  const sourceVersion = await tx.brainVersion.findFirst({
    where: { id: params.versionId, brainId: brain.id },
  });
  if (!sourceVersion) throw new BrainActionError("Versión no encontrada en este proyecto.");

  const restoredContent = parseBrainContent(sourceVersion.content);

  let targetVersion;
  if (brain.draftVersion && brain.draftVersion.status === "DRAFT") {
    targetVersion = await tx.brainVersion.update({
      where: { id: brain.draftVersion.id },
      data: { content: restoredContent, restoredFromId: sourceVersion.id },
    });
  } else {
    const versionNumber = await nextVersionNumber(tx, brain.id);
    targetVersion = await tx.brainVersion.create({
      data: {
        brainId: brain.id,
        organizationId: params.organizationId,
        versionNumber,
        status: "DRAFT",
        content: restoredContent,
        restoredFromId: sourceVersion.id,
        createdById: params.actorId,
      },
    });
    await tx.projectBrain.update({ where: { id: brain.id }, data: { draftVersionId: targetVersion.id } });
  }

  await tx.auditLog.create({
    data: {
      organizationId: params.organizationId,
      actorUserId: params.actorId,
      action: "brain.restored",
      targetType: "brain_version",
      targetId: targetVersion.id,
      metadata: {
        projectId: params.projectId,
        restoredFromVersionId: sourceVersion.id,
        restoredFromVersionNumber: sourceVersion.versionNumber,
      },
    },
  });

  return targetVersion;
}

// --- Fuentes de conocimiento ---

export async function listSources(tx: TxClient, projectId: string) {
  return tx.brainSource.findMany({ where: { projectId }, orderBy: { createdAt: "desc" } });
}

async function finalizeSourceChunks(
  tx: TxClient,
  params: { sourceId: string; projectId: string; organizationId: string; text: string | null }
) {
  const chunks = params.text ? chunkText(params.text) : [];

  if (chunks.length === 0) {
    return tx.brainSource.update({
      where: { id: params.sourceId },
      data: {
        status: "ERROR",
        errorMessage: params.text
          ? "No se generaron fragmentos a partir del texto."
          : "No se pudo extraer texto de la fuente.",
      },
    });
  }

  await tx.brainSourceChunk.createMany({
    data: chunks.map((content, i) => ({
      sourceId: params.sourceId,
      projectId: params.projectId,
      organizationId: params.organizationId,
      chunkIndex: i,
      content,
    })),
  });

  return tx.brainSource.update({ where: { id: params.sourceId }, data: { status: "READY" } });
}

export async function createManualSource(
  tx: TxClient,
  params: { projectId: string; organizationId: string; actorId: string; title: string; text: string }
) {
  const source = await tx.brainSource.create({
    data: {
      projectId: params.projectId,
      organizationId: params.organizationId,
      title: params.title,
      sourceType: "MANUAL",
      status: "PROCESSING",
      extractedText: params.text,
      createdById: params.actorId,
    },
  });

  const updated = await finalizeSourceChunks(tx, {
    sourceId: source.id,
    projectId: params.projectId,
    organizationId: params.organizationId,
    text: params.text,
  });

  await tx.auditLog.create({
    data: {
      organizationId: params.organizationId,
      actorUserId: params.actorId,
      action: "brain_source.created",
      targetType: "brain_source",
      targetId: source.id,
      metadata: { projectId: params.projectId, sourceType: "MANUAL", status: updated.status },
    },
  });

  return updated;
}

export async function createFileSource(
  tx: TxClient,
  params: {
    id: string;
    projectId: string;
    organizationId: string;
    actorId: string;
    title: string;
    fileName: string;
    mimeType: string;
    fileSizeBytes: number;
    storagePath: string;
    extractedText: string | null;
    extractionError: string | null;
  }
) {
  // Se usa el mismo `id` con el que ya se guardó el archivo en disco
  // (ver saveBrainSourceFile), para que storagePath y el id de la fila
  // siempre correspondan al mismo recurso.
  const source = await tx.brainSource.create({
    data: {
      id: params.id,
      projectId: params.projectId,
      organizationId: params.organizationId,
      title: params.title,
      sourceType: "FILE",
      status: "PROCESSING",
      storagePath: params.storagePath,
      mimeType: params.mimeType,
      fileSizeBytes: params.fileSizeBytes,
      extractedText: params.extractedText,
      errorMessage: params.extractionError,
      createdById: params.actorId,
    },
  });

  const updated = params.extractionError
    ? await tx.brainSource.update({
        where: { id: source.id },
        data: { status: "ERROR", errorMessage: params.extractionError },
      })
    : await finalizeSourceChunks(tx, {
        sourceId: source.id,
        projectId: params.projectId,
        organizationId: params.organizationId,
        text: params.extractedText,
      });

  await tx.auditLog.create({
    data: {
      organizationId: params.organizationId,
      actorUserId: params.actorId,
      action: "brain_source.uploaded",
      targetType: "brain_source",
      targetId: source.id,
      metadata: { projectId: params.projectId, fileName: params.fileName, status: updated.status },
    },
  });

  return updated;
}
