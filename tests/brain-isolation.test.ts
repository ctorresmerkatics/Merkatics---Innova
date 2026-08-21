import { describe, it, expect, beforeAll, afterAll } from "vitest";
import bcrypt from "bcryptjs";
import pg from "pg";
import { prisma } from "../src/lib/db/prisma";
import { withOrgContext } from "../src/lib/db/tenant-context";
import { createOrganizationWithOwner } from "../src/lib/org/create";
import { assertRole, ForbiddenError } from "../src/lib/auth/permissions";
import {
  getBrainSummary,
  updateDraftSection,
  submitForReview,
  approveVersion,
  restoreVersion,
  listVersions,
  listSources,
  createManualSource,
  createFileSource,
  BrainActionError,
} from "../src/lib/brain/queries";

// Igual que tests/tenant-isolation.test.ts: se ejercitan las políticas RLS
// reales contra Postgres (APP_DATABASE_URL), no mocks. La limpieza usa el
// rol de administración (DATABASE_URL) porque RLS bloquearía silenciosamente
// los deletes sin contexto de tenant — ver el comentario allá para el detalle.
const adminCleanupClient = new pg.Client(process.env.DATABASE_URL);

describe("aislamiento y gobierno del cerebro de proyecto", () => {
  const runId = Date.now();
  let userA: { id: string };
  let userEditorA: { id: string };
  let userB: { id: string };
  let orgA: { id: string; slug: string };
  let orgB: { id: string; slug: string };
  let projectA1: { id: string };
  let projectA2: { id: string };
  let projectB1: { id: string };

  beforeAll(async () => {
    const passwordHash = await bcrypt.hash("Password123!", 4);

    userA = await prisma.user.create({
      data: { name: "Owner A", email: `brain-owner-a-${runId}@test.local`, passwordHash },
    });
    userEditorA = await prisma.user.create({
      data: { name: "Editor A", email: `brain-editor-a-${runId}@test.local`, passwordHash },
    });
    userB = await prisma.user.create({
      data: { name: "Owner B", email: `brain-owner-b-${runId}@test.local`, passwordHash },
    });

    ({ organization: orgA } = await createOrganizationWithOwner({
      ownerId: userA.id,
      name: "Brain Org A",
      slug: `brain-org-a-${runId}`,
    }));
    ({ organization: orgB } = await createOrganizationWithOwner({
      ownerId: userB.id,
      name: "Brain Org B",
      slug: `brain-org-b-${runId}`,
    }));

    await withOrgContext(userA.id, orgA.id, (tx) =>
      tx.membership.create({ data: { userId: userEditorA.id, organizationId: orgA.id, role: "EDITOR" } })
    );

    projectA1 = await withOrgContext(userA.id, orgA.id, (tx) =>
      tx.project.create({ data: { organizationId: orgA.id, name: "Proyecto A1", createdById: userA.id } })
    );
    projectA2 = await withOrgContext(userA.id, orgA.id, (tx) =>
      tx.project.create({ data: { organizationId: orgA.id, name: "Proyecto A2", createdById: userA.id } })
    );
    projectB1 = await withOrgContext(userB.id, orgB.id, (tx) =>
      tx.project.create({ data: { organizationId: orgB.id, name: "Proyecto B1", createdById: userB.id } })
    );
  });

  afterAll(async () => {
    await adminCleanupClient.connect();
    const orgIds = [orgA.id, orgB.id];
    const userIds = [userA.id, userEditorA.id, userB.id];
    await adminCleanupClient.query(
      `DELETE FROM brain_source_chunks WHERE organization_id = ANY($1)`,
      [orgIds]
    );
    await adminCleanupClient.query(`DELETE FROM brain_sources WHERE organization_id = ANY($1)`, [orgIds]);
    await adminCleanupClient.query(
      `UPDATE project_brains SET draft_version_id = NULL, approved_version_id = NULL WHERE organization_id = ANY($1)`,
      [orgIds]
    );
    await adminCleanupClient.query(`DELETE FROM brain_versions WHERE organization_id = ANY($1)`, [orgIds]);
    await adminCleanupClient.query(`DELETE FROM project_brains WHERE organization_id = ANY($1)`, [orgIds]);
    await adminCleanupClient.query(`DELETE FROM memberships WHERE organization_id = ANY($1)`, [orgIds]);
    await adminCleanupClient.query(`DELETE FROM audit_logs WHERE organization_id = ANY($1)`, [orgIds]);
    await adminCleanupClient.query(`DELETE FROM projects WHERE organization_id = ANY($1)`, [orgIds]);
    await adminCleanupClient.query(`DELETE FROM organizations WHERE id = ANY($1)`, [orgIds]);
    await adminCleanupClient.query(`DELETE FROM users WHERE id = ANY($1)`, [userIds]);
    await adminCleanupClient.end();
    await prisma.$disconnect();
  });

  it("un EDITOR puede editar el borrador del cerebro", async () => {
    const updated = await withOrgContext(userEditorA.id, orgA.id, (tx) =>
      updateDraftSection(tx, {
        projectId: projectA1.id,
        organizationId: orgA.id,
        actorId: userEditorA.id,
        section: "company",
        sectionData: { name: "Acme", description: "", industry: "", website: "", location: "", businessModel: "", productsServices: "" },
      })
    );
    expect(updated.status).toBe("DRAFT");

    const summary = await withOrgContext(userA.id, orgA.id, (tx) => getBrainSummary(tx, projectA1.id));
    expect(summary.draft?.content.company.name).toBe("Acme");
  });

  it("un proyecto no puede consultar el cerebro de otro (misma organización)", async () => {
    // projectA1 ya tiene contenido (test anterior); projectA2 es un proyecto
    // distinto en la MISMA organización y no debe ver nada de projectA1.
    const summaryA2 = await withOrgContext(userA.id, orgA.id, (tx) => getBrainSummary(tx, projectA2.id));
    expect(summaryA2.brain).toBeNull();
    expect(summaryA2.draft).toBeNull();

    const summaryA1 = await withOrgContext(userA.id, orgA.id, (tx) => getBrainSummary(tx, projectA1.id));
    expect(summaryA1.draft?.content.company.name).toBe("Acme");
  });

  it("una organización no puede consultar fuentes de otra", async () => {
    await withOrgContext(userA.id, orgA.id, (tx) =>
      createManualSource(tx, {
        projectId: projectA1.id,
        organizationId: orgA.id,
        actorId: userA.id,
        title: "Brief de marca",
        text: "Merkatics ayuda a equipos de marketing a centralizar su conocimiento.",
      })
    );

    // userB (org B) intenta leer las fuentes de projectA1 fijando su propio
    // contexto de organización (orgB). RLS filtra por organization_id, así
    // que aunque el projectId sea válido, no debe devolver nada.
    const sourcesForB = await withOrgContext(userB.id, orgB.id, (tx) => listSources(tx, projectA1.id));
    expect(sourcesForB).toHaveLength(0);

    const sourcesForA = await withOrgContext(userA.id, orgA.id, (tx) => listSources(tx, projectA1.id));
    expect(sourcesForA.length).toBeGreaterThan(0);
    expect(sourcesForA[0]?.status).toBe("READY");
  });

  it("solamente roles ADMIN u OWNER pueden aprobar conocimiento (assertRole)", () => {
    expect(() => assertRole("VIEWER", "ADMIN", "aprobar el cerebro del proyecto")).toThrow(ForbiddenError);
    expect(() => assertRole("EDITOR", "ADMIN", "aprobar el cerebro del proyecto")).toThrow(ForbiddenError);
    expect(() => assertRole("ADMIN", "ADMIN", "aprobar el cerebro del proyecto")).not.toThrow();
    expect(() => assertRole("OWNER", "ADMIN", "aprobar el cerebro del proyecto")).not.toThrow();
  });

  it("no se puede editar una versión que está en revisión", async () => {
    await withOrgContext(userA.id, orgA.id, (tx) =>
      submitForReview(tx, { projectId: projectA1.id, organizationId: orgA.id, actorId: userA.id })
    );

    await expect(
      withOrgContext(userEditorA.id, orgA.id, (tx) =>
        updateDraftSection(tx, {
          projectId: projectA1.id,
          organizationId: orgA.id,
          actorId: userEditorA.id,
          section: "company",
          sectionData: { name: "Cambio no autorizado", description: "", industry: "", website: "", location: "", businessModel: "", productsServices: "" },
        })
      )
    ).rejects.toThrow(BrainActionError);
  });

  it("el historial conserva versiones y la restauración funciona", async () => {
    // v1: aprobar la versión enviada a revisión en el test anterior.
    const approvedV1 = await withOrgContext(userA.id, orgA.id, (tx) =>
      approveVersion(tx, { projectId: projectA1.id, organizationId: orgA.id, actorId: userA.id })
    );
    expect(approvedV1.status).toBe("APPROVED");

    // v2: nueva edición sobre un borrador nuevo (la v1 aprobada no se toca).
    await withOrgContext(userEditorA.id, orgA.id, (tx) =>
      updateDraftSection(tx, {
        projectId: projectA1.id,
        organizationId: orgA.id,
        actorId: userEditorA.id,
        section: "company",
        sectionData: { name: "Acme v2", description: "", industry: "", website: "", location: "", businessModel: "", productsServices: "" },
      })
    );

    const versionsAfterEdit = await withOrgContext(userA.id, orgA.id, (tx) => listVersions(tx, projectA1.id));
    expect(versionsAfterEdit.length).toBeGreaterThanOrEqual(2);
    const v1 = versionsAfterEdit.find((v) => v.id === approvedV1.id);
    expect(v1?.status).toBe("APPROVED");
    expect(v1?.content.company.name).toBe("Acme"); // la v1 aprobada nunca se sobrescribió

    const v2 = versionsAfterEdit.find((v) => v.content.company.name === "Acme v2");
    expect(v2).toBeTruthy();
    expect(v2?.status).toBe("DRAFT");

    // Restaurar v1 sobre el borrador actual: el contenido vuelve a "Acme".
    await withOrgContext(userEditorA.id, orgA.id, (tx) =>
      restoreVersion(tx, {
        projectId: projectA1.id,
        organizationId: orgA.id,
        actorId: userEditorA.id,
        versionId: approvedV1.id,
      })
    );

    const summaryAfterRestore = await withOrgContext(userA.id, orgA.id, (tx) => getBrainSummary(tx, projectA1.id));
    expect(summaryAfterRestore.draft?.content.company.name).toBe("Acme");
    expect(summaryAfterRestore.draft?.status).toBe("DRAFT");

    // La v1 aprobada sigue intacta en el historial pase lo que pase con el borrador.
    expect(summaryAfterRestore.approved?.content.company.name).toBe("Acme");
  });

  it("restaurar una versión de otro proyecto no es posible (filtro explícito por brainId)", async () => {
    // projectB1 no tiene cerebro todavía; intentar restaurar el id de una
    // versión real de projectA1 en el contexto de projectB1 debe fallar.
    const versionsA1 = await withOrgContext(userA.id, orgA.id, (tx) => listVersions(tx, projectA1.id));
    const someVersionId = versionsA1[0]!.id;

    await expect(
      withOrgContext(userB.id, orgB.id, (tx) =>
        restoreVersion(tx, {
          projectId: projectB1.id,
          organizationId: orgB.id,
          actorId: userB.id,
          versionId: someVersionId,
        })
      )
    ).rejects.toThrow(BrainActionError);
  });

  it("los archivos no autorizados (extracción fallida) quedan en estado ERROR, no se aprueban silenciosamente", async () => {
    const source = await withOrgContext(userA.id, orgA.id, (tx) =>
      createFileSource(tx, {
        id: "test-rejected-file-" + runId,
        projectId: projectA1.id,
        organizationId: orgA.id,
        actorId: userA.id,
        title: "archivo.exe",
        fileName: "archivo.exe",
        mimeType: "application/octet-stream",
        fileSizeBytes: 100,
        storagePath: "n/a",
        extractedText: null,
        extractionError: 'Tipo de archivo no permitido (".exe").',
      })
    );
    expect(source.status).toBe("ERROR");
    expect(source.errorMessage).toContain("no permitido");

    const chunks = await withOrgContext(userA.id, orgA.id, (tx) =>
      tx.brainSourceChunk.findMany({ where: { sourceId: source.id } })
    );
    expect(chunks).toHaveLength(0);
  });
});
