import { describe, it, expect, beforeAll, afterAll } from "vitest";
import bcrypt from "bcryptjs";
import pg from "pg";
import { prisma } from "../src/lib/db/prisma";
import { withOrgContext } from "../src/lib/db/tenant-context";
import { createOrganizationWithOwner } from "../src/lib/org/create";
import { createManualSource } from "../src/lib/brain/queries";
import { createConversation } from "../src/lib/chat/queries";
import { sendMessageFull } from "../src/lib/chat/send-message";
import { retrieveRelevantChunks } from "../src/lib/ai/retrieval";
import { embedTexts } from "../src/lib/ai/embedding-gateway";
import { aiConfig } from "../src/lib/ai/config";
import { BudgetExceededError } from "../src/lib/ai/errors";

const adminCleanupClient = new pg.Client(process.env.DATABASE_URL);

describe("RAG y chat real (con proveedores simulados)", () => {
  const runId = Date.now();
  let userA: { id: string };
  let userB: { id: string };
  let orgA: { id: string; slug: string };
  let orgB: { id: string; slug: string };
  let projectA1: { id: string };
  let projectA2: { id: string };
  let projectB1: { id: string };
  let globalAssistantId: string;

  beforeAll(async () => {
    const passwordHash = await bcrypt.hash("Password123!", 4);
    userA = await prisma.user.create({ data: { name: "Owner A", email: `rag-owner-a-${runId}@test.local`, passwordHash } });
    userB = await prisma.user.create({ data: { name: "Owner B", email: `rag-owner-b-${runId}@test.local`, passwordHash } });

    ({ organization: orgA } = await createOrganizationWithOwner({ ownerId: userA.id, name: "RAG Org A", slug: `rag-org-a-${runId}` }));
    ({ organization: orgB } = await createOrganizationWithOwner({ ownerId: userB.id, name: "RAG Org B", slug: `rag-org-b-${runId}` }));

    projectA1 = await withOrgContext(userA.id, orgA.id, (tx) =>
      tx.project.create({ data: { organizationId: orgA.id, name: "RAG Proyecto A1", createdById: userA.id } })
    );
    projectA2 = await withOrgContext(userA.id, orgA.id, (tx) =>
      tx.project.create({ data: { organizationId: orgA.id, name: "RAG Proyecto A2", createdById: userA.id } })
    );
    projectB1 = await withOrgContext(userB.id, orgB.id, (tx) =>
      tx.project.create({ data: { organizationId: orgB.id, name: "RAG Proyecto B1", createdById: userB.id } })
    );

    const anyGlobal = await prisma.assistantProfile.findFirst({ where: { isGlobal: true } });
    if (!anyGlobal) throw new Error("No hay asistentes globales sembrados — correr `npm run seed:assistants` primero.");
    globalAssistantId = anyGlobal.id;
  });

  afterAll(async () => {
    await adminCleanupClient.connect();
    const orgIds = [orgA.id, orgB.id];
    const userIds = [userA.id, userB.id];
    await adminCleanupClient.query(`DELETE FROM messages WHERE organization_id = ANY($1)`, [orgIds]);
    await adminCleanupClient.query(`DELETE FROM conversations WHERE organization_id = ANY($1)`, [orgIds]);
    await adminCleanupClient.query(`DELETE FROM brain_source_chunks WHERE organization_id = ANY($1)`, [orgIds]);
    await adminCleanupClient.query(`DELETE FROM brain_sources WHERE organization_id = ANY($1)`, [orgIds]);
    await adminCleanupClient.query(
      `UPDATE project_brains SET draft_version_id = NULL, approved_version_id = NULL WHERE organization_id = ANY($1)`,
      [orgIds]
    );
    await adminCleanupClient.query(`DELETE FROM brain_versions WHERE organization_id = ANY($1)`, [orgIds]);
    await adminCleanupClient.query(`DELETE FROM project_brains WHERE organization_id = ANY($1)`, [orgIds]);
    await adminCleanupClient.query(`DELETE FROM assistant_profiles WHERE organization_id = ANY($1)`, [orgIds]);
    await adminCleanupClient.query(`DELETE FROM memberships WHERE organization_id = ANY($1)`, [orgIds]);
    await adminCleanupClient.query(`DELETE FROM audit_logs WHERE organization_id = ANY($1)`, [orgIds]);
    await adminCleanupClient.query(`DELETE FROM projects WHERE organization_id = ANY($1)`, [orgIds]);
    await adminCleanupClient.query(`DELETE FROM organizations WHERE id = ANY($1)`, [orgIds]);
    await adminCleanupClient.query(`DELETE FROM users WHERE id = ANY($1)`, [userIds]);
    await adminCleanupClient.end();
    await prisma.$disconnect();
  });

  it("un mensaje sin cerebro aprobado ni fuentes recibe el aviso de informacion insuficiente, sin llamar al proveedor", async () => {
    const conversation = await withOrgContext(userA.id, orgA.id, (tx) =>
      createConversation(tx, {
        projectId: projectA1.id,
        organizationId: orgA.id,
        actorId: userA.id,
        assistantId: globalAssistantId,
        title: "Sin contexto todavía",
      })
    );

    const { assistantMessage } = await sendMessageFull({
      projectId: projectA1.id,
      organizationId: orgA.id,
      actorId: userA.id,
      conversationId: conversation.id,
      content: "¿Cuál es nuestra propuesta de valor?",
    });

    expect(assistantMessage.content).toContain("no hay suficiente información aprobada");
    expect(assistantMessage.model).toBeNull();
    expect(assistantMessage.costUsd).toBeNull();
  });

  const SHARED_TEXT = "Merkatics ayuda a equipos de marketing a centralizar su conocimiento y activarlo con IA.";

  it("la recuperación semántica está limitada al proyecto activo (no se filtra entre proyectos de la misma organización)", async () => {
    await withOrgContext(userA.id, orgA.id, (tx) =>
      createManualSource(tx, {
        projectId: projectA1.id,
        organizationId: orgA.id,
        actorId: userA.id,
        title: "Fuente de A1",
        text: SHARED_TEXT,
      })
    );
    // Misma organización, mismo texto, OTRO proyecto: nunca debe aparecer al buscar desde A1 ni A2.
    await withOrgContext(userA.id, orgA.id, (tx) =>
      createManualSource(tx, {
        projectId: projectA2.id,
        organizationId: orgA.id,
        actorId: userA.id,
        title: "Fuente de A2",
        text: SHARED_TEXT,
      })
    );

    const embedded = await embedTexts([SHARED_TEXT]);

    const resultsA1 = await withOrgContext(userA.id, orgA.id, (tx) =>
      retrieveRelevantChunks(tx, { projectId: projectA1.id, organizationId: orgA.id, queryEmbedding: embedded.embeddings[0]! })
    );
    expect(resultsA1.length).toBeGreaterThan(0);
    expect(resultsA1.every((c) => c.sourceTitle === "Fuente de A1")).toBe(true);

    const resultsA2 = await withOrgContext(userA.id, orgA.id, (tx) =>
      retrieveRelevantChunks(tx, { projectId: projectA2.id, organizationId: orgA.id, queryEmbedding: embedded.embeddings[0]! })
    );
    expect(resultsA2.length).toBeGreaterThan(0);
    expect(resultsA2.every((c) => c.sourceTitle === "Fuente de A2")).toBe(true);
  });

  it("una organización no puede recuperar chunks de otra (RLS)", async () => {
    const embedded = await embedTexts([SHARED_TEXT]);
    const resultsFromOrgB = await withOrgContext(userB.id, orgB.id, (tx) =>
      retrieveRelevantChunks(tx, { projectId: projectA1.id, organizationId: orgB.id, queryEmbedding: embedded.embeddings[0]! })
    );
    expect(resultsFromOrgB).toHaveLength(0);
  });

  it("un mensaje con fuentes relevantes produce citas exactas de la fuente y el fragmento usados", async () => {
    // Aprobar el cerebro no es necesario aquí: basta con que haya fuentes
    // relevantes para que hasEnoughContext sea verdadero.
    const conversation = await withOrgContext(userA.id, orgA.id, (tx) =>
      createConversation(tx, {
        projectId: projectA1.id,
        organizationId: orgA.id,
        actorId: userA.id,
        assistantId: globalAssistantId,
        title: "Con fuentes",
      })
    );

    const { assistantMessage } = await sendMessageFull({
      projectId: projectA1.id,
      organizationId: orgA.id,
      actorId: userA.id,
      conversationId: conversation.id,
      content: SHARED_TEXT, // mismo texto exacto de la fuente => similitud garantizada de 1.0 con el embedding simulado
    });

    expect(assistantMessage.status).toBe("COMPLETE");
    const citations = assistantMessage.citations as Array<{ sourceTitle: string; chunkIndex: number; similarity: number }> | null;
    expect(citations).not.toBeNull();
    expect(citations!.some((c) => c.sourceTitle === "Fuente de A1")).toBe(true);
    expect(citations!.every((c) => c.similarity >= 0.99)).toBe(true);
  });

  it("respeta el presupuesto diario por organización y no genera ninguna respuesta si ya se alcanzó", async () => {
    const conversation = await withOrgContext(userA.id, orgA.id, (tx) =>
      createConversation(tx, {
        projectId: projectA1.id,
        organizationId: orgA.id,
        actorId: userA.id,
        assistantId: globalAssistantId,
        title: "Presupuesto agotado",
      })
    );

    const originalBudget = aiConfig.AI_DAILY_BUDGET_USD;
    aiConfig.AI_DAILY_BUDGET_USD = -1; // siempre "ya alcanzado", sin depender de gasto acumulado real
    try {
      await expect(
        sendMessageFull({
          projectId: projectA1.id,
          organizationId: orgA.id,
          actorId: userA.id,
          conversationId: conversation.id,
          content: "¿Esto debería bloquearse?",
        })
      ).rejects.toThrow(BudgetExceededError);
    } finally {
      aiConfig.AI_DAILY_BUDGET_USD = originalBudget;
    }
  });

  it("un proyecto no puede usar una conversación de otro (integridad conversación↔proyecto)", async () => {
    const conversation = await withOrgContext(userA.id, orgA.id, (tx) =>
      createConversation(tx, {
        projectId: projectA1.id,
        organizationId: orgA.id,
        actorId: userA.id,
        assistantId: globalAssistantId,
        title: "Solo de A1",
      })
    );

    await expect(
      sendMessageFull({
        projectId: projectA2.id, // proyecto equivocado a propósito
        organizationId: orgA.id,
        actorId: userA.id,
        conversationId: conversation.id,
        content: "Intento cruzado",
      })
    ).rejects.toThrow();
  });
});
