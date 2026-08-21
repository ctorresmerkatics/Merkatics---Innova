"use server";

import { auth } from "@/auth";
import { resolveProjectContext } from "@/lib/project/resolve";
import { withOrgContext } from "@/lib/db/tenant-context";
import { assertRole } from "@/lib/auth/permissions";
import { sendMessage, ChatActionError } from "@/lib/chat/queries";
import { sendMessageSchema } from "@/lib/chat/schema";

export type SendMessageActionResult =
  | {
      ok: true;
      userMessage: { id: string; role: string; content: string; createdAt: Date };
      assistantMessage: {
        id: string;
        role: string;
        content: string;
        status: string;
        createdAt: Date;
        model: string | null;
        tokensInput: number | null;
        tokensOutput: number | null;
        citations: unknown;
      };
    }
  | { ok: false; error: string };

/**
 * Se llama directamente desde el componente cliente (chat-panel.tsx), no
 * desde un <form action>, por eso devuelve un resultado tipado en vez de
 * redirigir — así el panel puede actualizar la lista de mensajes sin
 * recargar la página (preparación para streaming en Fase 2.3).
 */
export async function sendMessageAction(
  orgSlug: string,
  projectId: string,
  conversationId: string,
  content: string
): Promise<SendMessageActionResult> {
  const session = await auth();
  if (!session?.user?.id) return { ok: false, error: "Sesión expirada. Vuelve a iniciar sesión." };
  const userId = session.user.id;

  const ctx = await resolveProjectContext(userId, orgSlug, projectId);
  if (!ctx) return { ok: false, error: "Proyecto no encontrado." };

  try {
    assertRole(ctx.membership.role, "EDITOR", "enviar mensajes en el chat");
  } catch {
    return { ok: false, error: `Tu rol (${ctx.membership.role}) no permite enviar mensajes.` };
  }

  const parsed = sendMessageSchema.safeParse({ content });
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Mensaje inválido." };
  }

  try {
    const result = await withOrgContext(userId, ctx.organization.id, (tx) =>
      sendMessage(tx, {
        projectId,
        organizationId: ctx.organization.id,
        actorId: userId,
        conversationId,
        content: parsed.data.content,
      })
    );
    return { ok: true, userMessage: result.userMessage, assistantMessage: result.assistantMessage };
  } catch (err) {
    if (err instanceof ChatActionError) return { ok: false, error: err.message };
    throw err;
  }
}
