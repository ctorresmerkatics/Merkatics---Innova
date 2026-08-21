import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/auth";
import { resolveMembership } from "@/lib/org/resolve";
import { withOrgContext } from "@/lib/db/tenant-context";

export default async function ProjectDetailPage({
  params,
}: {
  params: { slug: string; projectId: string };
}) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const userId = session.user.id;

  const ctx = await resolveMembership(userId, params.slug);
  if (!ctx) notFound();

  const project = await withOrgContext(userId, ctx.organization.id, (tx) =>
    // RLS filtra automáticamente por organization_id = app.current_org_id,
    // así que este findUnique no puede devolver un proyecto de otra organización
    // aunque projectId sea válido pero pertenezca a otro tenant.
    tx.project.findUnique({ where: { id: params.projectId } })
  );

  if (!project) notFound();

  return (
    <main className="card">
      <h1>{project.name}</h1>
      <p style={{ color: "#6b7280" }}>{project.description || "Sin descripción."}</p>
      <p style={{ fontSize: "0.75rem", color: "#6b7280" }}>Estado: {project.status}</p>
      <p style={{ marginTop: "1.5rem", display: "flex", gap: "0.5rem" }}>
        <Link className="btn" href={`/o/${params.slug}/projects/${params.projectId}/brain`}>
          Cerebro del proyecto
        </Link>
        <Link className="btn" href={`/o/${params.slug}/projects/${params.projectId}/chat`} style={{ background: "#374151" }}>
          Chat de asistentes
        </Link>
      </p>
      <p style={{ fontSize: "0.8rem", color: "#9ca3af", marginTop: "0.5rem" }}>
        Los asistentes todavía responden con un mensaje simulado: la IA real se conecta en una fase posterior (ver docs/IMPLEMENTATION_PLAN.md).
      </p>
    </main>
  );
}
