import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/auth";
import { resolveMembership } from "@/lib/org/resolve";
import { withOrgContext } from "@/lib/db/tenant-context";
import { hasRole } from "@/lib/auth/permissions";
import { createProjectAction } from "./actions";

export default async function ProjectsPage({
  params,
  searchParams,
}: {
  params: { slug: string };
  searchParams: { error?: string };
}) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const userId = session.user.id;

  const ctx = await resolveMembership(userId, params.slug);
  if (!ctx) notFound();

  const projects = await withOrgContext(userId, ctx.organization.id, (tx) =>
    tx.project.findMany({ orderBy: { createdAt: "desc" } })
  );

  const canCreate = hasRole(ctx.membership.role, "EDITOR");
  const boundCreateAction = createProjectAction.bind(null, params.slug);

  return (
    <main>
      <h1>Proyectos de {ctx.organization.name}</h1>

      {projects.length === 0 ? (
        <p>Todavía no hay proyectos en esta organización.</p>
      ) : (
        <ul>
          {projects.map((project) => (
            <li key={project.id} className="card" style={{ marginBottom: "0.75rem", listStyle: "none" }}>
              <Link href={`/o/${params.slug}/projects/${project.id}`}>{project.name}</Link>
              <div style={{ fontSize: "0.75rem", color: "#6b7280" }}>{project.status}</div>
            </li>
          ))}
        </ul>
      )}

      {canCreate && (
        <section className="card" style={{ marginTop: "1.5rem" }}>
          <h2>Crear proyecto</h2>
          {searchParams.error && <p className="error">{searchParams.error}</p>}
          <form action={boundCreateAction}>
            <div className="field">
              <label className="label" htmlFor="name">Nombre</label>
              <input className="input" id="name" name="name" type="text" required maxLength={120} />
            </div>
            <div className="field">
              <label className="label" htmlFor="description">Descripción (opcional)</label>
              <input className="input" id="description" name="description" type="text" maxLength={2000} />
            </div>
            <button className="btn" type="submit">Crear proyecto</button>
          </form>
        </section>
      )}
      {!canCreate && (
        <p style={{ fontSize: "0.875rem", color: "#6b7280" }}>
          Tu rol ({ctx.membership.role}) no permite crear proyectos.
        </p>
      )}
    </main>
  );
}
