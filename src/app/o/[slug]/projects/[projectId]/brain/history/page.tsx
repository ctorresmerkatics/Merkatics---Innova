import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/auth";
import { resolveProjectContext } from "@/lib/project/resolve";
import { withOrgContext } from "@/lib/db/tenant-context";
import { hasRole } from "@/lib/auth/permissions";
import { listVersions } from "@/lib/brain/queries";
import { computeBrainProgress } from "@/lib/brain/progress";
import { restoreBrainVersionAction } from "../actions";

const STATUS_LABELS: Record<string, string> = {
  DRAFT: "Borrador",
  IN_REVIEW: "En revisión",
  APPROVED: "Aprobado",
};

export default async function BrainHistoryPage({
  params,
  searchParams,
}: {
  params: { slug: string; projectId: string };
  searchParams: { error?: string };
}) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const userId = session.user.id;

  const ctx = await resolveProjectContext(userId, params.slug, params.projectId);
  if (!ctx) notFound();

  const versions = await withOrgContext(userId, ctx.organization.id, (tx) =>
    listVersions(tx, params.projectId)
  );

  const canRestore = hasRole(ctx.membership.role, "EDITOR");
  const brainPath = `/o/${params.slug}/projects/${params.projectId}/brain`;
  const boundRestore = restoreBrainVersionAction.bind(null, params.slug, params.projectId);

  return (
    <main>
      <Link href={brainPath} style={{ fontSize: "0.875rem" }}>← Volver al cerebro</Link>
      <h1>Historial de versiones — {ctx.project.name}</h1>
      {searchParams.error && <p className="error">{searchParams.error}</p>}

      {versions.length === 0 ? (
        <p>Todavía no hay versiones del cerebro para este proyecto.</p>
      ) : (
        <div style={{ display: "grid", gap: "0.75rem" }}>
          {versions.map((version) => {
            const progress = computeBrainProgress(version.content);
            return (
              <section key={version.id} className="card">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <strong>
                    v{version.versionNumber} — {STATUS_LABELS[version.status]}
                  </strong>
                  <span style={{ fontSize: "0.8rem", color: "#6b7280" }}>{progress.percent}% completo</span>
                </div>
                <div style={{ fontSize: "0.8rem", color: "#6b7280", marginTop: "0.25rem" }}>
                  Creada por {version.createdBy.name} el {version.createdAt.toLocaleString("es-MX")}
                  {version.approvedBy && version.approvedAt && (
                    <> · Aprobada por {version.approvedBy.name} el {version.approvedAt.toLocaleString("es-MX")}</>
                  )}
                  {version.restoredFromId && <> · Restaurada desde otra versión</>}
                </div>
                {canRestore && (
                  <form action={boundRestore} style={{ marginTop: "0.5rem" }}>
                    <input type="hidden" name="versionId" value={version.id} />
                    <button className="btn" type="submit" style={{ background: "#374151" }}>
                      Restaurar esta versión
                    </button>
                  </form>
                )}
              </section>
            );
          })}
        </div>
      )}
    </main>
  );
}
