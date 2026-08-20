import { describe, it, expect, beforeAll, afterAll } from "vitest";
import bcrypt from "bcryptjs";
import pg from "pg";
import { prisma } from "../src/lib/db/prisma";
import { withUserContext, withOrgContext } from "../src/lib/db/tenant-context";
import { createOrganizationWithOwner } from "../src/lib/org/create";

// Cliente de limpieza SOLO para esta suite: usa DATABASE_URL (el rol de
// administración de las migraciones, que no está sujeto a RLS), a propósito
// distinto del cliente `prisma` de la app (que usa APP_DATABASE_URL/app_user
// y sí está sujeto a RLS). Si se limpiara con el cliente normal sin fijar
// contexto de tenant, RLS filtraría silenciosamente esos deletes a cero
// filas (no hay política de DELETE para `organizations`, y las demás
// requieren app.current_org_id) dejando datos huérfanos.
const adminCleanupClient = new pg.Client(process.env.DATABASE_URL);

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

    // Bootstrap de organización + membresía OWNER usando el mismo helper que
    // src/app/organizations/actions.ts (ver src/lib/org/create.ts para el
    // porqué del INSERT sin RETURNING).
    ({ organization: orgA } = await createOrganizationWithOwner({
      ownerId: userA.id,
      name: "Org A",
      slug: `org-a-${runId}`,
    }));

    ({ organization: orgB } = await createOrganizationWithOwner({
      ownerId: userB.id,
      name: "Org B",
      slug: `org-b-${runId}`,
    }));

    await withOrgContext(userA.id, orgA.id, (tx) =>
      tx.project.create({
        data: { organizationId: orgA.id, name: "Proyecto secreto de A", createdById: userA.id },
      })
    );
  });

  afterAll(async () => {
    // Limpieza best-effort de los datos creados por esta suite, vía el rol
    // de administración (bypassa RLS a propósito, ver comentario arriba).
    await adminCleanupClient.connect();
    const orgIds = [orgA.id, orgB.id];
    const userIds = [userA.id, userB.id];
    await adminCleanupClient.query('DELETE FROM memberships WHERE organization_id = ANY($1)', [orgIds]);
    await adminCleanupClient.query('DELETE FROM audit_logs WHERE organization_id = ANY($1)', [orgIds]);
    await adminCleanupClient.query('DELETE FROM projects WHERE organization_id = ANY($1)', [orgIds]);
    await adminCleanupClient.query('DELETE FROM organizations WHERE id = ANY($1)', [orgIds]);
    await adminCleanupClient.query('DELETE FROM users WHERE id = ANY($1)', [userIds]);
    await adminCleanupClient.end();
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

  it("RLS nunca expone la membresía de otra persona en una organización ajena", async () => {
    // memberships_select_own_rows permite ver la propia fila de membresía
    // sin importar el contexto de organización activo (necesario para poder
    // resolver "¿soy miembro de este proyecto?" antes de fijar contexto,
    // ver src/lib/org/resolve.ts). Por eso una consulta SIN filtro explícito
    // puede devolver la propia fila de userB (que pertenece a orgB) aunque
    // el contexto esté forzado a orgA — pero NUNCA la fila de otra persona
    // (p. ej. la membresía OWNER de userA en orgA). Ver también el filtro
    // explícito obligatorio en src/app/o/[slug]/members/page.tsx.
    const members = await withOrgContext(userB.id, orgA.id, (tx) => tx.membership.findMany());
    expect(members.every((m) => m.userId === userB.id)).toBe(true);
    expect(members.some((m) => m.userId === userA.id)).toBe(false);
  });

  it("con el filtro explícito por organización (patrón real de members/page.tsx) el aislamiento es total", async () => {
    const members = await withOrgContext(userB.id, orgA.id, (tx) =>
      tx.membership.findMany({ where: { organizationId: orgA.id } })
    );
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
