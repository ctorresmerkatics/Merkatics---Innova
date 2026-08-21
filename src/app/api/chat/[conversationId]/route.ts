import type { NextRequest } from "next/server";
import { auth } from "@/auth";
import { resolveProjectContext } from "@/lib/project/resolve";
import { assertRole, hasRole, ForbiddenError } from "@/lib/auth/permissions";
import { sendMessageFull } from "@/lib/chat/send-message";
import { sendMessageSchema } from "@/lib/chat/schema";
import { RateLimitExceededError, BudgetExceededError, ModelLevelOverrideNotAuthorizedError } from "@/lib/ai/errors";
import { ChatActionError } from "@/lib/chat/queries";

export const runtime = "nodejs";

// Server-Sent Events a mano (sin librería): el cliente (chat-panel.tsx) lee
// el cuerpo de la respuesta como stream y parsea estos bloques "event/data".
// No se usan Server Actions aquí porque necesitamos: (a) un stream real
// token a token, y (b) cancelación real vía AbortController — ninguna de
// las dos encaja bien con la invocación de Server Actions.
function sseEvent(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

type RequestBody = {
  orgSlug?: string;
  projectId?: string;
  content?: string;
  taskTypeName?: string;
  outputFormat?: string;
  modelLevelOverride?: string;
};

export async function POST(request: NextRequest, context: { params: { conversationId: string } }) {
  const session = await auth();
  if (!session?.user?.id) return new Response("No autenticado.", { status: 401 });
  const userId = session.user.id;

  let body: RequestBody;
  try {
    body = (await request.json()) as RequestBody;
  } catch {
    return new Response("Cuerpo de la solicitud inválido.", { status: 400 });
  }

  const { orgSlug, projectId } = body;
  if (!orgSlug || !projectId) return new Response("Faltan orgSlug/projectId.", { status: 400 });

  // Nunca se confía en que orgSlug/projectId/conversationId ya sean válidos
  // porque el cliente los envió: se re-verifica membresía + pertenencia del
  // proyecto en cada solicitud, igual que en el resto de la aplicación.
  const ctx = await resolveProjectContext(userId, orgSlug, projectId);
  if (!ctx) return new Response("Proyecto no encontrado.", { status: 404 });

  try {
    assertRole(ctx.membership.role, "EDITOR", "enviar mensajes en el chat");
  } catch (err) {
    if (err instanceof ForbiddenError) return new Response(err.message, { status: 403 });
    throw err;
  }

  const parsed = sendMessageSchema.safeParse({
    content: body.content,
    taskTypeName: body.taskTypeName,
    outputFormat: body.outputFormat,
    modelLevelOverride: body.modelLevelOverride,
  });
  if (!parsed.success) {
    return new Response(parsed.error.issues[0]?.message ?? "Mensaje inválido.", { status: 400 });
  }

  // Solo un ADMIN/OWNER puede sobrescribir manualmente el nivel de modelo —
  // se decide con el rol REAL de la membresía, nunca con lo que el cliente
  // afirme en el cuerpo de la solicitud.
  const overrideAuthorized = hasRole(ctx.membership.role, "ADMIN");

  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      let closed = false;
      const safeEnqueue = (chunk: string) => {
        if (!closed) controller.enqueue(encoder.encode(chunk));
      };

      try {
        const { assistantMessage } = await sendMessageFull({
          projectId,
          organizationId: ctx.organization.id,
          actorId: userId,
          conversationId: context.params.conversationId,
          content: parsed.data.content,
          taskTypeName: parsed.data.taskTypeName,
          outputFormat: parsed.data.outputFormat,
          modelLevelOverride: parsed.data.modelLevelOverride,
          overrideAuthorized,
          signal: request.signal,
          onDelta: (text) => safeEnqueue(sseEvent("delta", { text })),
        });

        safeEnqueue(
          sseEvent("done", {
            messageId: assistantMessage.id,
            status: assistantMessage.status,
            model: assistantMessage.model,
            tokensInput: assistantMessage.tokensInput,
            tokensOutput: assistantMessage.tokensOutput,
            costUsd: assistantMessage.costUsd,
            citations: assistantMessage.citations,
            contextMeta: assistantMessage.contextMeta,
            errorMessage: assistantMessage.errorMessage,
          })
        );
      } catch (err) {
        const message =
          err instanceof RateLimitExceededError ||
          err instanceof BudgetExceededError ||
          err instanceof ChatActionError ||
          err instanceof ModelLevelOverrideNotAuthorizedError
            ? err.message
            : "Ocurrió un error inesperado al generar la respuesta.";
        safeEnqueue(sseEvent("error", { message }));
      } finally {
        closed = true;
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
