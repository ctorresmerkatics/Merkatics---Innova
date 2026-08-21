import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/auth";
import { resolveProjectContext } from "@/lib/project/resolve";
import { withOrgContext } from "@/lib/db/tenant-context";
import { hasRole } from "@/lib/auth/permissions";
import { listSourcesWithEmbeddingStatus } from "@/lib/brain/queries";
import { ALLOWED_EXTENSIONS, MAX_FILE_SIZE_BYTES } from "@/lib/files/validate";
import {
  createManualSourceAction,
  uploadFileSourceAction,
  retrySourceAction,
  reprocessEmbeddingsAction,
} from "./actions";

const STATUS_LABELS: Record<string, string> = {
  PENDING: "Pendiente",
  PROCESSING: "Procesando",
  READY: "Listo",
  ERROR: "Error",
};

const STATUS_COLORS: Record<string, string> = {
  PENDING: "#9ca3af",
  PROCESSING: "#d97706",
  READY: "#15803d",
  ERROR: "#b91c1c",
};

export default async function BrainSourcesPage({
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

  const sources = await withOrgContext(userId, ctx.organization.id, (tx) =>
    listSourcesWithEmbeddingStatus(tx, params.projectId)
  );

  const canEdit = hasRole(ctx.membership.role, "EDITOR");
  const brainPath = `/o/${params.slug}/projects/${params.projectId}/brain`;
  const boundManual = createManualSourceAction.bind(null, params.slug, params.projectId);
  const boundUpload = uploadFileSourceAction.bind(null, params.slug, params.projectId);
  const boundRetry = retrySourceAction.bind(null, params.slug, params.projectId);
  const boundReprocess = reprocessEmbeddingsAction.bind(null, params.slug, params.projectId);

  return (
    <main>
      <Link href={brainPath} style={{ fontSize: "0.875rem" }}>← Volver al cerebro</Link>
      <h1>Fuentes de conocimiento — {ctx.project.name}</h1>
      {searchParams.error && <p className="error">{searchParams.error}</p>}

      {sources.length === 0 ? (
        <p>Todavía no hay fuentes cargadas para este proyecto.</p>
      ) : (
        <table style={{ width: "100%", borderCollapse: "collapse", marginBottom: "1.5rem" }}>
          <thead>
            <tr style={{ textAlign: "left", fontSize: "0.75rem", color: "#6b7280" }}>
              <th>Nombre</th>
              <th>Tipo</th>
              <th>Estado</th>
              <th>Fecha</th>
              {canEdit && <th></th>}
            </tr>
          </thead>
          <tbody>
            {sources.map((source) => (
              <tr key={source.id} style={{ borderTop: "1px solid #e5e5e5" }}>
                <td>{source.title}</td>
                <td>{source.sourceType === "MANUAL" ? "Registro manual" : "Archivo"}</td>
                <td>
                  <span style={{ color: STATUS_COLORS[source.status] }}>{STATUS_LABELS[source.status]}</span>
                  {source.status === "ERROR" && source.errorMessage && (
                    <div style={{ fontSize: "0.75rem", color: "#b91c1c" }}>{source.errorMessage}</div>
                  )}
                  {source.status === "READY" && source.needsReembedding && (
                    <div style={{ fontSize: "0.75rem", color: "#b45309" }}>
                      Embeddings desactualizados (cambió el modelo configurado)
                    </div>
                  )}
                </td>
                <td style={{ fontSize: "0.8rem", color: "#6b7280" }}>
                  {source.createdAt.toLocaleString("es-MX")}
                </td>
                {canEdit && (
                  <td>
                    {source.status === "ERROR" && (
                      <form action={boundRetry}>
                        <input type="hidden" name="sourceId" value={source.id} />
                        <button className="btn" type="submit" style={{ background: "#374151" }}>
                          Reintentar
                        </button>
                      </form>
                    )}
                    {source.status === "READY" && source.needsReembedding && (
                      <form action={boundReprocess}>
                        <input type="hidden" name="sourceId" value={source.id} />
                        <button className="btn" type="submit" style={{ background: "#374151" }}>
                          Reprocesar embeddings
                        </button>
                      </form>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {canEdit && (
        <div style={{ display: "grid", gap: "1rem", gridTemplateColumns: "1fr 1fr" }}>
          <section className="card">
            <h2>Registrar conocimiento manualmente</h2>
            <form action={boundManual}>
              <div className="field">
                <label className="label" htmlFor="title">Título</label>
                <input className="input" id="title" name="title" type="text" required maxLength={200} />
              </div>
              <div className="field">
                <label className="label" htmlFor="text">Contenido</label>
                <textarea className="input" id="text" name="text" required rows={6} maxLength={20000} />
              </div>
              <button className="btn" type="submit">Guardar fuente</button>
            </form>
          </section>

          <section className="card">
            <h2>Cargar archivo</h2>
            <p style={{ fontSize: "0.8rem", color: "#6b7280" }}>
              Formatos aceptados: {ALLOWED_EXTENSIONS.join(", ")}. Máximo {MAX_FILE_SIZE_BYTES / (1024 * 1024)}MB.
            </p>
            <form action={boundUpload}>
              <div className="field">
                <label className="label" htmlFor="file">Archivo</label>
                <input className="input" id="file" name="file" type="file" required accept={ALLOWED_EXTENSIONS.join(",")} />
              </div>
              <button className="btn" type="submit">Subir archivo</button>
            </form>
          </section>
        </div>
      )}
    </main>
  );
}
