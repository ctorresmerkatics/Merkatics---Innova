import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/auth";
import { resolveProjectContext } from "@/lib/project/resolve";
import { withOrgContext } from "@/lib/db/tenant-context";
import { hasRole } from "@/lib/auth/permissions";
import { getBrainSummary } from "@/lib/brain/queries";
import { computeBrainProgress } from "@/lib/brain/progress";
import { listSelectableAssistants } from "@/lib/assistants/queries";
import { listConversations } from "@/lib/chat/queries";
import { createConversationAction, archiveConversationAction, reopenConversationAction } from "./actions";

export default async function ChatLandingPage({
  params,
  searchParams,
}: {
  params: { slug: string; projectId: string };
  searchParams: { error?: string; assistant?: string };
}) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const userId = session.user.id;

  const ctx = await resolveProjectContext(userId, params.slug, params.projectId);
  if (!ctx) notFound();

  const [{ draft, approved }, assistants, conversations] = await withOrgContext(
    userId,
    ctx.organization.id,
    async (tx) => {
      const brain = await getBrainSummary(tx, params.projectId);
      const assistants = await listSelectableAssistants(tx, params.projectId);
      const conversations = await listConversations(tx, {
        projectId: params.projectId,
        assistantId: searchParams.assistant,
      });
      return [brain, assistants, conversations] as const;
    }
  );

  const activeContent = draft?.content ?? approved?.content ?? null;
  const progress = activeContent ? computeBrainProgress(activeContent) : null;

  const canUseChat = hasRole(ctx.membership.role, "EDITOR");
  const canManageAssistants = hasRole(ctx.membership.role, "ADMIN");
  const basePath = `/o/${params.slug}/projects/${params.projectId}/chat`;

  const boundCreate = createConversationAction.bind(null, params.slug, params.projectId);
  const boundArchive = archiveConversationAction.bind(null, params.slug, params.projectId);
  const boundReopen = reopenConversationAction.bind(null, params.slug, params.projectId);

  return (
    <main>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem" }}>
        <h1>Chat de asistentes — {ctx.project.name}</h1>
        {canManageAssistants && <Link href={`${basePath}/assistants/new`}>Crear asistente personalizado</Link>}
      </div>

      {searchParams.error && <p className="error">{searchParams.error}</p>}

      <section className="card" style={{ marginBottom: "1rem", fontSize: "0.875rem" }}>
        <strong>Cerebro del proyecto</strong>
        {approved ? (
          <div style={{ marginTop: "0.25rem", color: "#4b5563" }}>
            Aprobado (v{approved.versionNumber}) el {approved.approvedAt?.toLocaleString("es-MX")} · {progress?.percent}% de información completada.
          </div>
        ) : (
          <div style={{ marginTop: "0.25rem", color: "#b45309" }}>
            ⚠ Este proyecto todavía no tiene una versión del cerebro aprobada. Los asistentes tendrán menos contexto hasta que se apruebe.
            {progress && <> Borrador actual: {progress.percent}% completado.</>}
          </div>
        )}
        <div style={{ marginTop: "0.25rem" }}>
          <Link href={`/o/${params.slug}/projects/${params.projectId}/brain`}>Ver cerebro del proyecto</Link>
        </div>
      </section>

      <h2>Asistentes disponibles</h2>
      {!canUseChat && (
        <p style={{ fontSize: "0.8rem", color: "#6b7280" }}>Tu rol ({ctx.membership.role}) permite ver el chat pero no iniciar conversaciones.</p>
      )}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: "0.75rem", marginBottom: "1.5rem" }}>
        {assistants.map((assistant) => (
          <section key={assistant.id} className="card">
            <div style={{ fontSize: "1.5rem" }}>{assistant.icon}</div>
            <strong>{assistant.name}</strong>
            <p style={{ fontSize: "0.8rem", color: "#6b7280" }}>{assistant.specialty}</p>
            <p style={{ fontSize: "0.8rem" }}>{assistant.description}</p>
            {assistant.capabilities.length > 0 && (
              <ul style={{ fontSize: "0.72rem", color: "#4b5563", margin: "0.35rem 0 0 1rem", padding: 0 }}>
                {assistant.capabilities.slice(0, 2).map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            )}
            <div style={{ display: "flex", gap: "0.35rem", marginTop: "0.4rem", flexWrap: "wrap" }}>
              <span style={{ fontSize: "0.68rem", background: "#eef2ff", color: "#3730a3", borderRadius: "999px", padding: "0.1rem 0.5rem" }}>
                {assistant.recommendedModel === "primary" ? "Modelo principal" : assistant.recommendedModel === "economy" ? "Modelo económico" : "Modelo mixto"}
              </span>
              <span
                style={{
                  fontSize: "0.68rem",
                  background: assistant.isActive ? "#ecfdf5" : "#fef2f2",
                  color: assistant.isActive ? "#065f46" : "#991b1b",
                  borderRadius: "999px",
                  padding: "0.1rem 0.5rem",
                }}
              >
                {assistant.isActive ? "Activo" : "Inactivo"}
              </span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: "0.5rem" }}>
              <Link href={`${basePath}?assistant=${assistant.id}`} style={{ fontSize: "0.75rem" }}>
                Ver conversaciones
              </Link>
              {!assistant.isGlobal && canManageAssistants && (
                <Link href={`${basePath}/assistants/${assistant.id}`} style={{ fontSize: "0.75rem" }}>
                  Gestionar
                </Link>
              )}
            </div>
            {canUseChat && (
              <form action={boundCreate} style={{ marginTop: "0.5rem" }}>
                <input type="hidden" name="assistantId" value={assistant.id} />
                <input className="input" name="title" type="text" placeholder="Título de la conversación" required maxLength={200} />
                <button className="btn" type="submit" style={{ marginTop: "0.4rem", width: "100%" }}>
                  Iniciar conversación
                </button>
              </form>
            )}
          </section>
        ))}
      </div>

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <h2>Conversaciones{searchParams.assistant ? " (filtradas por asistente)" : ""}</h2>
        {searchParams.assistant && <Link href={basePath}>Quitar filtro</Link>}
      </div>

      {conversations.length === 0 ? (
        <p>Todavía no hay conversaciones{searchParams.assistant ? " con este asistente" : ""}.</p>
      ) : (
        <div style={{ display: "grid", gap: "0.5rem" }}>
          {conversations.map((conversation) => (
            <div key={conversation.id} className="card" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div>
                <Link href={`${basePath}/${conversation.id}`}>
                  {conversation.assistant.icon} {conversation.title}
                </Link>
                <div style={{ fontSize: "0.75rem", color: "#6b7280" }}>
                  {conversation.assistant.name} · {conversation._count.messages} mensajes · {conversation.status === "ARCHIVED" ? "Archivada" : "Activa"} · por {conversation.createdBy.name}
                </div>
              </div>
              {canUseChat && (
                <form action={conversation.status === "ARCHIVED" ? boundReopen : boundArchive}>
                  <input type="hidden" name="conversationId" value={conversation.id} />
                  <button className="btn" type="submit" style={{ background: "#374151" }}>
                    {conversation.status === "ARCHIVED" ? "Reabrir" : "Archivar"}
                  </button>
                </form>
              )}
            </div>
          ))}
        </div>
      )}
    </main>
  );
}
