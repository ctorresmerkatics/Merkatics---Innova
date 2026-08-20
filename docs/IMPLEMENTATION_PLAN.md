# Plan de Implementación — Merkatics

Este documento vive junto al código y se actualiza al cerrar cada fase. Ver `docs/ARCHITECTURE.md` para el detalle de arquitectura.

## Estado general

| Fase | Nombre | Estado |
|---|---|---|
| 0 | Fundaciones multi-tenant | 🟡 En curso |
| 1 | Proyectos y Cerebro | ⚪ No iniciada (requiere aprobación) |
| 2 | Asistente de IA | ⚪ No iniciada (requiere aprobación) |
| 3 | Control de consumo de IA | ⚪ No iniciada (requiere aprobación) |
| 4 | Suscripciones | ⚪ No iniciada (requiere aprobación) |
| 5 | Pulido y hardening | ⚪ No iniciada (requiere aprobación) |

---

## Fase 0 — Fundaciones multi-tenant

**Alcance aprobado:** estructura base del proyecto, stack configurado, autenticación, organizaciones, membresías, roles y permisos, creación/selección de organización, proyectos básicos, asociación usuario↔organización↔proyecto, aislamiento multi-tenant (RLS + validaciones backend), auditoría básica, UI mínima (registro, acceso, organización, proyectos), pruebas de aislamiento entre organizaciones.

**Explícitamente fuera de esta fase:** cerebro de proyecto, asistentes de IA, CRM, workflows, landing pages, pagos, credenciales reales, despliegue a producción.

### Dependencias

- Node.js LTS, npm
- PostgreSQL local (rol admin para migraciones + rol restringido `app_user` para runtime, RLS forzado)
- Git

### Decisiones técnicas tomadas en esta fase

1. **Auth.js self-hosted en vez de Clerk.** Clerk requiere cuenta externa y claves de API reales incluso en desarrollo, lo cual viola la regla "no usar credenciales reales" de esta fase. Auth.js con `credentials provider` (email + password, hash bcrypt) corre 100% local. Decisión confirmada con el usuario antes de iniciar. Migración a Clerk queda abierta como decisión de negocio futura, no técnica (repetiría el mismo dilema de credenciales).
2. **PostgreSQL nativo en vez de Docker.** El entorno de desarrollo no tenía Docker instalado; instalarlo implica virtualización y reinicio del equipo. Se optó por PostgreSQL instalado nativamente vía winget. No cambia el diseño (RLS funciona igual); solo cambia cómo se levanta la base en desarrollo. Documentado en `README.md`.
3. **Sin monorepo todavía.** La estructura de carpetas objetivo (`apps/`, `packages/`) se pospone a Fase 1, cuando exista el worker de ingestión. Fase 0 es una única app Next.js en la raíz, para no introducir tooling de workspaces sin consumidores reales.
4. **RLS reforzado con rol de base de datos restringido.** Además de las políticas RLS, la app se conecta con un rol Postgres (`app_user`) sin privilegios de owner y con `FORCE ROW LEVEL SECURITY` en las tablas tenant-scoped, para que RLS no pueda ser eludido por error de configuración de Prisma.
5. **"Invitar miembro" simplificado.** Sin integración de email en esta fase (Resend queda para fases posteriores), invitar a un miembro en Fase 0 significa agregarlo por email si ya tiene cuenta registrada; si no existe, se muestra un mensaje pidiendo que se registre primero. El flujo de invitación por correo con token se implementa cuando se apruebe la integración de email.

### Criterios de aceptación

| # | Criterio | Estado | Evidencia |
|---|---|---|---|
| 1 | Un usuario puede registrarse e iniciar sesión | ⬜ | |
| 2 | Un usuario puede crear una organización | ⬜ | |
| 3 | Un propietario puede invitar o agregar miembros | ⬜ | |
| 4 | Los permisos se validan en backend | ⬜ | |
| 5 | Una organización puede crear proyectos | ⬜ | |
| 6 | Un usuario solo puede consultar organizaciones y proyectos autorizados | ⬜ | |
| 7 | Las políticas RLS impiden consultar datos de otra organización | ⬜ | |
| 8 | Existen pruebas automatizadas de aislamiento multi-tenant | ⬜ | |
| 9 | El proyecto compila y se ejecuta sin errores | ⬜ | |
| 10 | La instalación queda documentada | ⬜ | |

*(Esta tabla se actualiza a ✅ con evidencia al cerrar la fase.)*

### Riesgos/pendientes abiertos de esta fase

- El flujo de invitación por email queda simplificado (ver decisión #5); no bloquea los criterios de aceptación pero es una limitación conocida.
- No hay CI configurado todavía porque el repo no tiene remoto; se recomienda configurarlo al conectar GitHub.

---

## Fase 1 — Proyectos y Cerebro (no iniciada)

Requiere aprobación explícita antes de comenzar. Incluye: monorepo real con `apps/worker`, carga de documentos, pipeline de ingestión (extracción → chunking → embeddings), pgvector, UI de administración del cerebro.

**Dependencias de Fase 0:** modelo de organizaciones/proyectos y RLS deben estar estables.

## Fase 2 — Asistente de IA (no iniciada)

Requiere aprobación explícita. Incluye: AI Gateway, integración con Claude API y Voyage AI (requiere credenciales reales de proveedor — se solicitarán al usuario en su momento, nunca se generan ni asumen), RAG chat con streaming y citas.

**Dependencias:** Fase 1 completa (cerebro con embeddings disponibles).

## Fase 3 — Control de consumo de IA (no iniciada)

Requiere aprobación explícita. Incluye: tracking de tokens/costos, dashboards, guardrails de cuota, integración Langfuse.

**Dependencias:** Fase 2 completa (hay llamadas a IA que medir).

## Fase 4 — Suscripciones (no iniciada)

Requiere aprobación explícita. Incluye: integración Stripe (requiere cuenta y claves reales — decisión de costo/proveedor a confirmar con el usuario), planes, enforcement de límites, portal de facturación.

**Dependencias:** Fase 0 completa (organizaciones y roles ya existen).

## Fase 5 — Pulido y hardening (no iniciada)

Requiere aprobación explícita. Incluye: revisión de seguridad, auditoría avanzada, E2E completos, preparación de despliegue (sin desplegar sin autorización explícita).

**Dependencias:** todas las fases anteriores.
