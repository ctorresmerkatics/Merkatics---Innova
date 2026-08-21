"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { resolveProjectContext } from "@/lib/project/resolve";
import { withOrgContext } from "@/lib/db/tenant-context";
import { assertRole, ForbiddenError } from "@/lib/auth/permissions";
import {
  createCustomAssistant,
  updateCustomAssistant,
  setAssistantActive,
  archiveCustomAssistant,
  duplicateAssistant,
  AssistantActionError,
} from "@/lib/assistants/queries";
import { assistantFormSchema } from "@/lib/assistants/schema";

function assistantsPath(orgSlug: string, projectId: string) {
  return `/o/${orgSlug}/projects/${projectId}/chat/assistants`;
}
function chatPath(orgSlug: string, projectId: string) {
  return `/o/${orgSlug}/projects/${projectId}/chat`;
}

async function requireAdminContext(orgSlug: string, projectId: string, errorRedirectTo: string) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const ctx = await resolveProjectContext(session.user.id, orgSlug, projectId);
  if (!ctx) redirect(`${errorRedirectTo}?error=${encodeURIComponent("Proyecto no encontrado.")}`);

  try {
    assertRole(ctx.membership.role, "ADMIN", "administrar asistentes");
  } catch (err) {
    if (err instanceof ForbiddenError) redirect(`${errorRedirectTo}?error=${encodeURIComponent(err.message)}`);
    throw err;
  }

  return { userId: session.user.id, ctx };
}

export async function createAssistantAction(orgSlug: string, projectId: string, formData: FormData): Promise<void> {
  const { userId, ctx } = await requireAdminContext(orgSlug, projectId, `${assistantsPath(orgSlug, projectId)}/new`);

  const parsed = assistantFormSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    redirect(`${assistantsPath(orgSlug, projectId)}/new?error=${encodeURIComponent(parsed.error.issues[0]?.message ?? "Datos inválidos")}`);
  }

  const created = await withOrgContext(userId, ctx.organization.id, (tx) =>
    createCustomAssistant(tx, { projectId, organizationId: ctx.organization.id, actorId: userId, data: parsed.data })
  );

  revalidatePath(chatPath(orgSlug, projectId));
  redirect(`${assistantsPath(orgSlug, projectId)}/${created.id}`);
}

export async function updateAssistantAction(
  orgSlug: string,
  projectId: string,
  assistantId: string,
  formData: FormData
): Promise<void> {
  const detailPath = `${assistantsPath(orgSlug, projectId)}/${assistantId}`;
  const { userId, ctx } = await requireAdminContext(orgSlug, projectId, detailPath);

  const parsed = assistantFormSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    redirect(`${detailPath}?error=${encodeURIComponent(parsed.error.issues[0]?.message ?? "Datos inválidos")}`);
  }

  try {
    await withOrgContext(userId, ctx.organization.id, (tx) =>
      updateCustomAssistant(tx, { projectId, organizationId: ctx.organization.id, actorId: userId, assistantId, data: parsed.data })
    );
  } catch (err) {
    if (err instanceof AssistantActionError) redirect(`${detailPath}?error=${encodeURIComponent(err.message)}`);
    throw err;
  }

  revalidatePath(chatPath(orgSlug, projectId));
  redirect(detailPath);
}

export async function setAssistantActiveAction(
  orgSlug: string,
  projectId: string,
  assistantId: string,
  formData: FormData
): Promise<void> {
  const detailPath = `${assistantsPath(orgSlug, projectId)}/${assistantId}`;
  const { userId, ctx } = await requireAdminContext(orgSlug, projectId, detailPath);
  const isActive = formData.get("isActive") === "true";

  try {
    await withOrgContext(userId, ctx.organization.id, (tx) =>
      setAssistantActive(tx, { projectId, organizationId: ctx.organization.id, actorId: userId, assistantId, isActive })
    );
  } catch (err) {
    if (err instanceof AssistantActionError) redirect(`${detailPath}?error=${encodeURIComponent(err.message)}`);
    throw err;
  }

  revalidatePath(chatPath(orgSlug, projectId));
  redirect(detailPath);
}

export async function archiveAssistantAction(orgSlug: string, projectId: string, assistantId: string): Promise<void> {
  const detailPath = `${assistantsPath(orgSlug, projectId)}/${assistantId}`;
  const { userId, ctx } = await requireAdminContext(orgSlug, projectId, detailPath);

  try {
    await withOrgContext(userId, ctx.organization.id, (tx) =>
      archiveCustomAssistant(tx, { projectId, organizationId: ctx.organization.id, actorId: userId, assistantId })
    );
  } catch (err) {
    if (err instanceof AssistantActionError) redirect(`${detailPath}?error=${encodeURIComponent(err.message)}`);
    throw err;
  }

  revalidatePath(chatPath(orgSlug, projectId));
  redirect(chatPath(orgSlug, projectId));
}

export async function duplicateAssistantAction(orgSlug: string, projectId: string, assistantId: string): Promise<void> {
  const detailPath = `${assistantsPath(orgSlug, projectId)}/${assistantId}`;
  const { userId, ctx } = await requireAdminContext(orgSlug, projectId, detailPath);

  let created;
  try {
    created = await withOrgContext(userId, ctx.organization.id, (tx) =>
      duplicateAssistant(tx, { projectId, organizationId: ctx.organization.id, actorId: userId, assistantId })
    );
  } catch (err) {
    if (err instanceof AssistantActionError) redirect(`${detailPath}?error=${encodeURIComponent(err.message)}`);
    throw err;
  }

  revalidatePath(chatPath(orgSlug, projectId));
  redirect(`${assistantsPath(orgSlug, projectId)}/${created.id}`);
}
