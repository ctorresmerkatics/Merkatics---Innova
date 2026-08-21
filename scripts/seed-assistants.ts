// Siembra el catálogo de 15 asistentes predeterminados (is_global=true) a
// partir de la única fuente de verdad: src/lib/assistants/catalog.ts.
// Idempotente (upsert por slug). Se ejecuta con el rol de administración
// (DATABASE_URL) porque assistant_profiles_write_own_org (RLS) impide que
// app_user cree filas con is_global=true — a propósito, ver
// scripts/setup-db-roles.mjs. Correr con: npm run seed:assistants
import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { DEFAULT_ASSISTANT_CATALOG } from "../src/lib/assistants/catalog";

const prisma = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });

async function main() {
  for (const def of DEFAULT_ASSISTANT_CATALOG) {
    await prisma.assistantProfile.upsert({
      where: { slug: def.slug },
      update: {
        name: def.name,
        description: def.description,
        specialty: def.specialty,
        objective: def.objective,
        baseInstructions: def.baseInstructions,
        capabilities: def.capabilities,
        restrictions: def.restrictions,
        icon: def.icon,
        displayOrder: def.displayOrder,
        mission: def.mission,
        professionalProfile: def.professionalProfile,
        objectives: def.objectives,
        responsibilities: def.responsibilities,
        requiredInfo: def.requiredInfo,
        diagnosticQuestions: def.diagnosticQuestions,
        taskTypes: def.taskTypes,
        outputFormats: def.outputFormats,
        qualityCriteria: def.qualityCriteria,
        escalatesTo: def.escalatesTo,
        recommendedModel: def.recommendedModel,
        exampleDeliverables: def.exampleDeliverables,
      },
      create: {
        slug: def.slug,
        name: def.name,
        description: def.description,
        specialty: def.specialty,
        objective: def.objective,
        baseInstructions: def.baseInstructions,
        capabilities: def.capabilities,
        restrictions: def.restrictions,
        icon: def.icon,
        displayOrder: def.displayOrder,
        isGlobal: true,
        organizationId: null,
        projectId: null,
        mission: def.mission,
        professionalProfile: def.professionalProfile,
        objectives: def.objectives,
        responsibilities: def.responsibilities,
        requiredInfo: def.requiredInfo,
        diagnosticQuestions: def.diagnosticQuestions,
        taskTypes: def.taskTypes,
        outputFormats: def.outputFormats,
        qualityCriteria: def.qualityCriteria,
        escalatesTo: def.escalatesTo,
        recommendedModel: def.recommendedModel,
        exampleDeliverables: def.exampleDeliverables,
      },
    });
    console.log(`OK  ${def.name}`);
  }

  console.log(`\n${DEFAULT_ASSISTANT_CATALOG.length} asistentes predeterminados sembrados/actualizados.`);
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (err) => {
    console.error(err);
    await prisma.$disconnect();
    process.exit(1);
  });
