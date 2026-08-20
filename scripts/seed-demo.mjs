// Crea datos de demostración/validación LOCAL: 2 usuarios, 2 organizaciones
// (cada usuario dueño de la suya) y 1 proyecto por organización. Pensado
// para validar manualmente Fase 0 en el navegador. Idempotente: si ya
// existen, los reutiliza en vez de duplicar.
//
// Credenciales exclusivamente locales, sin ningún valor real ni compartido.

import "dotenv/config";
import bcrypt from "bcryptjs";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient({ datasources: { db: { url: process.env.APP_DATABASE_URL } } });

const DEMO_PASSWORD = "Demo1234!";

async function ensureUser({ name, email }) {
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) return existing;
  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 12);
  return prisma.user.create({ data: { name, email, passwordHash } });
}

async function ensureOrgWithOwner({ ownerId, name, slug }) {
  const existing = await prisma.organization.findUnique({ where: { slug } });
  if (existing) return existing;

  const organizationId = randomUUID();
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.current_user_id', ${ownerId}, true)`;
    // Ver src/lib/org/create.ts para el porqué del INSERT sin RETURNING.
    await tx.$executeRaw`
      INSERT INTO organizations (id, name, slug, created_at)
      VALUES (${organizationId}, ${name}, ${slug}, now())
    `;
    await tx.$executeRaw`SELECT set_config('app.current_org_id', ${organizationId}, true)`;
    await tx.membership.create({ data: { userId: ownerId, organizationId, role: "OWNER" } });
    await tx.auditLog.create({
      data: {
        organizationId,
        actorUserId: ownerId,
        action: "organization.created",
        targetType: "organization",
        targetId: organizationId,
      },
    });
  });
  return { id: organizationId, name, slug };
}

async function ensureProject({ organizationId, ownerId, name, description }) {
  const existing = await prisma.project.findFirst({ where: { organizationId, name } });
  if (existing) return existing;

  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.current_user_id', ${ownerId}, true)`;
    await tx.$executeRaw`SELECT set_config('app.current_org_id', ${organizationId}, true)`;
    const project = await tx.project.create({
      data: { organizationId, name, description, createdById: ownerId },
    });
    await tx.auditLog.create({
      data: {
        organizationId,
        actorUserId: ownerId,
        action: "project.created",
        targetType: "project",
        targetId: project.id,
      },
    });
    return project;
  });
}

const userA = await ensureUser({ name: "Ana Owner", email: "ana@merkatics.local" });
const userB = await ensureUser({ name: "Bruno Miembro", email: "bruno@merkatics.local" });

const orgA = await ensureOrgWithOwner({ ownerId: userA.id, name: "Acme Marketing", slug: "acme-marketing" });
const orgB = await ensureOrgWithOwner({ ownerId: userB.id, name: "Beta Studio", slug: "beta-studio" });

const projectA = await ensureProject({
  organizationId: orgA.id,
  ownerId: userA.id,
  name: "Campaña Q1",
  description: "Proyecto de validación en la organización A.",
});
const projectB = await ensureProject({
  organizationId: orgB.id,
  ownerId: userB.id,
  name: "Lanzamiento Beta",
  description: "Proyecto de validación en la organización B.",
});

console.log("Datos de demostración listos:\n");
console.log(`Usuario A: ${userA.email} / contraseña: ${DEMO_PASSWORD}`);
console.log(`  Organización A: ${orgA.name} (slug: ${orgA.slug})`);
console.log(`  Proyecto A: ${projectA.name}\n`);
console.log(`Usuario B: ${userB.email} / contraseña: ${DEMO_PASSWORD}`);
console.log(`  Organización B: ${orgB.name} (slug: ${orgB.slug})`);
console.log(`  Proyecto B: ${projectB.name}`);

await prisma.$disconnect();
