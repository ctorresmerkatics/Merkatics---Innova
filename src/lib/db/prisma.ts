import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

// La app en runtime siempre se conecta con el rol restringido (app_user),
// nunca con el rol de administración usado por las migraciones (DATABASE_URL).
// Ver scripts/setup-db-roles.mjs y docs/ARCHITECTURE.md (sección 15).
export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    datasources: { db: { url: process.env.APP_DATABASE_URL } },
  });

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}
