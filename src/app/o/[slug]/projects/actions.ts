"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { resolveMembership } from "@/lib/org/resolve";
import { withOrgContext } from "@/lib/db/tenant-context";
import { assertRole, ForbiddenError } from "@/lib/auth/permissions";
import { createProjectSchema } from "@/lib/validation/project";

export async function createProjectAction(orgSlug: string, formData: FormData): Promise<void> {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const userId = session.user.id;

  const ctx = await resolveMembership(userId, orgSlug);
  if (!ctx) redirect(`/o/${orgSlug}/projects?error=${encodeURIComponent("Organización no encontrada.")}`);

  try {
    assertRole(ctx.membership.role, "EDITOR", "crear proyecto");
  } catch (err) {
    if (err instanceof ForbiddenError) {
      redirect(`/o/${orgSlug}/projects?error=${encodeURIComponent(err.message)}`);
    }
    throw err;
  }

  const parsed = createProjectSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    redirect(`/o/${orgSlug}/projects?error=${encodeURIComponent(parsed.error.issues[0]?.message ?? "Datos inválidos")}`);
  }

  await withOrgContext(userId, ctx.organization.id, async (tx) => {
    const project = await tx.project.create({
      data: {
        organizationId: ctx.organization.id,
        name: parsed.data.name,
        description: parsed.data.description || null,
        createdById: userId,
      },
    });

    await tx.auditLog.create({
      data: {
        organizationId: ctx.organization.id,
        actorUserId: userId,
        action: "project.created",
        targetType: "project",
        targetId: project.id,
      },
    });
  });

  revalidatePath(`/o/${orgSlug}/projects`);
  redirect(`/o/${orgSlug}/projects`);
}
