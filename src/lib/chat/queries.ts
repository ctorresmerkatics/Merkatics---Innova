import type { Prisma } from "@prisma/client";
import { getAssistantForProject } from "@/lib/assistants/queries";
import { getBrainSummary } from "@/lib/brain/queries";
import { assertDailyBudgetAvailable } from "@/lib/ai/budget";

type TxClient = Prisma.TransactionClient;

export class ChatActionError extends Error {}

export async function createConversation(
  tx: TxClient,
  params: { projectId: string; organizationId: string; actorId: string; assistantId: string; title: string }
) {
  // Integridad conversación↔asistente↔proyecto: un asistente personalizado
  // de otro proyecto (aunque sea de la misma organización) no es válido
  // aquí. getAssistantForProject ya filtra esto explícitamente.
  const assistant = await getAssistantForProject(tx, params.projectId, params.assistantId);
  if (!assistant) throw new ChatActionError("El asistente seleccionado no es válido para este proyecto.");

  const conversation = await tx.conversation.create({
    data: {
      organizationId: params.organizationId,
      projectId: params.projectId,
      assistantProfileId: assistant.id,
      createdById: params.actorId,
      title: params.title,
    },
  });

  await tx.auditLog.create({
    data: {
      organizationId: params.organizationId,
      actorUserId: params.actorId,
      action: "conversation.created",
      targetType: "conversation",
      targetId: conversation.id,
      metadata: { projectId: params.projectId, assistantId: assistant.id },
    },
  });

  return conversation;
}

export async function listConversations(tx: TxClient, params: { projectId: string; assistantId?: string }) {
  return tx.conversation.findMany({
    where: {
      projectId: params.projectId,
      ...(params.assistantId ? { assistantProfileId: params.assistantId } : {}),
    },
    include: {
      assistant: { select: { id: true, name: true, icon: true } },
      createdBy: { select: { name: true } },
      _count: { select: { messages: true } },
    },
    orderBy: { updatedAt: "desc" },
  });
}

/**
 * Devuelve la conversación + sus mensajes SOLO si pertenece al `projectId`
 * dado — nunca confía en que el `conversationId` de la URL ya sea válido
 * para este proyecto (podría ser un id real de otro proyecto/organización
 * escrito a mano en la barra de direcciones).
 */
export async function getConversationWithMessages(tx: TxClient, projectId: string, conversationId: string) {
  const conversation = await tx.conversation.findUnique({
    where: { id: conversationId },
    include: {
      assistant: true,
      messages: { orderBy: { createdAt: "asc" } },
    },
  });
  if (!conversation) return null;
  if (conversation.projectId !== projectId) return null;
  return conversation;
}

export async function archiveConversation(
  tx: TxClient,
  params: { projectId: string; organizationId: string; actorId: string; conversationId: string }
) {
  const conversation = await tx.conversation.findUnique({ where: { id: params.conversationId } });
  if (!conversation || conversation.projectId !== params.projectId) {
    throw new ChatActionError("Conversación no encontrada en este proyecto.");
  }

  const updated = await tx.conversation.update({ where: { id: conversation.id }, data: { status: "ARCHIVED" } });

  await tx.auditLog.create({
    data: {
      organizationId: params.organizationId,
      actorUserId: params.actorId,
      action: "conversation.archived",
      targetType: "conversation",
      targetId: updated.id,
      metadata: { projectId: params.projectId },
    },
  });

  return updated;
}

export async function reopenConversation(
  tx: TxClient,
  params: { projectId: string; organizationId: string; actorId: string; conversationId: string }
) {
  const conversation = await tx.conversation.findUnique({ where: { id: params.conversationId } });
  if (!conversation || conversation.projectId !== params.projectId) {
    throw new ChatActionError("Conversación no encontrada en este proyecto.");
  }

  const updated = await tx.conversation.update({ where: { id: conversation.id }, data: { status: "ACTIVE" } });

  await tx.auditLog.create({
    data: {
      organizationId: params.organizationId,
      actorUserId: params.actorId,
      action: "conversation.reopened",
      targetType: "conversation",
      targetId: updated.id,
      metadata: { projectId: params.projectId },
    },
  });

  return updated;
}

/**
 * Primer paso de "enviar un mensaje": valida presupuesto diario, integridad
 * de la conversación, y guarda el mensaje del usuario. Deliberadamente NO
 * hace nada relacionado con el proveedor de IA (eso ocurre fuera de esta
 * transacción, en src/lib/chat/send-message.ts) para no mantener abierta
 * una transacción de base de datos durante una llamada de red potencialmente
 * lenta (streaming).
 */
export async function prepareOutgoingMessage(
  tx: TxClient,
  params: { projectId: string; organizationId: string; actorId: string; conversationId: string; content: string }
) {
  await assertDailyBudgetAvailable(tx, params.organizationId);

  const conversation = await tx.conversation.findUnique({
    where: { id: params.conversationId },
    include: { assistant: true, messages: { orderBy: { createdAt: "asc" } } },
  });
  if (!conversation || conversation.projectId !== params.projectId) {
    throw new ChatActionError("Conversación no encontrada en este proyecto.");
  }
  if (conversation.status !== "ACTIVE") {
    throw new ChatActionError("Esta conversación está archivada. Reábrela antes de enviar mensajes.");
  }

  const [project, organization, brainSummary] = await Promise.all([
    tx.project.findUniqueOrThrow({ where: { id: params.projectId }, select: { name: true } }),
    tx.organization.findUniqueOrThrow({ where: { id: params.organizationId }, select: { name: true } }),
    getBrainSummary(tx, params.projectId),
  ]);

  const userMessage = await tx.message.create({
    data: {
      conversationId: conversation.id,
      organizationId: params.organizationId,
      projectId: params.projectId,
      role: "USER",
      content: params.content,
      authorUserId: params.actorId,
    },
  });

  return { conversation, project, organization, brainSummary, userMessage };
}

/** Segundo paso: persiste la respuesta (real o de error/cancelación) una vez terminado el streaming. */
export async function persistAssistantMessage(
  tx: TxClient,
  params: {
    projectId: string;
    organizationId: string;
    actorId: string;
    conversationId: string;
    content: string;
    status: "COMPLETE" | "ERROR";
    errorMessage?: string | null;
    model: string | null;
    tokensInput: number | null;
    tokensOutput: number | null;
    costUsd: number | null;
    citations: unknown;
    contextMeta?: unknown;
  }
) {
  const assistantMessage = await tx.message.create({
    data: {
      conversationId: params.conversationId,
      organizationId: params.organizationId,
      projectId: params.projectId,
      role: "ASSISTANT",
      content: params.content,
      status: params.status,
      errorMessage: params.errorMessage ?? null,
      model: params.model,
      tokensInput: params.tokensInput,
      tokensOutput: params.tokensOutput,
      costUsd: params.costUsd,
      citations: params.citations ?? undefined,
      contextMeta: params.contextMeta ?? undefined,
      authorUserId: params.actorId,
    },
  });

  await tx.conversation.update({ where: { id: params.conversationId }, data: { updatedAt: new Date() } });

  return assistantMessage;
}
