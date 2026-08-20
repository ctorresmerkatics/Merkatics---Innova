import "dotenv/config";

if (!process.env.DATABASE_URL || !process.env.APP_DATABASE_URL) {
  throw new Error(
    "DATABASE_URL y APP_DATABASE_URL deben estar definidos para correr las pruebas de integración " +
      "(copia .env.example a .env y ejecuta `npm run db:setup-roles` primero)."
  );
}
