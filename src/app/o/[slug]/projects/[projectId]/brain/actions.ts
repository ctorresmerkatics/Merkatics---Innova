"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { resolveProjectContext } from "@/lib/project/resolve";
import { withOrgContext } from "@/lib/db/tenant-context";
import { assertRole, ForbiddenError } from "@/lib/auth/permissions";
import {
  submitForReview,
  approveVersion,
  rejectVersion,
  restoreVersion,
  BrainActionError,
} from "@/lib/brain/queries";

function brainPath(orgSlug: string, projectId: string) {
  return `/o/${orgSlug}/projects/${projectId}/brain`;
}

function errorRedirect(orgSlug: string, projectId: string, message: string): never {
  redirect(`${brainPath(orgSlug, projectId)}?error=${encodeURIComponent(message)}`);
}

async function requireContext(orgSlug: string, projectId: string) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const ctx = await resolveProjectContext(session.user.id, orgSlug, projectId);
  if (!ctx) errorRedirect(orgSlug, projectId, "Proyecto no encontrado.");
  return { userId: session.user.id, ctx };
}

export async function submitBrainForReviewAction(orgSlug: string, projectId: string): Promise<void> {
  const { userId, ctx } = await requireContext(orgSlug, projectId);

  try {
    assertRole(ctx.membership.role, "EDITOR", "enviar el cerebro a revisión");
  } catch (err) {
    if (err instanceof ForbiddenError) errorRedirect(orgSlug, projectId, err.message);
    throw err;
  }

  try {
    await withOrgContext(userId, ctx.organization.id, (tx) =>
      submitForReview(tx, { projectId, organizationId: ctx.organization.id, actorId: userId })
    );
  } catch (err) {
    if (err instanceof BrainActionError) errorRedirect(orgSlug, projectId, err.message);
    throw err;
  }

  revalidatePath(brainPath(orgSlug, projectId));
  redirect(brainPath(orgSlug, projectId));
}

export async function approveBrainVersionAction(orgSlug: string, projectId: string): Promise<void> {
  const { userId, ctx } = await requireContext(orgSlug, projectId);

  try {
    assertRole(ctx.membership.role, "ADMIN", "aprobar el cerebro del proyecto");
  } catch (err) {
    if (err instanceof ForbiddenError) errorRedirect(orgSlug, projectId, err.message);
    throw err;
  }

  try {
    await withOrgContext(userId, ctx.organization.id, (tx) =>
      approveVersion(tx, { projectId, organizationId: ctx.organization.id, actorId: userId })
    );
  } catch (err) {
    if (err instanceof BrainActionError) errorRedirect(orgSlug, projectId, err.message);
    throw err;
  }

  revalidatePath(brainPath(orgSlug, projectId));
  redirect(brainPath(orgSlug, projectId));
}

export async function rejectBrainVersionAction(orgSlug: string, projectId: string): Promise<void> {
  const { userId, ctx } = await requireContext(orgSlug, projectId);

  try {
    assertRole(ctx.membership.role, "ADMIN", "rechazar el cerebro del proyecto");
  } catch (err) {
    if (err instanceof ForbiddenError) errorRedirect(orgSlug, projectId, err.message);
    throw err;
  }

  try {
    await withOrgContext(userId, ctx.organization.id, (tx) =>
      rejectVersion(tx, { projectId, organizationId: ctx.organization.id, actorId: userId })
    );
  } catch (err) {
    if (err instanceof BrainActionError) errorRedirect(orgSlug, projectId, err.message);
    throw err;
  }

  revalidatePath(brainPath(orgSlug, projectId));
  redirect(brainPath(orgSlug, projectId));
}

export async function restoreBrainVersionAction(
  orgSlug: string,
  projectId: string,
  formData: FormData
): Promise<void> {
  const { userId, ctx } = await requireContext(orgSlug, projectId);

  try {
    assertRole(ctx.membership.role, "EDITOR", "restaurar una versión anterior del cerebro");
  } catch (err) {
    if (err instanceof ForbiddenError) errorRedirect(orgSlug, projectId, err.message);
    throw err;
  }

  const versionId = String(formData.get("versionId") ?? "");
  if (!versionId) errorRedirect(orgSlug, projectId, "Versión inválida.");

  try {
    await withOrgContext(userId, ctx.organization.id, (tx) =>
      restoreVersion(tx, { projectId, organizationId: ctx.organization.id, actorId: userId, versionId })
    );
  } catch (err) {
    if (err instanceof BrainActionError) errorRedirect(orgSlug, projectId, err.message);
    throw err;
  }

  revalidatePath(brainPath(orgSlug, projectId));
  redirect(brainPath(orgSlug, projectId));
}
