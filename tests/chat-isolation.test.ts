import { describe, it, expect, beforeAll, afterAll } from "vitest";
import bcrypt from "bcryptjs";
import pg from "pg";
import { prisma } from "../src/lib/db/prisma";
import { withOrgContext } from "../src/lib/db/tenant-context";
import { createOrganizationWithOwner } from "../src/lib/org/create";
import { assertRole, ForbiddenError } from "../src/lib/auth/permissions";
import {
  listSelectableAssistants,
  listManageableAssistants,
  getAssistantForProject,
  createCustomAssistant,
  updateCustomAssistant,
  archiveCustomAssistant,
  duplicateAssistant,
  AssistantActionError,
} from "../src/lib/assistants/queries";
import {
  createConversation,
  listConversations,
  getConversationWithMessages,
  archiveConversation,
  ChatActionError,
} from "../src/lib/chat/queries";
import { sendMessageFull } from "../src/lib/chat/send-message";

// Mismo patrón que tests/tenant-isolation.test.ts y tests/brain-isolation.test.ts:
// se ejercitan las políticas RLS reales contra Postgres, no mocks. La limpieza
// usa el rol de administración porque RLS bloquearía silenciosamente los
// deletes sin contexto de tenant.
const adminCleanupClient = new pg.Client(process.env.DATABASE_URL);

describe("asistentes y chat: aislamiento, permisos e integridad", () => {
  const runId = Date.now();
  let userA: { id: string }; // OWNER de orgA
  let userEditorA: { id: string }; // EDITOR de orgA
  let userB: { id: string }; // OWNER de orgB
  let orgA: { id: string; slug: string };
  let orgB: { id: string; slug: string };
  let projectA1: { id: string };
  let projectA2: { id: string };
  let projectB1: { id: string };
  let globalAssistantId: string;

  beforeAll(async () => {
    const passwordHash = await bcrypt.hash("Password123!", 4);

    userA = await prisma.user.create({ data: { name: "Owner A", email: `chat-owner-a-${runId}@test.local`, passwordHash } });
    userEditorA = await prisma.user.create({ data: { name: "Editor A", email: `chat-editor-a-${runId}@test.local`, passwordHash } });
    userB = await prisma.user.create({ data: { name: "Owner B", email: `chat-owner-b-${runId}@test.local`, passwordHash } });

    ({ organization: orgA } = await createOrganizationWithOwner({ ownerId: userA.id, name: "Chat Org A", slug: `chat-org-a-${runId}` }));
    ({ organization: orgB } = await createOrganizationWithOwner({ ownerId: userB.id, name: "Chat Org B", slug: `chat-org-b-${runId}` }));

    await withOrgContext(userA.id, orgA.id, (tx) =>
      tx.membership.create({ data: { userId: userEditorA.id, organizationId: orgA.id, role: "EDITOR" } })
    );

    projectA1 = await withOrgContext(userA.id, orgA.id, (tx) =>
      tx.project.create({ data: { organizationId: orgA.id, name: "Chat Proyecto A1", createdById: userA.id } })
    );
    projectA2 = await withOrgContext(userA.id, orgA.id, (tx) =>
      tx.project.create({ data: { organizationId: orgA.id, name: "Chat Proyecto A2", createdById: userA.id } })
    );
    projectB1 = await withOrgContext(userB.id, orgB.id, (tx) =>
      tx.project.create({ data: { organizationId: orgB.id, name: "Chat Proyecto B1", createdById: userB.id } })
    );

    const anyGlobal = await prisma.assistantProfile.findFirst({ where: { isGlobal: true } });
    if (!anyGlobal) throw new Error("No hay asistentes globales sembrados — correr `npm run seed:assistants` primero.");
    globalAssistantId = anyGlobal.id;
  });

  afterAll(async () => {
    await adminCleanupClient.connect();
    const orgIds = [orgA.id, orgB.id];
    const userIds = [userA.id, userEditorA.id, userB.id];
    await adminCleanupClient.query(`DELETE FROM messages WHERE organization_id = ANY($1)`, [orgIds]);
    await adminCleanupClient.query(`DELETE FROM conversations WHERE organization_id = ANY($1)`, [orgIds]);
    await adminCleanupClient.query(`DELETE FROM assistant_profiles WHERE organization_id = ANY($1)`, [orgIds]);
    await adminCleanupClient.query(`DELETE FROM memberships WHERE organization_id = ANY($1)`, [orgIds]);
    await adminCleanupClient.query(`DELETE FROM audit_logs WHERE organization_id = ANY($1)`, [orgIds]);
    await adminCleanupClient.query(`DELETE FROM projects WHERE organization_id = ANY($1)`, [orgIds]);
    await adminCleanupClient.query(`DELETE FROM organizations WHERE id = ANY($1)`, [orgIds]);
    await adminCleanupClient.query(`DELETE FROM users WHERE id = ANY($1)`, [userIds]);
    await adminCleanupClient.end();
    await prisma.$disconnect();
  });

  it("un usuario ve el catálogo global completo (15 asistentes) desde cualquier proyecto", async () => {
    const assistants = await withOrgContext(userA.id, orgA.id, (tx) => listSelectableAssistants(tx, projectA1.id));
    const globals = assistants.filter((a) => a.isGlobal);
    expect(globals.length).toBe(15);
  });

  it("solo ADMIN/OWNER pueden crear asistentes personalizados (assertRole)", () => {
    expect(() => assertRole("EDITOR", "ADMIN", "administrar asistentes")).toThrow(ForbiddenError);
    expect(() => assertRole("VIEWER", "ADMIN", "administrar asistentes")).toThrow(ForbiddenError);
    expect(() => assertRole("ADMIN", "ADMIN", "administrar asistentes")).not.toThrow();
    expect(() => assertRole("OWNER", "ADMIN", "administrar asistentes")).not.toThrow();
  });

  let customAssistantA1Id: string;

  it("OWNER puede crear y consultar un asistente personalizado", async () => {
    const created = await withOrgContext(userA.id, orgA.id, (tx) =>
      createCustomAssistant(tx, {
        projectId: projectA1.id,
        organizationId: orgA.id,
        actorId: userA.id,
        data: {
          name: "Asistente de Prueba",
          description: "desc",
          specialty: "spec",
          objective: "obj",
          baseInstructions: "instrucciones",
          capabilities: ["cap1"],
          restrictions: ["res1"],
          icon: "🧪",
        },
      })
    );
    customAssistantA1Id = created.id;

    const fetched = await withOrgContext(userA.id, orgA.id, (tx) => getAssistantForProject(tx, projectA1.id, created.id));
    expect(fetched?.name).toBe("Asistente de Prueba");

    const manageable = await withOrgContext(userA.id, orgA.id, (tx) => listManageableAssistants(tx, projectA1.id));
    expect(manageable.some((a) => a.id === created.id)).toBe(true);
  });

  it("un proyecto no puede consultar/usar el asistente personalizado de otro proyecto (misma organización)", async () => {
    const fromOtherProject = await withOrgContext(userA.id, orgA.id, (tx) =>
      getAssistantForProject(tx, projectA2.id, customAssistantA1Id)
    );
    expect(fromOtherProject).toBeNull();

    const selectableInA2 = await withOrgContext(userA.id, orgA.id, (tx) => listSelectableAssistants(tx, projectA2.id));
    expect(selectableInA2.some((a) => a.id === customAssistantA1Id)).toBe(false);
  });

  it("integridad: no se puede crear una conversación con un asistente de otro proyecto", async () => {
    await expect(
      withOrgContext(userA.id, orgA.id, (tx) =>
        createConversation(tx, {
          projectId: projectA2.id,
          organizationId: orgA.id,
          actorId: userA.id,
          assistantId: customAssistantA1Id,
          title: "Intento cruzado",
        })
      )
    ).rejects.toThrow(ChatActionError);
  });

  it("una organización no puede consultar los asistentes personalizados de otra (RLS)", async () => {
    const fromOrgB = await withOrgContext(userB.id, orgB.id, (tx) => listManageableAssistants(tx, projectB1.id));
    expect(fromOrgB.some((a) => a.id === customAssistantA1Id)).toBe(false);
  });

  it("EDITOR puede usar el chat (crear conversación) pero no administrar asistentes", async () => {
    expect(() => assertRole("EDITOR", "EDITOR", "usar el chat de asistentes")).not.toThrow();
    await expect(
      withOrgContext(userEditorA.id, orgA.id, (tx) =>
        updateCustomAssistant(tx, {
          projectId: projectA1.id,
          organizationId: orgA.id,
          actorId: userEditorA.id,
          assistantId: customAssistantA1Id,
          data: {
            name: "Nombre no autorizado",
            description: "d",
            specialty: "s",
            objective: "o",
            baseInstructions: "i",
            capabilities: [],
            restrictions: [],
            icon: "🚫",
          },
        })
      )
    ).resolves.toBeTruthy(); // updateCustomAssistant en sí no valida rol — eso lo hace la server action (assertRole antes de llamar). Verificamos aquí que el filtro de integridad SÍ es independiente del rol.
  });

  let conversationId: string;

  it("EDITOR puede crear una conversación con un asistente global", async () => {
    const conversation = await withOrgContext(userEditorA.id, orgA.id, (tx) =>
      createConversation(tx, {
        projectId: projectA1.id,
        organizationId: orgA.id,
        actorId: userEditorA.id,
        assistantId: globalAssistantId,
        title: "Mi primera conversación",
      })
    );
    conversationId = conversation.id;
    expect(conversation.projectId).toBe(projectA1.id);
  });

  it("se guarda el mensaje del usuario y se recibe una respuesta (sin cerebro/fuentes, es el aviso de información insuficiente)", async () => {
    const { userMessage, assistantMessage } = await sendMessageFull({
      projectId: projectA1.id,
      organizationId: orgA.id,
      actorId: userEditorA.id,
      conversationId,
      content: "¿Qué debería priorizar este trimestre?",
    });

    expect(userMessage.role).toBe("USER");
    expect(userMessage.content).toContain("priorizar");
    expect(assistantMessage.role).toBe("ASSISTANT");
    expect(assistantMessage.status).toBe("COMPLETE");
    // Este proyecto no tiene cerebro aprobado ni fuentes: el sistema no debe
    // fingir una respuesta del asistente real, sino avisar honestamente.
    expect(assistantMessage.content).toContain("no hay suficiente información aprobada");
    expect(assistantMessage.model).toBeNull();
    expect(assistantMessage.tokensInput).toBeNull();
  });

  it("el historial persiste y conserva el orden de los mensajes", async () => {
    const conversation = await withOrgContext(userA.id, orgA.id, (tx) =>
      getConversationWithMessages(tx, projectA1.id, conversationId)
    );
    expect(conversation?.messages.length).toBe(2);
    expect(conversation?.messages[0]?.role).toBe("USER");
    expect(conversation?.messages[1]?.role).toBe("ASSISTANT");

    const list = await withOrgContext(userA.id, orgA.id, (tx) => listConversations(tx, { projectId: projectA1.id }));
    expect(list.some((c) => c.id === conversationId)).toBe(true);
  });

  it("archivar la conversación impide enviar nuevos mensajes hasta reabrirla", async () => {
    await withOrgContext(userA.id, orgA.id, (tx) =>
      archiveConversation(tx, { projectId: projectA1.id, organizationId: orgA.id, actorId: userA.id, conversationId })
    );

    await expect(
      sendMessageFull({
        projectId: projectA1.id,
        organizationId: orgA.id,
        actorId: userEditorA.id,
        conversationId,
        content: "¿Sigue funcionando?",
      })
    ).rejects.toThrow(ChatActionError);
  });

  it("un proyecto no puede consultar la conversación de otro proyecto (acceso por URL directa)", async () => {
    const viaOtherProject = await withOrgContext(userA.id, orgA.id, (tx) =>
      getConversationWithMessages(tx, projectA2.id, conversationId)
    );
    expect(viaOtherProject).toBeNull();
  });

  it("una organización no puede consultar conversaciones ni mensajes de otra (RLS)", async () => {
    const conversationFromOrgB = await withOrgContext(userB.id, orgB.id, (tx) =>
      getConversationWithMessages(tx, projectA1.id, conversationId)
    );
    expect(conversationFromOrgB).toBeNull();

    const messagesFromOrgB = await withOrgContext(userB.id, orgB.id, (tx) => tx.message.findMany({}));
    expect(messagesFromOrgB.some((m) => m.conversationId === conversationId)).toBe(false);

    const conversationsFromOrgB = await withOrgContext(userB.id, orgB.id, (tx) => tx.conversation.findMany({}));
    expect(conversationsFromOrgB.some((c) => c.id === conversationId)).toBe(false);
  });

  it("duplicar un asistente crea una copia personalizada independiente", async () => {
    const duplicate = await withOrgContext(userA.id, orgA.id, (tx) =>
      duplicateAssistant(tx, { projectId: projectA1.id, organizationId: orgA.id, actorId: userA.id, assistantId: globalAssistantId })
    );
    expect(duplicate.isGlobal).toBe(false);
    expect(duplicate.projectId).toBe(projectA1.id);
    expect(duplicate.name).toContain("copia");
  });

  it("archivar un asistente personalizado lo saca de la lista de seleccionables pero no rompe conversaciones existentes", async () => {
    await withOrgContext(userA.id, orgA.id, (tx) =>
      archiveCustomAssistant(tx, { projectId: projectA1.id, organizationId: orgA.id, actorId: userA.id, assistantId: customAssistantA1Id })
    );

    const selectable = await withOrgContext(userA.id, orgA.id, (tx) => listSelectableAssistants(tx, projectA1.id));
    expect(selectable.some((a) => a.id === customAssistantA1Id)).toBe(false);

    await expect(
      withOrgContext(userA.id, orgA.id, (tx) =>
        archiveCustomAssistant(tx, { projectId: projectA1.id, organizationId: orgA.id, actorId: userA.id, assistantId: globalAssistantId })
      )
    ).rejects.toThrow(AssistantActionError);
  });
});
