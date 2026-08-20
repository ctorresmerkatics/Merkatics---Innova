"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { resolveMembership } from "@/lib/org/resolve";
import { prisma } from "@/lib/db/prisma";
import { withOrgContext } from "@/lib/db/tenant-context";
import { assertRole, hasRole, ForbiddenError } from "@/lib/auth/permissions";
import { addMemberSchema, changeRoleSchema, removeMemberSchema } from "@/lib/validation/member";

function errorRedirect(orgSlug: string, message: string): never {
  redirect(`/o/${orgSlug}/members?error=${encodeURIComponent(message)}`);
}

export async function addMemberAction(orgSlug: string, formData: FormData): Promise<void> {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const userId = session.user.id;

  const ctx = await resolveMembership(userId, orgSlug);
  if (!ctx) errorRedirect(orgSlug, "Organización no encontrada.");

  try {
    assertRole(ctx.membership.role, "ADMIN", "agregar miembros");
  } catch (err) {
    if (err instanceof ForbiddenError) errorRedirect(orgSlug, err.message);
    throw err;
  }

  const parsed = addMemberSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    errorRedirect(orgSlug, parsed.error.issues[0]?.message ?? "Datos inválidos");
  }

  // La tabla `users` no tiene RLS: se puede buscar por email sin contexto de tenant.
  const targetUser = await prisma.user.findUnique({ where: { email: parsed.data.email } });
  if (!targetUser) {
    errorRedirect(
      orgSlug,
      "No existe una cuenta con ese correo. La persona debe registrarse primero en /register (fase 0: sin invitaciones por email)."
    );
  }

  await withOrgContext(userId, ctx.organization.id, async (tx) => {
    const existing = await tx.membership.findUnique({
      where: { userId_organizationId: { userId: targetUser.id, organizationId: ctx.organization.id } },
    });
    if (existing) {
      errorRedirect(orgSlug, "Esa persona ya es miembro de la organización.");
    }

    const membership = await tx.membership.create({
      data: { userId: targetUser.id, organizationId: ctx.organization.id, role: parsed.data.role },
    });

    await tx.auditLog.create({
      data: {
        organizationId: ctx.organization.id,
        actorUserId: userId,
        action: "member.added",
        targetType: "membership",
        targetId: membership.id,
        metadata: { targetUserId: targetUser.id, role: parsed.data.role },
      },
    });
  });

  revalidatePath(`/o/${orgSlug}/members`);
  redirect(`/o/${orgSlug}/members`);
}

export async function changeMemberRoleAction(orgSlug: string, formData: FormData): Promise<void> {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const userId = session.user.id;

  const ctx = await resolveMembership(userId, orgSlug);
  if (!ctx) errorRedirect(orgSlug, "Organización no encontrada.");

  try {
    assertRole(ctx.membership.role, "ADMIN", "cambiar el rol de un miembro");
  } catch (err) {
    if (err instanceof ForbiddenError) errorRedirect(orgSlug, err.message);
    throw err;
  }

  const parsed = changeRoleSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    errorRedirect(orgSlug, parsed.error.issues[0]?.message ?? "Datos inválidos");
  }

  // Solo un OWNER puede otorgar o revocar el rol OWNER.
  if (parsed.data.role === "OWNER" && !hasRole(ctx.membership.role, "OWNER")) {
    errorRedirect(orgSlug, "Solo un propietario puede asignar el rol OWNER.");
  }

  await withOrgContext(userId, ctx.organization.id, async (tx) => {
    const target = await tx.membership.findUnique({ where: { id: parsed.data.membershipId } });
    if (!target || target.organizationId !== ctx.organization.id) {
      errorRedirect(orgSlug, "Miembro no encontrado.");
    }
    if (target.role === "OWNER" && !hasRole(ctx.membership.role, "OWNER")) {
      errorRedirect(orgSlug, "Solo un propietario puede modificar a otro propietario.");
    }

    await tx.membership.update({ where: { id: target.id }, data: { role: parsed.data.role } });

    await tx.auditLog.create({
      data: {
        organizationId: ctx.organization.id,
        actorUserId: userId,
        action: "member.role_changed",
        targetType: "membership",
        targetId: target.id,
        metadata: { from: target.role, to: parsed.data.role },
      },
    });
  });

  revalidatePath(`/o/${orgSlug}/members`);
  redirect(`/o/${orgSlug}/members`);
}

export async function removeMemberAction(orgSlug: string, formData: FormData): Promise<void> {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const userId = session.user.id;

  const ctx = await resolveMembership(userId, orgSlug);
  if (!ctx) errorRedirect(orgSlug, "Organización no encontrada.");

  try {
    assertRole(ctx.membership.role, "ADMIN", "eliminar un miembro");
  } catch (err) {
    if (err instanceof ForbiddenError) errorRedirect(orgSlug, err.message);
    throw err;
  }

  const parsed = removeMemberSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    errorRedirect(orgSlug, "Datos inválidos");
  }

  await withOrgContext(userId, ctx.organization.id, async (tx) => {
    const target = await tx.membership.findUnique({ where: { id: parsed.data.membershipId } });
    if (!target || target.organizationId !== ctx.organization.id) {
      errorRedirect(orgSlug, "Miembro no encontrado.");
    }
    if (target.role === "OWNER" && !hasRole(ctx.membership.role, "OWNER")) {
      errorRedirect(orgSlug, "Solo un propietario puede eliminar a otro propietario.");
    }
    if (target.userId === userId) {
      errorRedirect(orgSlug, "No puedes eliminarte a ti mismo.");
    }

    await tx.membership.delete({ where: { id: target.id } });

    await tx.auditLog.create({
      data: {
        organizationId: ctx.organization.id,
        actorUserId: userId,
        action: "member.removed",
        targetType: "membership",
        targetId: target.id,
        metadata: { removedUserId: target.userId },
      },
    });
  });

  revalidatePath(`/o/${orgSlug}/members`);
  redirect(`/o/${orgSlug}/members`);
}
