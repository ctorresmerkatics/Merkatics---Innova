"use server";

import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { prisma } from "@/lib/db/prisma";
import { createOrganizationSchema } from "@/lib/validation/organization";
import { slugify } from "@/lib/slug";
import { createOrganizationWithOwner } from "@/lib/org/create";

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

  const { organization } = await createOrganizationWithOwner({ ownerId: userId, name, slug });

  redirect(`/o/${organization.slug}/projects`);
}
