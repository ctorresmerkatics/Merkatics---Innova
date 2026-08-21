import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/auth";
import { resolveProjectContext } from "@/lib/project/resolve";
import { withOrgContext } from "@/lib/db/tenant-context";
import { hasRole } from "@/lib/auth/permissions";
import { getAssistantForProject } from "@/lib/assistants/queries";
import {
  updateAssistantAction,
  setAssistantActiveAction,
  archiveAssistantAction,
  duplicateAssistantAction,
} from "../actions";

export default async function AssistantDetailPage({
  params,
  searchParams,
}: {
  params: { slug: string; projectId: string; assistantId: string };
  searchParams: { error?: string };
}) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const userId = session.user.id;

  const ctx = await resolveProjectContext(userId, params.slug, params.projectId);
  if (!ctx) notFound();

  const assistant = await withOrgContext(userId, ctx.organization.id, (tx) =>
    getAssistantForProject(tx, params.projectId, params.assistantId)
  );
  if (!assistant) notFound();

  const canManage = hasRole(ctx.membership.role, "ADMIN");
  const isEditableCustom = canManage && !assistant.isGlobal;
  const chatPath = `/o/${params.slug}/projects/${params.projectId}/chat`;

  const boundUpdate = updateAssistantAction.bind(null, params.slug, params.projectId, assistant.id);
  const boundSetActive = setAssistantActiveAction.bind(null, params.slug, params.projectId, assistant.id);
  const boundArchive = archiveAssistantAction.bind(null, params.slug, params.projectId, assistant.id);
  const boundDuplicate = duplicateAssistantAction.bind(null, params.slug, params.projectId, assistant.id);

  return (
    <main>
      <Link href={chatPath} style={{ fontSize: "0.875rem" }}>← Volver al chat</Link>
      <h1>{assistant.icon} {assistant.name}</h1>
      {searchParams.error && <p className="error">{searchParams.error}</p>}

      {assistant.isGlobal && (
        <p style={{ fontSize: "0.8rem", color: "#6b7280" }}>
          Este es un asistente predeterminado de Merkatics — no se puede editar ni archivar. Puedes duplicarlo para crear una versión personalizada de este proyecto.
        </p>
      )}
      {!assistant.isGlobal && !assistant.isActive && (
        <p style={{ fontSize: "0.8rem", color: "#b45309" }}>Este asistente está desactivado y no aparece como seleccionable.</p>
      )}
      {!assistant.isGlobal && assistant.archivedAt && (
        <p style={{ fontSize: "0.8rem", color: "#b91c1c" }}>Este asistente está archivado.</p>
      )}

      {canManage && (
        <div style={{ display: "flex", gap: "0.5rem", marginBottom: "1rem" }}>
          <form action={boundDuplicate}>
            <button className="btn" type="submit" style={{ background: "#374151" }}>Duplicar</button>
          </form>
          {isEditableCustom && !assistant.archivedAt && (
            <>
              <form action={boundSetActive}>
                <input type="hidden" name="isActive" value={(!assistant.isActive).toString()} />
                <button className="btn" type="submit" style={{ background: "#374151" }}>
                  {assistant.isActive ? "Desactivar" : "Activar"}
                </button>
              </form>
              <form action={boundArchive}>
                <button className="btn" type="submit" style={{ background: "#b91c1c" }}>Archivar</button>
              </form>
            </>
          )}
        </div>
      )}

      {isEditableCustom ? (
        <form action={boundUpdate} className="card">
          <div className="field">
            <label className="label" htmlFor="name">Nombre</label>
            <input className="input" id="name" name="name" type="text" defaultValue={assistant.name} required maxLength={120} />
          </div>
          <div className="field">
            <label className="label" htmlFor="icon">Icono (emoji)</label>
            <input className="input" id="icon" name="icon" type="text" defaultValue={assistant.icon} maxLength={8} />
          </div>
          <div className="field">
            <label className="label" htmlFor="description">Descripción</label>
            <textarea className="input" id="description" name="description" defaultValue={assistant.description} required rows={2} maxLength={500} />
          </div>
          <div className="field">
            <label className="label" htmlFor="specialty">Especialidad</label>
            <input className="input" id="specialty" name="specialty" type="text" defaultValue={assistant.specialty} required maxLength={200} />
          </div>
          <div className="field">
            <label className="label" htmlFor="objective">Objetivo</label>
            <textarea className="input" id="objective" name="objective" defaultValue={assistant.objective} required rows={2} maxLength={500} />
          </div>
          <div className="field">
            <label className="label" htmlFor="baseInstructions">Instrucciones base</label>
            <textarea className="input" id="baseInstructions" name="baseInstructions" defaultValue={assistant.baseInstructions} required rows={5} maxLength={4000} />
          </div>
          <div className="field">
            <label className="label" htmlFor="capabilities">Capacidades (una por línea)</label>
            <textarea className="input" id="capabilities" name="capabilities" defaultValue={assistant.capabilities.join("\n")} rows={3} maxLength={2000} />
          </div>
          <div className="field">
            <label className="label" htmlFor="restrictions">Restricciones (una por línea)</label>
            <textarea className="input" id="restrictions" name="restrictions" defaultValue={assistant.restrictions.join("\n")} rows={3} maxLength={2000} />
          </div>
          <button className="btn" type="submit">Guardar cambios</button>
        </form>
      ) : (
        <section className="card">
          <p><strong>Descripción:</strong> {assistant.description}</p>
          <p><strong>Especialidad:</strong> {assistant.specialty}</p>
          {assistant.mission && <p><strong>Misión:</strong> {assistant.mission}</p>}
          {assistant.professionalProfile && <p><strong>Perfil profesional:</strong> {assistant.professionalProfile}</p>}
          <p><strong>Objetivo:</strong> {assistant.objective}</p>
          {assistant.objectives.length > 0 && (
            <div>
              <strong>Objetivos:</strong>
              <ul>{assistant.objectives.map((o) => <li key={o}>{o}</li>)}</ul>
            </div>
          )}
          <p><strong>Instrucciones base:</strong> {assistant.baseInstructions}</p>
          {assistant.capabilities.length > 0 && (
            <div>
              <strong>Capacidades:</strong>
              <ul>{assistant.capabilities.map((c) => <li key={c}>{c}</li>)}</ul>
            </div>
          )}
          {assistant.restrictions.length > 0 && (
            <div>
              <strong>Restricciones:</strong>
              <ul>{assistant.restrictions.map((r) => <li key={r}>{r}</li>)}</ul>
            </div>
          )}
          {assistant.requiredInfo.length > 0 && (
            <div>
              <strong>Información que necesita para ayudar bien:</strong>
              <ul>{assistant.requiredInfo.map((r) => <li key={r}>{r}</li>)}</ul>
            </div>
          )}
          {assistant.diagnosticQuestions.length > 0 && (
            <div>
              <strong>Preguntas de diagnóstico sugeridas:</strong>
              <ul>{assistant.diagnosticQuestions.map((q) => <li key={q}>{q}</li>)}</ul>
            </div>
          )}
          {Array.isArray(assistant.taskTypes) && assistant.taskTypes.length > 0 && (
            <div>
              <strong>Tipos de tarea y nivel de modelo:</strong>
              <ul>
                {(assistant.taskTypes as Array<{ name: string; modelLevel: string; description: string }>).map((t) => (
                  <li key={t.name}>
                    {t.name} — {t.modelLevel === "primary" ? "Principal" : "Económico"} ({t.description})
                  </li>
                ))}
              </ul>
            </div>
          )}
          {assistant.outputFormats.length > 0 && (
            <p><strong>Formatos de salida disponibles:</strong> {assistant.outputFormats.join(", ")}</p>
          )}
          {assistant.qualityCriteria.length > 0 && (
            <div>
              <strong>Criterios de calidad:</strong>
              <ul>{assistant.qualityCriteria.map((q) => <li key={q}>{q}</li>)}</ul>
            </div>
          )}
          {assistant.exampleDeliverables.length > 0 && (
            <p><strong>Ejemplos de entregables:</strong> {assistant.exampleDeliverables.join(", ")}</p>
          )}
          <p><strong>Modelo recomendado:</strong> {assistant.recommendedModel === "primary" ? "Principal" : assistant.recommendedModel === "economy" ? "Económico" : "Mixto (según tarea)"}</p>
        </section>
      )}
    </main>
  );
}
