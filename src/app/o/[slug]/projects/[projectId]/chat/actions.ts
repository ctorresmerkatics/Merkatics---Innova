"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { resolveProjectContext } from "@/lib/project/resolve";
import { withOrgContext } from "@/lib/db/tenant-context";
import { assertRole, ForbiddenError } from "@/lib/auth/permissions";
import { createConversation, archiveConversation, reopenConversation, ChatActionError } from "@/lib/chat/queries";
import { createConversationSchema } from "@/lib/chat/schema";

function chatPath(orgSlug: string, projectId: string) {
  return `/o/${orgSlug}/projects/${projectId}/chat`;
}

function errorRedirect(orgSlug: string, projectId: string, message: string): never {
  redirect(`${chatPath(orgSlug, projectId)}?error=${encodeURIComponent(message)}`);
}

async function requireEditorContext(orgSlug: string, projectId: string) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const ctx = await resolveProjectContext(session.user.id, orgSlug, projectId);
  if (!ctx) errorRedirect(orgSlug, projectId, "Proyecto no encontrado.");

  try {
    assertRole(ctx.membership.role, "EDITOR", "usar el chat de asistentes");
  } catch (err) {
    if (err instanceof ForbiddenError) errorRedirect(orgSlug, projectId, err.message);
    throw err;
  }

  return { userId: session.user.id, ctx };
}

export async function createConversationAction(orgSlug: string, projectId: string, formData: FormData): Promise<void> {
  const { userId, ctx } = await requireEditorContext(orgSlug, projectId);

  const parsed = createConversationSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    errorRedirect(orgSlug, projectId, parsed.error.issues[0]?.message ?? "Datos inválidos");
  }

  let conversation;
  try {
    conversation = await withOrgContext(userId, ctx.organization.id, (tx) =>
      createConversation(tx, {
        projectId,
        organizationId: ctx.organization.id,
        actorId: userId,
        assistantId: parsed.data.assistantId,
        title: parsed.data.title,
      })
    );
  } catch (err) {
    if (err instanceof ChatActionError) errorRedirect(orgSlug, projectId, err.message);
    throw err;
  }

  revalidatePath(chatPath(orgSlug, projectId));
  redirect(`${chatPath(orgSlug, projectId)}/${conversation.id}`);
}

export async function archiveConversationAction(orgSlug: string, projectId: string, formData: FormData): Promise<void> {
  const { userId, ctx } = await requireEditorContext(orgSlug, projectId);
  const conversationId = String(formData.get("conversationId") ?? "");
  if (!conversationId) errorRedirect(orgSlug, projectId, "Conversación inválida.");

  try {
    await withOrgContext(userId, ctx.organization.id, (tx) =>
      archiveConversation(tx, { projectId, organizationId: ctx.organization.id, actorId: userId, conversationId })
    );
  } catch (err) {
    if (err instanceof ChatActionError) errorRedirect(orgSlug, projectId, err.message);
    throw err;
  }

  revalidatePath(chatPath(orgSlug, projectId));
  redirect(chatPath(orgSlug, projectId));
}

export async function reopenConversationAction(orgSlug: string, projectId: string, formData: FormData): Promise<void> {
  const { userId, ctx } = await requireEditorContext(orgSlug, projectId);
  const conversationId = String(formData.get("conversationId") ?? "");
  if (!conversationId) errorRedirect(orgSlug, projectId, "Conversación inválida.");

  try {
    await withOrgContext(userId, ctx.organization.id, (tx) =>
      reopenConversation(tx, { projectId, organizationId: ctx.organization.id, actorId: userId, conversationId })
    );
  } catch (err) {
    if (err instanceof ChatActionError) errorRedirect(orgSlug, projectId, err.message);
    throw err;
  }

  revalidatePath(chatPath(orgSlug, projectId));
  redirect(`${chatPath(orgSlug, projectId)}/${conversationId}`);
}
