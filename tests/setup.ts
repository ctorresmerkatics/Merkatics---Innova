import "dotenv/config";

// Garantía de seguridad: las pruebas automatizadas NUNCA deben llamar a un
// proveedor de IA real, sin importar lo que tenga configurado el .env local
// del desarrollador (aunque tenga credenciales reales cargadas para probar
// manualmente). Se fuerza aquí, antes de que cualquier módulo de src/lib/ai
// se importe.
process.env.AI_PROVIDER = "simulated";
process.env.EMBEDDING_PROVIDER = "simulated";

if (!process.env.DATABASE_URL || !process.env.APP_DATABASE_URL) {
  throw new Error(
    "DATABASE_URL y APP_DATABASE_URL deben estar definidos para correr las pruebas de integración " +
      "(copia .env.example a .env y ejecuta `npm run db:setup-roles` primero)."
  );
}
