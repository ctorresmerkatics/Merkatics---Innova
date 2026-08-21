"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { resolveProjectContext } from "@/lib/project/resolve";
import { withOrgContext } from "@/lib/db/tenant-context";
import { assertRole, ForbiddenError } from "@/lib/auth/permissions";
import { updateDraftSection, BrainActionError } from "@/lib/brain/queries";
import { BRAIN_SECTIONS, SECTION_SCHEMAS, type BrainSectionKey } from "@/lib/brain/schema";

function isBrainSection(value: string): value is BrainSectionKey {
  return (BRAIN_SECTIONS as readonly string[]).includes(value);
}

export async function updateBrainSectionAction(
  orgSlug: string,
  projectId: string,
  section: string,
  formData: FormData
): Promise<void> {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const userId = session.user.id;

  if (!isBrainSection(section)) redirect(`/o/${orgSlug}/projects/${projectId}/brain`);

  const editPath = `/o/${orgSlug}/projects/${projectId}/brain/edit/${section}`;

  const ctx = await resolveProjectContext(userId, orgSlug, projectId);
  if (!ctx) redirect(`${editPath}?error=${encodeURIComponent("Proyecto no encontrado.")}`);

  try {
    assertRole(ctx.membership.role, "EDITOR", "editar el cerebro del proyecto");
  } catch (err) {
    if (err instanceof ForbiddenError) {
      redirect(`${editPath}?error=${encodeURIComponent(err.message)}`);
    }
    throw err;
  }

  const parsed = SECTION_SCHEMAS[section].safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    redirect(`${editPath}?error=${encodeURIComponent(parsed.error.issues[0]?.message ?? "Datos inválidos")}`);
  }

  try {
    await withOrgContext(userId, ctx.organization.id, (tx) =>
      updateDraftSection(tx, {
        projectId,
        organizationId: ctx.organization.id,
        actorId: userId,
        section,
        sectionData: parsed.data,
      })
    );
  } catch (err) {
    if (err instanceof BrainActionError) {
      redirect(`${editPath}?error=${encodeURIComponent(err.message)}`);
    }
    throw err;
  }

  revalidatePath(`/o/${orgSlug}/projects/${projectId}/brain`);

  const nextIndex = BRAIN_SECTIONS.indexOf(section) + 1;
  const next = BRAIN_SECTIONS[nextIndex];
  const destination = formData.get("wizard") === "1" && next
    ? `/o/${orgSlug}/projects/${projectId}/brain/edit/${next}?wizard=1`
    : `/o/${orgSlug}/projects/${projectId}/brain`;

  redirect(destination);
}
