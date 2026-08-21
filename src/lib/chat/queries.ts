import type { Prisma } from "@prisma/client";
import { assistantProvider } from "@/lib/ai/assistant-provider";
import { getAssistantForProject } from "@/lib/assistants/queries";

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

export async function listConversations(
  tx: TxClient,
  params: { projectId: string; assistantId?: string }
) {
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

  const updated = await tx.conversation.update({
    where: { id: conversation.id },
    data: { status: "ARCHIVED" },
  });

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

  const updated = await tx.conversation.update({
    where: { id: conversation.id },
    data: { status: "ACTIVE" },
  });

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

export async function sendMessage(
  tx: TxClient,
  params: { projectId: string; organizationId: string; actorId: string; conversationId: string; content: string }
) {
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

  const result = await assistantProvider.respond({
    assistant: { name: conversation.assistant.name, baseInstructions: conversation.assistant.baseInstructions },
    conversationHistory: conversation.messages.map((m) => ({ role: m.role, content: m.content })),
    userMessage: params.content,
  });

  const assistantMessage = await tx.message.create({
    data: {
      conversationId: conversation.id,
      organizationId: params.organizationId,
      projectId: params.projectId,
      role: "ASSISTANT",
      content: result.content,
      status: result.status,
      errorMessage: result.errorMessage ?? null,
      model: result.model,
      tokensInput: result.tokensInput,
      tokensOutput: result.tokensOutput,
      citations: result.citations ?? undefined,
    },
  });

  await tx.conversation.update({ where: { id: conversation.id }, data: { updatedAt: new Date() } });

  return { userMessage, assistantMessage };
}
