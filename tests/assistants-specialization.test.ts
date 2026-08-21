import { describe, it, expect, beforeAll, afterAll } from "vitest";
import bcrypt from "bcryptjs";
import pg from "pg";
import { prisma } from "../src/lib/db/prisma";
import { withOrgContext } from "../src/lib/db/tenant-context";
import { createOrganizationWithOwner } from "../src/lib/org/create";
import { createManualSource, getOrCreateDraftVersion, updateDraftSection, submitForReview, approveVersion } from "../src/lib/brain/queries";
import { createCustomAssistant } from "../src/lib/assistants/queries";
import { createConversation } from "../src/lib/chat/queries";
import { sendMessageFull } from "../src/lib/chat/send-message";
import { resolveModelLevel } from "../src/lib/ai/task-policy";
import { ModelLevelOverrideNotAuthorizedError } from "../src/lib/ai/errors";
import { DEFAULT_ASSISTANT_CATALOG } from "../src/lib/assistants/catalog";
import type { TaskTypeDefinition } from "../src/lib/assistants/types";
import { EMPTY_BRAIN_CONTENT } from "../src/lib/brain/schema";

// Evaluaciones automatizadas de la especialización de asistentes (Fase 2.4),
// siempre con el proveedor simulado (nunca APIs reales). El proveedor
// simulado (src/lib/ai/providers/simulated-llm.ts) devuelve `model:
// "simulated-<nivel>"`, lo cual permite verificar end-to-end qué nivel de
// modelo realmente se usó sin necesitar inspeccionar el prompt directamente
// (eso ya se cubre a fondo en tests/prompt-builder.test.ts).
const adminCleanupClient = new pg.Client(process.env.DATABASE_URL);

describe("especialización de asistentes (Fase 2.4)", () => {
  const runId = Date.now();
  let owner: { id: string };
  let org: { id: string; slug: string };
  let project: { id: string };
  const SHARED_TEXT = "Merkatics ayuda a equipos de marketing a centralizar su conocimiento y activarlo con IA.";

  const copywriter = DEFAULT_ASSISTANT_CATALOG.find((a) => a.slug === "copywriter-conversion")!;
  const growthDirector = DEFAULT_ASSISTANT_CATALOG.find((a) => a.slug === "director-crecimiento")!;
  let copywriterId: string;
  let growthDirectorId: string;
  // Cada prueba que envía un mensaje real usa su propio usuario: el límite de
  // tasa (src/lib/ai/rate-limit.ts) es por usuario y en memoria de proceso —
  // reusar el mismo actor en 7-8 pruebas de este archivo lo agotaría sin que
  // eso tenga nada que ver con lo que cada prueba intenta verificar.
  const senders: { id: string }[] = [];
  let nextSenderIndex = 0;
  function nextSender(): string {
    const sender = senders[nextSenderIndex];
    nextSenderIndex += 1;
    return sender!.id;
  }

  beforeAll(async () => {
    const passwordHash = await bcrypt.hash("Password123!", 4);
    owner = await prisma.user.create({ data: { name: "Owner Specialization", email: `specialization-owner-${runId}@test.local`, passwordHash } });
    ({ organization: org } = await createOrganizationWithOwner({ ownerId: owner.id, name: "Specialization Org", slug: `specialization-org-${runId}` }));

    project = await withOrgContext(owner.id, org.id, (tx) =>
      tx.project.create({ data: { organizationId: org.id, name: "Proyecto Especialización", createdById: owner.id } })
    );

    for (let i = 0; i < 8; i++) {
      const sender = await prisma.user.create({
        data: { name: `Sender ${i}`, email: `specialization-sender-${i}-${runId}@test.local`, passwordHash },
      });
      await withOrgContext(owner.id, org.id, (tx) =>
        tx.membership.create({ data: { userId: sender.id, organizationId: org.id, role: "EDITOR" } })
      );
      senders.push(sender);
    }

    const cw = await prisma.assistantProfile.findUniqueOrThrow({ where: { slug: copywriter.slug } });
    const gd = await prisma.assistantProfile.findUniqueOrThrow({ where: { slug: growthDirector.slug } });
    copywriterId = cw.id;
    growthDirectorId = gd.id;

    // Aprobar un cerebro mínimo + cargar una fuente para que haya "suficiente
    // contexto" y el mensaje no se corte en el aviso de información insuficiente.
    await withOrgContext(owner.id, org.id, async (tx) => {
      await getOrCreateDraftVersion(tx, { projectId: project.id, organizationId: org.id, actorId: owner.id });
      await updateDraftSection(tx, {
        projectId: project.id,
        organizationId: org.id,
        actorId: owner.id,
        section: "company",
        sectionData: { ...EMPTY_BRAIN_CONTENT.company, name: "Merkatics" },
      });
      await submitForReview(tx, { projectId: project.id, organizationId: org.id, actorId: owner.id });
      await approveVersion(tx, { projectId: project.id, organizationId: org.id, actorId: owner.id });
      await createManualSource(tx, { projectId: project.id, organizationId: org.id, actorId: owner.id, title: "Fuente compartida", text: SHARED_TEXT });
    });
  });

  afterAll(async () => {
    await adminCleanupClient.connect();
    const orgIds = [org.id];
    await adminCleanupClient.query(`DELETE FROM messages WHERE organization_id = ANY($1)`, [orgIds]);
    await adminCleanupClient.query(`DELETE FROM conversations WHERE organization_id = ANY($1)`, [orgIds]);
    await adminCleanupClient.query(`DELETE FROM brain_source_chunks WHERE organization_id = ANY($1)`, [orgIds]);
    await adminCleanupClient.query(`DELETE FROM brain_sources WHERE organization_id = ANY($1)`, [orgIds]);
    await adminCleanupClient.query(`UPDATE project_brains SET draft_version_id = NULL, approved_version_id = NULL WHERE organization_id = ANY($1)`, [orgIds]);
    await adminCleanupClient.query(`DELETE FROM brain_versions WHERE organization_id = ANY($1)`, [orgIds]);
    await adminCleanupClient.query(`DELETE FROM project_brains WHERE organization_id = ANY($1)`, [orgIds]);
    await adminCleanupClient.query(`DELETE FROM assistant_profiles WHERE organization_id = ANY($1)`, [orgIds]);
    await adminCleanupClient.query(`DELETE FROM memberships WHERE organization_id = ANY($1)`, [orgIds]);
    await adminCleanupClient.query(`DELETE FROM audit_logs WHERE organization_id = ANY($1)`, [orgIds]);
    await adminCleanupClient.query(`DELETE FROM projects WHERE organization_id = ANY($1)`, [orgIds]);
    await adminCleanupClient.query(`DELETE FROM organizations WHERE id = ANY($1)`, [orgIds]);
    await adminCleanupClient.query(`DELETE FROM users WHERE id = ANY($1)`, [[owner.id, ...senders.map((s) => s.id)]]);
    await adminCleanupClient.end();
    await prisma.$disconnect();
  });

  it("resolveModelLevel: una tarea declarada como económica en el catálogo resuelve a económico", () => {
    const headline = copywriter.taskTypes.find((t) => t.name === "Headline o CTA")!;
    const decision = resolveModelLevel({
      assistantDefaultLevel: copywriter.recommendedModel,
      assistantTaskTypes: copywriter.taskTypes,
      taskTypeName: headline.name,
      overrideAuthorized: false,
    });
    expect(decision.level).toBe("economy");
  });

  it("resolveModelLevel: una tarea declarada como principal en el catálogo resuelve a principal", () => {
    const landing = copywriter.taskTypes.find((t) => t.name === "Landing page o guion largo")!;
    const decision = resolveModelLevel({
      assistantDefaultLevel: copywriter.recommendedModel,
      assistantTaskTypes: copywriter.taskTypes,
      taskTypeName: landing.name,
      overrideAuthorized: false,
    });
    expect(decision.level).toBe("primary");
  });

  it("resolveModelLevel: una sobrescritura sin autorización lanza un error explícito", () => {
    expect(() =>
      resolveModelLevel({
        assistantDefaultLevel: "economy",
        assistantTaskTypes: [] as TaskTypeDefinition[],
        overrideLevel: "primary",
        overrideAuthorized: false,
      })
    ).toThrow(ModelLevelOverrideNotAuthorizedError);
  });

  it("un mensaje end-to-end con un tipo de tarea económico usa el nivel económico, y queda registrado en contextMeta", async () => {
    const sender = nextSender();
    const conversation = await withOrgContext(sender, org.id, (tx) =>
      createConversation(tx, { projectId: project.id, organizationId: org.id, actorId: sender, assistantId: copywriterId, title: "Headline" })
    );

    const { assistantMessage } = await sendMessageFull({
      projectId: project.id,
      organizationId: org.id,
      actorId: sender,
      conversationId: conversation.id,
      content: SHARED_TEXT,
      taskTypeName: "Headline o CTA",
    });

    expect(assistantMessage.model).toBe("simulated-economy");
    const meta = assistantMessage.contextMeta as { modelLevel: string; taskTypeName: string; outputFormat: string };
    expect(meta.modelLevel).toBe("economy");
    expect(meta.taskTypeName).toBe("Headline o CTA");
  });

  it("el mismo asistente con un tipo de tarea principal usa el nivel principal", async () => {
    const sender = nextSender();
    const conversation = await withOrgContext(sender, org.id, (tx) =>
      createConversation(tx, { projectId: project.id, organizationId: org.id, actorId: sender, assistantId: copywriterId, title: "Landing" })
    );

    const { assistantMessage } = await sendMessageFull({
      projectId: project.id,
      organizationId: org.id,
      actorId: sender,
      conversationId: conversation.id,
      content: SHARED_TEXT,
      taskTypeName: "Landing page o guion largo",
    });

    expect(assistantMessage.model).toBe("simulated-primary");
  });

  it("dos asistentes distintos en el mismo proyecto resuelven su propio nivel por defecto de forma independiente", async () => {
    // Director de Crecimiento es "primary" por defecto; sin tipo de tarea
    // explícito, debe usar principal aunque el copywriter (mixed) no lo haría.
    const sender = nextSender();
    const conversation = await withOrgContext(sender, org.id, (tx) =>
      createConversation(tx, { projectId: project.id, organizationId: org.id, actorId: sender, assistantId: growthDirectorId, title: "Diagnóstico" })
    );

    const { assistantMessage } = await sendMessageFull({
      projectId: project.id,
      organizationId: org.id,
      actorId: sender,
      conversationId: conversation.id,
      content: SHARED_TEXT,
    });

    expect(assistantMessage.model).toBe("simulated-primary");
  });

  it("el formato de salida solicitado queda registrado en contextMeta", async () => {
    const sender = nextSender();
    const conversation = await withOrgContext(sender, org.id, (tx) =>
      createConversation(tx, { projectId: project.id, organizationId: org.id, actorId: sender, assistantId: copywriterId, title: "Formato" })
    );

    const { assistantMessage } = await sendMessageFull({
      projectId: project.id,
      organizationId: org.id,
      actorId: sender,
      conversationId: conversation.id,
      content: SHARED_TEXT,
      outputFormat: "message_sequence",
    });

    const meta = assistantMessage.contextMeta as { outputFormat: string };
    expect(meta.outputFormat).toBe("message_sequence");
  });

  it("una sobrescritura de nivel de modelo sin autorización es rechazada end-to-end", async () => {
    const sender = nextSender();
    const conversation = await withOrgContext(sender, org.id, (tx) =>
      createConversation(tx, { projectId: project.id, organizationId: org.id, actorId: sender, assistantId: copywriterId, title: "Override no autorizado" })
    );

    await expect(
      sendMessageFull({
        projectId: project.id,
        organizationId: org.id,
        actorId: sender,
        conversationId: conversation.id,
        content: SHARED_TEXT,
        modelLevelOverride: "primary",
        overrideAuthorized: false,
      })
    ).rejects.toThrow(ModelLevelOverrideNotAuthorizedError);
  });

  it("una sobrescritura de nivel de modelo autorizada se respeta end-to-end, incluso contra el tipo de tarea", async () => {
    const sender = nextSender();
    const conversation = await withOrgContext(sender, org.id, (tx) =>
      createConversation(tx, { projectId: project.id, organizationId: org.id, actorId: sender, assistantId: copywriterId, title: "Override autorizado" })
    );

    const { assistantMessage } = await sendMessageFull({
      projectId: project.id,
      organizationId: org.id,
      actorId: sender,
      conversationId: conversation.id,
      content: SHARED_TEXT,
      taskTypeName: "Headline o CTA", // económico por catálogo
      modelLevelOverride: "primary", // pero se fuerza a principal
      overrideAuthorized: true,
    });

    expect(assistantMessage.model).toBe("simulated-primary");
  });

  it("las citas de un mensaje incluyen el tipo de fuente y solo referencian fuentes del proyecto activo", async () => {
    const sender = nextSender();
    const conversation = await withOrgContext(sender, org.id, (tx) =>
      createConversation(tx, { projectId: project.id, organizationId: org.id, actorId: sender, assistantId: copywriterId, title: "Citas" })
    );

    const { assistantMessage } = await sendMessageFull({
      projectId: project.id,
      organizationId: org.id,
      actorId: sender,
      conversationId: conversation.id,
      content: SHARED_TEXT,
    });

    const citations = assistantMessage.citations as Array<{ sourceTitle: string; sourceType: string }>;
    expect(citations.length).toBeGreaterThan(0);
    expect(citations.every((c) => c.sourceType === "MANUAL" || c.sourceType === "FILE")).toBe(true);
    expect(citations.some((c) => c.sourceTitle === "Fuente compartida")).toBe(true);
  });

  it("un asistente personalizado de proyecto usa valores por defecto seguros para los campos de especialización", async () => {
    const sender = nextSender();
    const custom = await withOrgContext(owner.id, org.id, (tx) =>
      createCustomAssistant(tx, {
        projectId: project.id,
        organizationId: org.id,
        actorId: owner.id,
        data: {
          name: "Asistente personalizado de prueba",
          description: "Solo para esta prueba",
          specialty: "Prueba",
          objective: "Probar valores por defecto",
          baseInstructions: "Responde brevemente.",
          capabilities: [],
          restrictions: [],
          icon: "🧪",
        },
      })
    );

    expect(custom.taskTypes).toEqual([]);
    expect(custom.outputFormats).toEqual([]);
    expect(custom.recommendedModel).toBe("economy");

    const conversation = await withOrgContext(sender, org.id, (tx) =>
      createConversation(tx, { projectId: project.id, organizationId: org.id, actorId: sender, assistantId: custom.id, title: "Personalizado" })
    );

    // No debe fallar aunque el asistente no declare taskTypes/outputFormats.
    const { assistantMessage } = await sendMessageFull({
      projectId: project.id,
      organizationId: org.id,
      actorId: sender,
      conversationId: conversation.id,
      content: SHARED_TEXT,
    });
    expect(assistantMessage.model).toBe("simulated-economy");
    const meta = assistantMessage.contextMeta as { outputFormat: string };
    expect(meta.outputFormat).toBe("free_text");
  });
});
