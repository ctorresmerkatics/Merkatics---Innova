import type { Prisma } from "@prisma/client";
import type { AssistantFormData } from "./schema";

type TxClient = Prisma.TransactionClient;

export class AssistantActionError extends Error {}

/**
 * Lista los asistentes seleccionables para iniciar una conversación en un
 * proyecto: el catálogo global completo + los personalizados de ESE
 * proyecto que estén activos y no archivados. El filtro por `projectId` es
 * explícito a propósito — RLS solo aísla por organización (ver
 * scripts/setup-db-roles.mjs), así que sin este filtro un asistente
 * personalizado de OTRO proyecto de la misma organización se filtraría aquí.
 */
export async function listSelectableAssistants(tx: TxClient, projectId: string) {
  return tx.assistantProfile.findMany({
    where: {
      OR: [{ isGlobal: true }, { projectId, isActive: true, archivedAt: null }],
    },
    orderBy: [{ isGlobal: "desc" }, { displayOrder: "asc" }, { name: "asc" }],
  });
}

/** Igual que arriba, pero para la vista de administración: incluye los
 * personalizados inactivos/archivados del proyecto (para reactivarlos), y
 * el catálogo global de solo lectura. */
export async function listManageableAssistants(tx: TxClient, projectId: string) {
  return tx.assistantProfile.findMany({
    where: { OR: [{ isGlobal: true }, { projectId }] },
    orderBy: [{ isGlobal: "desc" }, { displayOrder: "asc" }, { createdAt: "desc" }],
  });
}

/**
 * Resuelve un asistente por id y verifica que sea utilizable desde este
 * proyecto: global (siempre) o personalizado de ESTE proyecto. Nunca confía
 * en que un `assistantId` recibido del formulario/URL ya sea válido para el
 * proyecto — esta es la función que hace esa verificación explícita en
 * cada punto de entrada.
 */
export async function getAssistantForProject(tx: TxClient, projectId: string, assistantId: string) {
  const assistant = await tx.assistantProfile.findUnique({ where: { id: assistantId } });
  if (!assistant) return null;
  if (assistant.isGlobal) return assistant;
  if (assistant.projectId !== projectId) return null;
  return assistant;
}

export async function createCustomAssistant(
  tx: TxClient,
  params: { projectId: string; organizationId: string; actorId: string; data: AssistantFormData }
) {
  const created = await tx.assistantProfile.create({
    data: {
      organizationId: params.organizationId,
      projectId: params.projectId,
      isGlobal: false,
      createdById: params.actorId,
      name: params.data.name,
      description: params.data.description,
      specialty: params.data.specialty,
      objective: params.data.objective,
      baseInstructions: params.data.baseInstructions,
      capabilities: params.data.capabilities,
      restrictions: params.data.restrictions,
      icon: params.data.icon,
    },
  });

  await tx.auditLog.create({
    data: {
      organizationId: params.organizationId,
      actorUserId: params.actorId,
      action: "assistant.created",
      targetType: "assistant_profile",
      targetId: created.id,
      metadata: { projectId: params.projectId },
    },
  });

  return created;
}

export async function updateCustomAssistant(
  tx: TxClient,
  params: { projectId: string; organizationId: string; actorId: string; assistantId: string; data: AssistantFormData }
) {
  const existing = await getAssistantForProject(tx, params.projectId, params.assistantId);
  if (!existing) throw new AssistantActionError("Asistente no encontrado en este proyecto.");
  if (existing.isGlobal) throw new AssistantActionError("Los asistentes predeterminados no se pueden editar.");

  const updated = await tx.assistantProfile.update({
    where: { id: existing.id },
    data: {
      name: params.data.name,
      description: params.data.description,
      specialty: params.data.specialty,
      objective: params.data.objective,
      baseInstructions: params.data.baseInstructions,
      capabilities: params.data.capabilities,
      restrictions: params.data.restrictions,
      icon: params.data.icon,
    },
  });

  await tx.auditLog.create({
    data: {
      organizationId: params.organizationId,
      actorUserId: params.actorId,
      action: "assistant.updated",
      targetType: "assistant_profile",
      targetId: updated.id,
      metadata: { projectId: params.projectId },
    },
  });

  return updated;
}

export async function setAssistantActive(
  tx: TxClient,
  params: { projectId: string; organizationId: string; actorId: string; assistantId: string; isActive: boolean }
) {
  const existing = await getAssistantForProject(tx, params.projectId, params.assistantId);
  if (!existing) throw new AssistantActionError("Asistente no encontrado en este proyecto.");
  if (existing.isGlobal) throw new AssistantActionError("Los asistentes predeterminados no se pueden desactivar.");

  const updated = await tx.assistantProfile.update({
    where: { id: existing.id },
    data: { isActive: params.isActive },
  });

  await tx.auditLog.create({
    data: {
      organizationId: params.organizationId,
      actorUserId: params.actorId,
      action: params.isActive ? "assistant.activated" : "assistant.deactivated",
      targetType: "assistant_profile",
      targetId: updated.id,
      metadata: { projectId: params.projectId },
    },
  });

  return updated;
}

export async function archiveCustomAssistant(
  tx: TxClient,
  params: { projectId: string; organizationId: string; actorId: string; assistantId: string }
) {
  const existing = await getAssistantForProject(tx, params.projectId, params.assistantId);
  if (!existing) throw new AssistantActionError("Asistente no encontrado en este proyecto.");
  if (existing.isGlobal) throw new AssistantActionError("Los asistentes predeterminados no se pueden archivar.");

  const updated = await tx.assistantProfile.update({
    where: { id: existing.id },
    data: { archivedAt: new Date(), isActive: false },
  });

  await tx.auditLog.create({
    data: {
      organizationId: params.organizationId,
      actorUserId: params.actorId,
      action: "assistant.archived",
      targetType: "assistant_profile",
      targetId: updated.id,
      metadata: { projectId: params.projectId },
    },
  });

  return updated;
}

export async function duplicateAssistant(
  tx: TxClient,
  params: { projectId: string; organizationId: string; actorId: string; assistantId: string }
) {
  const source = await getAssistantForProject(tx, params.projectId, params.assistantId);
  if (!source) throw new AssistantActionError("Asistente no encontrado en este proyecto.");

  const created = await tx.assistantProfile.create({
    data: {
      organizationId: params.organizationId,
      projectId: params.projectId,
      isGlobal: false,
      createdById: params.actorId,
      name: `${source.name} (copia)`,
      description: source.description,
      specialty: source.specialty,
      objective: source.objective,
      baseInstructions: source.baseInstructions,
      capabilities: source.capabilities,
      restrictions: source.restrictions,
      icon: source.icon,
    },
  });

  await tx.auditLog.create({
    data: {
      organizationId: params.organizationId,
      actorUserId: params.actorId,
      action: "assistant.duplicated",
      targetType: "assistant_profile",
      targetId: created.id,
      metadata: { projectId: params.projectId, sourceAssistantId: source.id },
    },
  });

  return created;
}
