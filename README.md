# Merkatics

Plataforma SaaS multi-tenant de inteligencia de marketing con IA. Este repositorio contiene actualmente la **Fase 0: Fundaciones multi-tenant** (autenticación, organizaciones, membresías, roles, proyectos básicos, aislamiento por RLS). Ver `docs/ARCHITECTURE.md` para la arquitectura completa y `docs/IMPLEMENTATION_PLAN.md` para el estado de cada fase.

## Requisitos

- Node.js 20+ y npm
- PostgreSQL 16 corriendo localmente (no se usa Docker en esta fase; ver nota abajo)
- Git

> **Nota:** el plan de arquitectura original sugería Docker para levantar Postgres. En el entorno donde se implementó Fase 0 no había Docker instalado (requiere virtualización/reinicio), así que se usó una instalación nativa de PostgreSQL. Cualquier Postgres 16 local funciona igual de bien — Docker sigue siendo una alternativa válida si lo prefieres.

## Instalación

1. Clona el repositorio e instala dependencias:

   ```powershell
   npm install
   ```

2. Copia el archivo de variables de entorno y complétalo:

   ```powershell
   Copy-Item .env.example .env
   ```

   - `DATABASE_URL`: conexión de administración (rol con privilegios sobre el esquema, usado solo por Prisma para migraciones). En local puede ser el superusuario `postgres` que crea el instalador.
   - `APP_DATABASE_URL`: conexión que usa la aplicación en runtime, con el rol restringido `app_user` (se crea en el paso 4). **Este es el rol contra el que se prueba el aislamiento RLS.**
   - `AUTH_SECRET`: genera uno local con `npx auth secret` o cualquier cadena aleatoria larga.

3. Crea la base de datos (si no existe):

   ```powershell
   psql -U postgres -c "CREATE DATABASE merkatics;"
   ```

4. Aplica las migraciones de Prisma (crea las tablas con el rol de `DATABASE_URL`):

   ```powershell
   npm run prisma:migrate
   ```

5. Configura el rol restringido `app_user` y las políticas RLS de aislamiento multi-tenant (usa `DATABASE_URL` y `APP_DATABASE_URL` de tu `.env`):

   ```powershell
   npm run db:setup-roles
   ```

   Este paso es idempotente: puedes volver a ejecutarlo si cambias las políticas.

## Ejecución en desarrollo

```powershell
npm run dev
```

La app queda disponible en `http://localhost:3000`. Flujo mínimo: `/register` → crear cuenta → `/organizations` → crear organización → `/o/<slug>/projects` → crear proyecto.

## Pruebas

Las pruebas de aislamiento multi-tenant corren contra una base Postgres real (no hay mocks de RLS). Antes de correrlas, asegúrate de haber completado los pasos 3-5 de instalación contra la base que apunten `DATABASE_URL`/`APP_DATABASE_URL` (se recomienda usar una base separada, p. ej. `merkatics_test`, para no mezclar datos de prueba con datos de desarrollo).

```powershell
npm run test
```

## Scripts disponibles

| Script | Descripción |
|---|---|
| `npm run dev` | Servidor de desarrollo Next.js |
| `npm run build` | Build de producción |
| `npm run start` | Sirve el build de producción |
| `npm run lint` | Lint |
| `npm run typecheck` | Verificación de tipos TypeScript |
| `npm run prisma:migrate` | Crea/aplica migraciones en desarrollo |
| `npm run db:setup-roles` | Crea el rol `app_user` y aplica las políticas RLS |
| `npm run test` | Corre la suite de pruebas (Vitest) |

## Alcance de esta fase

Ver `docs/IMPLEMENTATION_PLAN.md` para el detalle completo, incluidas las decisiones técnicas tomadas y los criterios de aceptación. Resumen: auth con email/password (Auth.js self-hosted, sin proveedores externos), organizaciones, membresías con roles (OWNER/ADMIN/EDITOR/VIEWER), proyectos básicos, auditoría de acciones críticas, y aislamiento multi-tenant reforzado con Row-Level Security en Postgres. **No incluye** cerebro de proyecto, asistentes de IA, pagos, ni integraciones externas — esas llegan en fases posteriores, cada una sujeta a aprobación explícita.
