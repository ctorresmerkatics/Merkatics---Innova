import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/auth";
import { resolveProjectContext } from "@/lib/project/resolve";
import { withOrgContext } from "@/lib/db/tenant-context";
import { hasRole } from "@/lib/auth/permissions";
import { getConversationWithMessages } from "@/lib/chat/queries";
import { ChatPanel } from "./chat-panel";

export default async function ConversationPage({
  params,
}: {
  params: { slug: string; projectId: string; conversationId: string };
}) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const userId = session.user.id;

  const ctx = await resolveProjectContext(userId, params.slug, params.projectId);
  if (!ctx) notFound();

  // getConversationWithMessages verifica explícitamente que la conversación
  // pertenezca a params.projectId — un conversationId de otro proyecto (o de
  // otra organización) escrito a mano en la URL da 404, no la conversación.
  const conversation = await withOrgContext(userId, ctx.organization.id, (tx) =>
    getConversationWithMessages(tx, params.projectId, params.conversationId)
  );
  if (!conversation) notFound();

  const canSend = hasRole(ctx.membership.role, "EDITOR");
  const canOverrideModelLevel = hasRole(ctx.membership.role, "ADMIN");
  const chatPath = `/o/${params.slug}/projects/${params.projectId}/chat`;

  return (
    <main>
      <Link href={chatPath} style={{ fontSize: "0.875rem" }}>← Volver al chat</Link>
      <h1>{conversation.assistant.icon} {conversation.title}</h1>
      <p style={{ fontSize: "0.8rem", color: "#6b7280" }}>
        Asistente: {conversation.assistant.name} — {conversation.assistant.specialty} · Proyecto: {ctx.project.name}
      </p>

      <ChatPanel
        orgSlug={params.slug}
        projectId={params.projectId}
        conversationId={conversation.id}
        canSend={canSend}
        canOverrideModelLevel={canOverrideModelLevel}
        isArchived={conversation.status === "ARCHIVED"}
        initialMessages={conversation.messages}
        assistant={{
          name: conversation.assistant.name,
          icon: conversation.assistant.icon,
          taskTypes: conversation.assistant.taskTypes as Array<{ name: string; modelLevel: string; description: string }>,
          outputFormats: conversation.assistant.outputFormats as string[],
          recommendedModel: conversation.assistant.recommendedModel,
        }}
      />
    </main>
  );
}
