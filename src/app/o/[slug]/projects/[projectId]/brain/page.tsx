import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/auth";
import { resolveProjectContext } from "@/lib/project/resolve";
import { withOrgContext } from "@/lib/db/tenant-context";
import { hasRole } from "@/lib/auth/permissions";
import { getBrainSummary } from "@/lib/brain/queries";
import { computeBrainProgress } from "@/lib/brain/progress";
import { EMPTY_BRAIN_CONTENT, BRAIN_SECTIONS, SECTION_LABELS, type BrainContent } from "@/lib/brain/schema";
import {
  submitBrainForReviewAction,
  approveBrainVersionAction,
  rejectBrainVersionAction,
} from "./actions";

const STATUS_LABELS: Record<string, string> = {
  DRAFT: "Borrador",
  IN_REVIEW: "En revisión",
  APPROVED: "Aprobado",
};

function sectionPreview(content: BrainContent, section: keyof BrainContent): string {
  const values = Object.values(content[section]);
  const flat = values.flatMap((v) => (Array.isArray(v) ? v : [v])).filter(Boolean);
  if (flat.length === 0) return "Sin información todavía.";
  return flat.slice(0, 3).join(" · ") + (flat.length > 3 ? "…" : "");
}

export default async function ProjectBrainPage({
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

  const { draft, approved } = await withOrgContext(userId, ctx.organization.id, (tx) =>
    getBrainSummary(tx, params.projectId)
  );

  const activeContent = draft?.content ?? approved?.content ?? EMPTY_BRAIN_CONTENT;
  const progress = computeBrainProgress(activeContent);

  const canEdit = hasRole(ctx.membership.role, "EDITOR");
  const canApprove = hasRole(ctx.membership.role, "ADMIN");
  const basePath = `/o/${params.slug}/projects/${params.projectId}/brain`;

  const boundSubmit = submitBrainForReviewAction.bind(null, params.slug, params.projectId);
  const boundApprove = approveBrainVersionAction.bind(null, params.slug, params.projectId);
  const boundReject = rejectBrainVersionAction.bind(null, params.slug, params.projectId);

  return (
    <main>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem" }}>
        <h1>Cerebro de {ctx.project.name}</h1>
        <div style={{ display: "flex", gap: "0.75rem", fontSize: "0.8rem" }}>
          <Link href={`${basePath}/sources`}>Fuentes de conocimiento</Link>
          <Link href={`${basePath}/history`}>Historial de versiones</Link>
        </div>
      </div>

      {searchParams.error && <p className="error">{searchParams.error}</p>}

      <section className="card" style={{ marginBottom: "1rem" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <strong>Avance del cerebro</strong>
          <span>{progress.percent}% ({progress.filled}/{progress.total} campos)</span>
        </div>
        <div style={{ background: "#e5e7eb", borderRadius: "999px", height: "0.5rem", marginTop: "0.5rem" }}>
          <div
            style={{
              width: `${progress.percent}%`,
              background: "#111827",
              height: "100%",
              borderRadius: "999px",
              transition: "width 0.2s",
            }}
          />
        </div>

        <div style={{ marginTop: "1rem", fontSize: "0.875rem", display: "flex", flexDirection: "column", gap: "0.25rem" }}>
          <div>
            Borrador actual:{" "}
            {draft ? (
              <strong>{STATUS_LABELS[draft.status]} (v{draft.versionNumber})</strong>
            ) : (
              <span style={{ color: "#6b7280" }}>ninguno</span>
            )}
          </div>
          <div>
            Última versión aprobada:{" "}
            {approved ? (
              <strong>v{approved.versionNumber} — {approved.approvedAt?.toLocaleString("es-MX")}</strong>
            ) : (
              <span style={{ color: "#6b7280" }}>ninguna todavía</span>
            )}
          </div>
        </div>

        {!draft && !approved && canEdit && (
          <div style={{ marginTop: "1rem" }}>
            <Link className="btn" href={`${basePath}/edit/${BRAIN_SECTIONS[0]}?wizard=1`}>
              Comenzar configuración guiada
            </Link>
          </div>
        )}

        {draft && canEdit && draft.status === "DRAFT" && (
          <form action={boundSubmit} style={{ marginTop: "1rem" }}>
            <button className="btn" type="submit">Enviar a revisión</button>
          </form>
        )}

        {draft && canApprove && draft.status === "IN_REVIEW" && (
          <div style={{ marginTop: "1rem", display: "flex", gap: "0.5rem" }}>
            <form action={boundApprove}>
              <button className="btn" type="submit">Aprobar</button>
            </form>
            <form action={boundReject}>
              <button className="btn" type="submit" style={{ background: "#b91c1c" }}>Rechazar</button>
            </form>
          </div>
        )}
        {draft && draft.status === "IN_REVIEW" && !canApprove && (
          <p style={{ fontSize: "0.8rem", color: "#6b7280", marginTop: "0.5rem" }}>
            Esta versión está en revisión; solo un rol ADMIN u OWNER puede aprobarla o rechazarla.
          </p>
        )}
      </section>

      <div style={{ display: "grid", gap: "0.75rem" }}>
        {BRAIN_SECTIONS.map((section) => (
          <section key={section} className="card">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <strong>{SECTION_LABELS[section]}</strong>
              {canEdit && <Link href={`${basePath}/edit/${section}`}>Editar</Link>}
            </div>
            <p style={{ fontSize: "0.875rem", color: "#4b5563", marginTop: "0.25rem" }}>
              {sectionPreview(activeContent, section)}
            </p>
          </section>
        ))}
      </div>

      {!canEdit && (
        <p style={{ fontSize: "0.8rem", color: "#6b7280", marginTop: "1rem" }}>
          Tu rol ({ctx.membership.role}) permite ver el cerebro pero no editarlo.
        </p>
      )}
    </main>
  );
}
