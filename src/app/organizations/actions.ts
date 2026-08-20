"use server";

import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { prisma } from "@/lib/db/prisma";
import { withUserContext } from "@/lib/db/tenant-context";
import { createOrganizationSchema } from "@/lib/validation/organization";
import { slugify } from "@/lib/slug";

export async function createOrganizationAction(formData: FormData): Promise<void> {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const userId = session.user.id;

  const parsed = createOrganizationSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    redirect(`/organizations?error=${encodeURIComponent(parsed.error.issues[0]?.message ?? "Datos inválidos")}`);
  }

  const { name } = parsed.data;
  const baseSlug = slugify(name);

  let slug = baseSlug;
  let suffix = 1;
  // La comprobación de unicidad no necesita contexto de tenant: `slug` es único global.
  while (await prisma.organization.findUnique({ where: { slug } })) {
    slug = `${baseSlug}-${suffix++}`;
  }

  const created = await withUserContext(userId, async (tx) => {
    const organization = await tx.organization.create({ data: { name, slug } });

    // Se fija el contexto de organización recién creada dentro de la misma
    // transacción, para poder insertar la membresía OWNER (ver política RLS
    // memberships_manage_within_org_context en scripts/setup-db-roles.mjs).
    await tx.$executeRaw`SELECT set_config('app.current_org_id', ${organization.id}, true)`;

    await tx.membership.create({
      data: { userId, organizationId: organization.id, role: "OWNER" },
    });

    await tx.auditLog.create({
      data: {
        organizationId: organization.id,
        actorUserId: userId,
        action: "organization.created",
        targetType: "organization",
        targetId: organization.id,
      },
    });

    return organization;
  });

  redirect(`/o/${created.slug}/projects`);
}
