import { cache } from "react";
import { withUserContext } from "@/lib/db/tenant-context";
import type { Role } from "@/lib/auth/permissions";

export type OrgContext = {
  organization: { id: string; name: string; slug: string };
  membership: { id: string; role: Role };
};

/**
 * Resuelve la organización por slug y verifica que el usuario sea miembro.
 * Esta es la verificación de autorización de la capa de aplicación; RLS
 * (ver tenant-context.ts) es la segunda capa, no la primera.
 *
 * Envuelto en React `cache()` para deduplicar dentro de un mismo request
 * (layout + page suelen resolver el mismo slug).
 */
export const resolveMembership = cache(
  async (userId: string, orgSlug: string): Promise<OrgContext | null> => {
    return withUserContext(userId, async (tx) => {
      const organization = await tx.organization.findUnique({
        where: { slug: orgSlug },
        select: { id: true, name: true, slug: true },
      });
      if (!organization) return null;

      const membership = await tx.membership.findUnique({
        where: { userId_organizationId: { userId, organizationId: organization.id } },
        select: { id: true, role: true },
      });
      if (!membership) return null;

      return { organization, membership: membership as { id: string; role: Role } };
    });
  }
);
