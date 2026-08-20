import { describe, it, expect, beforeAll, afterAll } from "vitest";
import bcrypt from "bcryptjs";
import { prisma } from "../src/lib/db/prisma";
import { withUserContext, withOrgContext } from "../src/lib/db/tenant-context";

// Estas pruebas ejercitan las políticas RLS reales de Postgres a través de
// los mismos helpers que usa la aplicación (withUserContext/withOrgContext),
// contra la base de datos configurada en APP_DATABASE_URL. No usan mocks:
// si las políticas RLS de scripts/setup-db-roles.mjs no se aplicaron, estas
// pruebas deben fallar.

describe("aislamiento multi-tenant (RLS)", () => {
  const runId = Date.now();
  let userA: { id: string };
  let userB: { id: string };
  let orgA: { id: string; slug: string };
  let orgB: { id: string; slug: string };

  beforeAll(async () => {
    const passwordHash = await bcrypt.hash("Password123!", 4);

    userA = await prisma.user.create({
      data: { name: "User A", email: `user-a-${runId}@test.local`, passwordHash },
    });
    userB = await prisma.user.create({
      data: { name: "User B", email: `user-b-${runId}@test.local`, passwordHash },
    });

    // Bootstrap de organización + membresía OWNER, replicando exactamente
    // el flujo de src/app/organizations/actions.ts.
    orgA = await withUserContext(userA.id, async (tx) => {
      const org = await tx.organization.create({
        data: { name: "Org A", slug: `org-a-${runId}` },
      });
      await tx.$executeRaw`SELECT set_config('app.current_org_id', ${org.id}, true)`;
      await tx.membership.create({ data: { userId: userA.id, organizationId: org.id, role: "OWNER" } });
      return org;
    });

    orgB = await withUserContext(userB.id, async (tx) => {
      const org = await tx.organization.create({
        data: { name: "Org B", slug: `org-b-${runId}` },
      });
      await tx.$executeRaw`SELECT set_config('app.current_org_id', ${org.id}, true)`;
      await tx.membership.create({ data: { userId: userB.id, organizationId: org.id, role: "OWNER" } });
      return org;
    });

    await withOrgContext(userA.id, orgA.id, (tx) =>
      tx.project.create({
        data: { organizationId: orgA.id, name: "Proyecto secreto de A", createdById: userA.id },
      })
    );
  });

  afterAll(async () => {
    // Limpieza best-effort de los datos creados por esta suite.
    await prisma.membership.deleteMany({ where: { organizationId: { in: [orgA.id, orgB.id] } } });
    await prisma.auditLog.deleteMany({ where: { organizationId: { in: [orgA.id, orgB.id] } } });
    await prisma.project.deleteMany({ where: { organizationId: { in: [orgA.id, orgB.id] } } });
    await prisma.organization.deleteMany({ where: { id: { in: [orgA.id, orgB.id] } } });
    await prisma.user.deleteMany({ where: { id: { in: [userA.id, userB.id] } } });
    await prisma.$disconnect();
  });

  it("un usuario solo ve las organizaciones de las que es miembro", async () => {
    const orgsForA = await withUserContext(userA.id, (tx) => tx.organization.findMany());
    const orgsForB = await withUserContext(userB.id, (tx) => tx.organization.findMany());

    expect(orgsForA.some((o) => o.id === orgA.id)).toBe(true);
    expect(orgsForA.some((o) => o.id === orgB.id)).toBe(false);
    expect(orgsForB.some((o) => o.id === orgB.id)).toBe(true);
    expect(orgsForB.some((o) => o.id === orgA.id)).toBe(false);
  });

  it("un miembro legítimo sí puede leer los proyectos de su propia organización", async () => {
    const projects = await withOrgContext(userA.id, orgA.id, (tx) => tx.project.findMany());
    expect(projects.length).toBeGreaterThan(0);
    expect(projects.every((p) => p.organizationId === orgA.id)).toBe(true);
  });

  it("RLS bloquea leer proyectos de otra organización aunque se fuerce el org_id equivocado", async () => {
    // Simula un bug de la capa de aplicación que llamara a withOrgContext con
    // un organizationId al que userB no pertenece, sin pasar primero por
    // resolveMembership. RLS debe devolver cero filas de todas formas.
    const projects = await withOrgContext(userB.id, orgA.id, (tx) => tx.project.findMany());
    expect(projects).toHaveLength(0);
  });

  it("RLS bloquea listar miembros de otra organización", async () => {
    const members = await withOrgContext(userB.id, orgA.id, (tx) => tx.membership.findMany());
    expect(members).toHaveLength(0);
  });

  it("RLS bloquea insertar un proyecto en una organización ajena", async () => {
    await expect(
      withOrgContext(userB.id, orgA.id, (tx) =>
        tx.project.create({
          data: { organizationId: orgA.id, name: "Intento hostil", createdById: userB.id },
        })
      )
    ).rejects.toThrow();

    const projects = await withOrgContext(userA.id, orgA.id, (tx) =>
      tx.project.findMany({ where: { name: "Intento hostil" } })
    );
    expect(projects).toHaveLength(0);
  });

  it("RLS bloquea leer audit_logs de otra organización", async () => {
    const logs = await withOrgContext(userB.id, orgA.id, (tx) => tx.auditLog.findMany());
    expect(logs).toHaveLength(0);
  });
});
