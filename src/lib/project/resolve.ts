import { cache } from "react";
import { resolveMembership, type OrgContext } from "@/lib/org/resolve";
import { withOrgContext } from "@/lib/db/tenant-context";

export type ProjectContext = OrgContext & {
  project: { id: string; name: string; description: string | null };
};

/**
 * Resuelve organización + membresía (ver resolveMembership) y además
 * verifica que el proyecto exista y pertenezca a esa organización. RLS ya
 * filtra `projects` por organización, así que un `findUnique` por id no
 * puede devolver un proyecto de otro tenant — esta función es la que deben
 * usar todas las páginas/acciones bajo `/o/[slug]/projects/[projectId]/...`.
 */
export const resolveProjectContext = cache(
  async (userId: string, orgSlug: string, projectId: string): Promise<ProjectContext | null> => {
    const orgCtx = await resolveMembership(userId, orgSlug);
    if (!orgCtx) return null;

    const project = await withOrgContext(userId, orgCtx.organization.id, (tx) =>
      tx.project.findUnique({
        where: { id: projectId },
        select: { id: true, name: true, description: true },
      })
    );
    if (!project) return null;

    return { ...orgCtx, project };
  }
);
