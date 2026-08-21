# Plan de Implementación — Merkatics

Este documento vive junto al código y se actualiza al cerrar cada fase. Ver `docs/ARCHITECTURE.md` para el detalle de arquitectura.

## Estado general

| Fase | Nombre | Estado |
|---|---|---|
| 0 | Fundaciones multi-tenant | 🟢 Completa y aprobada |
| 1 | Cerebro personalizado por proyecto | 🟡 En curso (rama `feature/project-brain`) |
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
6. **INSERT de organización sin `RETURNING` en el bootstrap.** Postgres exige que una fila insertada satisfaga también una política de SELECT cuando el `INSERT` usa `RETURNING` (lo que Prisma's `.create()` hace siempre); en el instante de crear una organización todavía no existe su primera membresía, así que la fila no es visible bajo su propia política de SELECT. Se resolvió generando el id en la aplicación e insertando con SQL crudo sin `RETURNING` (`src/lib/org/create.ts`).
7. **Función `SECURITY DEFINER` para romper recursión de RLS.** Una política sobre `memberships` que se refiere a `memberships` en su propia condición (incluso con otro alias) provoca "infinite recursion detected in policy" en Postgres. Se resolvió con `app_is_org_member(...)`, una función `SECURITY DEFINER` que consulta la tabla sin volver a aplicar RLS (ver `scripts/setup-db-roles.mjs`).
8. **`memberships_select_own_rows` deja ver la propia fila sin importar el contexto de organización activo (a propósito).** Es necesaria para que `resolveMembership` pueda verificar "¿soy miembro de esta organización?" antes de fijar el contexto de tenant. Por eso toda consulta a `memberships` que deba quedar estrictamente acotada a una organización (como el listado de miembros) debe filtrar explícitamente por `organizationId` en el código, no confiar solo en RLS — así quedó implementado en `members/page.tsx`, con la razón documentada en el propio archivo.

### Criterios de aceptación

| # | Criterio | Estado | Evidencia |
|---|---|---|---|
| 1 | Un usuario puede registrarse e iniciar sesión | ✅ | Probado end-to-end contra el servidor real (`npm run dev`): registro vía `/register` crea el usuario en `users` y arranca sesión (Auth.js credentials + bcrypt). |
| 2 | Un usuario puede crear una organización | ✅ | Probado end-to-end: `POST /organizations` crea la organización y redirige a `/o/<slug>/projects`. |
| 3 | Un propietario puede invitar o agregar miembros | ✅ | Probado end-to-end: el OWNER agrega a otro usuario por email con rol EDITOR; ese usuario pasa de ver 404 en `/o/<slug>/projects` a verlo con 200. |
| 4 | Los permisos se validan en backend | ✅ | `assertRole()` se invoca en todas las server actions de mutación (`src/lib/auth/permissions.ts`); cubierto además por `tests/permissions.test.ts` (3 tests). |
| 5 | Una organización puede crear proyectos | ✅ | Probado end-to-end: `POST /o/<slug>/projects` crea el proyecto y aparece en el listado. |
| 6 | Un usuario solo puede consultar organizaciones y proyectos autorizados | ✅ | Probado end-to-end: un usuario sin membresía en la organización recibe 404 al acceder a `/o/<slug>/projects` y `/o/<slug>/members`. |
| 7 | Las políticas RLS impiden consultar datos de otra organización | ✅ | `tests/tenant-isolation.test.ts`: lectura/inserción cruzada de `projects` y `audit_logs` bloqueada aunque se fuerce el `organization_id` equivocado a nivel de aplicación (simulando un bug), verificado contra Postgres real, no mocks. |
| 8 | Existen pruebas automatizadas de aislamiento multi-tenant | ✅ | `tests/tenant-isolation.test.ts` (7 tests) + `tests/permissions.test.ts` (3 tests) = 10/10 pasando (`npm run test`). |
| 9 | El proyecto compila y se ejecuta sin errores | ✅ | `npm run typecheck`, `npm run build` y `npm run dev` verificados sin errores; sin excepciones no capturadas en los logs del servidor durante la prueba end-to-end. |
| 10 | La instalación queda documentada | ✅ | `README.md` con pasos completos (incluye la creación del rol `app_user` y la nota sobre PostgreSQL nativo en vez de Docker). |

### Riesgos/pendientes abiertos de esta fase

- El flujo de invitación por email queda simplificado (ver decisión #5); no bloquea los criterios de aceptación pero es una limitación conocida.
- No hay CI configurado todavía porque el repo no tiene remoto; se recomienda configurarlo al conectar GitHub.
- `npm audit` reporta 7 vulnerabilidades restantes (moderadas/altas) en `esbuild`/`vite`/`vitest` (solo devDependency, no se envía a producción) y en `next`/`postcss`, cuyo fix requiere subir Next.js de la v14 a la v16 — un cambio de arquitectura que no se hizo unilateralmente; ver el resumen de esta sesión para la recomendación.
- El rol de base de datos usado por `DATABASE_URL` en desarrollo es el superusuario `postgres` (creado por el instalador). Para un entorno compartido/producción, ese rol de migraciones debería ser un rol con privilegios de owner sobre el esquema pero sin ser superusuario, para que `FORCE ROW LEVEL SECURITY` también lo alcance si algún día se le diera acceso de runtime por error.

---

## Fase 1 — Cerebro personalizado por proyecto (en curso)

**Aprobada el 2026-08-20.** Rama de trabajo: `feature/project-brain` (no se hace merge a `master` sin aprobación).

**Alcance aprobado:** fuente central, estructurada, versionada y aislada de conocimiento por proyecto — perfil de empresa/marca, estrategia, cliente ideal, comunicación y mercado; fuentes de conocimiento (registro manual + carga de archivos, extracción de texto, fragmentación/chunking preparada para embeddings); gobierno del conocimiento (borrador/revisión/aprobado, historial de versiones, restauración, sin sobrescritura silenciosa de lo aprobado); wizard de configuración con indicador de avance; aislamiento por organización y proyecto con RLS; auditoría de cambios.

**Explícitamente fuera de esta fase:** asistentes de IA, CRM, workflows, landing pages, pagos, llamadas reales a proveedores de embeddings (solo se define la interfaz desacoplada), actualización de Next.js a v16, despliegue.

**Dependencias de Fase 0:** modelo de organizaciones/proyectos y RLS deben estar estables (confirmado, Fase 0 aprobada funcionalmente el 2026-08-20).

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
