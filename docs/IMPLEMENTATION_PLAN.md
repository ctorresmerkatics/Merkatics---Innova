# Plan de Implementación — Merkatics

Este documento vive junto al código y se actualiza al cerrar cada fase. Ver `docs/ARCHITECTURE.md` para el detalle de arquitectura.

## Estado general

| Fase | Nombre | Estado |
|---|---|---|
| 0 | Fundaciones multi-tenant | 🟢 Completa y aprobada |
| 1 | Cerebro personalizado por proyecto | 🟢 Completa y aprobada (fusionada a `master`, tag `v0.2.0-project-brain`) |
| 2 | Asistentes especializados de IA y chat contextual | ⚪ Propuesta en revisión (sin código todavía) |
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

## Fase 1 — Cerebro personalizado por proyecto (completada y validada)

**Aprobada el 2026-08-20. Validada funcionalmente y cerrada el 2026-08-21.** Desarrollada en `feature/project-brain`, fusionada a `master` con merge normal (historial preservado) y marcada con el tag `v0.2.0-project-brain`.

**Alcance aprobado:** fuente central, estructurada, versionada y aislada de conocimiento por proyecto — perfil de empresa/marca, estrategia, cliente ideal, comunicación y mercado; fuentes de conocimiento (registro manual + carga de archivos, extracción de texto, fragmentación/chunking preparada para embeddings); gobierno del conocimiento (borrador/revisión/aprobado, historial de versiones, restauración, sin sobrescritura silenciosa de lo aprobado); wizard de configuración con indicador de avance; aislamiento por organización y proyecto con RLS; auditoría de cambios.

**Explícitamente fuera de esta fase:** asistentes de IA, CRM, workflows, landing pages, pagos, llamadas reales a proveedores de embeddings (solo se define la interfaz desacoplada), actualización de Next.js a v16, despliegue.

**Dependencias de Fase 0:** modelo de organizaciones/proyectos y RLS deben estar estables (confirmado, Fase 0 aprobada funcionalmente el 2026-08-20).

### Modelo de datos nuevo

`project_brains` (1:1 con `projects`, con punteros `draft_version_id`/`approved_version_id`), `brain_versions` (snapshot completo del contenido en JSON + estado DRAFT/IN_REVIEW/APPROVED + autoría/aprobación + `restored_from_id`), `brain_sources` (registro manual o archivo, con estado PENDING/PROCESSING/READY/ERROR) y `brain_source_chunks` (fragmentos listos para embeddings, sin la columna `embedding` todavía).

### Decisiones técnicas tomadas en esta fase

1. **Contenido versionado como JSON, no como ~30 columnas.** Cada `BrainVersion.content` es un JSON con 5 secciones (empresa, estrategia, cliente ideal, comunicación, mercado). Aprobar nunca muta una versión existente: crea o reutiliza una versión de borrador distinta (`src/lib/brain/queries.ts`), así que una versión `APPROVED` nunca se sobrescribe silenciosamente.
2. **`pgvector` no se instaló todavía.** Esta instalación local de PostgreSQL (winget, sin Stack Builder) no trae la extensión, y no había una forma segura de instalarla sin descargar un binario de terceros sin verificar. Como tampoco se agrega la columna `embedding` (ver decisión 3), no bloquea nada de esta fase — queda como pendiente explícito para cuando se necesite de verdad.
3. **Columna `embedding` deliberadamente no agregada.** Su dimensión depende del proveedor de embeddings, que todavía no está aprobado. Se implementó la interfaz `EmbeddingProvider` (`src/lib/ai/embedding-provider.ts`) con una implementación nula que lanza si se invoca, y ahí se paró — tal como se pidió, sin conectarla a nada ni pedir credenciales.
4. **Solo `.txt` y `.md` para fuentes de archivo.** Son los únicos formatos de los que este proyecto puede extraer texto en esta fase (`src/lib/brain/extract.ts`). Aceptar PDF/DOCX sin poder leer su contenido sería peor que rechazarlos; se agregan cuando se apruebe incorporar sus librerías de parseo.
5. **Archivos en disco local, aislados por organización/proyecto/fuente, fuera de `public/`.** Sin integración de storage externo (S3/R2) todavía — eso es una decisión de proveedor/costo pendiente. Rutas bajo `storage/brain-sources/<orgId>/<projectId>/<sourceId>-archivo`, sin endpoint de descarga (no se sirven por la web).
6. **Procesamiento síncrono, sin cola.** Extracción, fragmentación y guardado de chunks ocurren dentro de la misma server action/transacción. No se introdujo BullMQ/Redis todavía porque no hay carga real que lo justifique — se añade cuando el volumen de archivos lo requiera.
7. **Aislamiento por proyecto es responsabilidad explícita de la aplicación, no de RLS.** Las políticas RLS de las 4 tablas nuevas solo aíslan por `organization_id` (RLS no tiene el concepto de "proyecto"). Por eso `src/lib/brain/queries.ts` siempre resuelve `ProjectBrain` a partir de `projectId` antes de tocar `brain_versions`, y `restoreVersion` filtra explícitamente por `brainId` — el mismo patrón (y la misma lección) que `memberships_select_own_rows` dejó en Fase 0.
8. **Bug real encontrado y corregido: doble uso del mismo esquema Zod.** El primer intento usaba el mismo schema para parsear el FormData del formulario (string → string[] vía transform) y para revalidar el contenido ya guardado (que ya es string[]). Re-parsear un array contra `z.string()` fallaba silenciosamente y `parseBrainContent` caía a contenido vacío, borrando lo guardado. Se separaron en un "form schema" y un "content schema" derivados de una única fuente de verdad (`SECTION_FIELD_TYPES` en `src/lib/brain/schema.ts`). Detectado por las pruebas automatizadas, no en producción.
9. **`INSERT ... RETURNING` no repite el problema de Fase 0.** A diferencia del bootstrap de organización, crear un `ProjectBrain`/`BrainVersion` siempre ocurre con la membresía de organización ya existente, así que no hace falta el workaround de insertar sin `RETURNING`.

### Criterios de aceptación

| # | Criterio | Estado | Evidencia |
|---|---|---|---|
| 1 | Cada proyecto tiene un cerebro independiente | ✅ | `tests/brain-isolation.test.ts`: dos proyectos de la misma organización no comparten cerebro (`getBrainSummary` filtrado por `projectId`); verificado también end-to-end. |
| 2 | El usuario puede completar el cerebro mediante un recorrido guiado | ✅ | Wizard en `/brain/edit/[section]?wizard=1`, 5 pasos secuenciales, probado end-to-end contra el servidor real. |
| 3 | Se muestra el porcentaje de información completada | ✅ | `computeBrainProgress` (`tests/brain-pure.test.ts`), visible en `/brain` como barra + "X% (Y/Z campos)". |
| 4 | El conocimiento puede guardarse como borrador y aprobarse | ✅ | Flujo DRAFT → IN_REVIEW → APPROVED probado end-to-end (envío a revisión + aprobación con rol OWNER). |
| 5 | Existe historial de versiones | ✅ | `/brain/history`; `tests/brain-isolation.test.ts` confirma que una versión `APPROVED` nunca se sobrescribe al crear una nueva. |
| 6 | Se puede restaurar una versión | ✅ | `restoreVersion` probado en `tests/brain-isolation.test.ts` (contenido restaurado correctamente) y con botón "Restaurar esta versión" en la UI. |
| 7 | Se pueden cargar fuentes y consultar su estado | ✅ | Registro manual y carga de archivo `.txt` probados end-to-end (estado "Listo"); `.exe` rechazado con error claro. |
| 8 | El aislamiento multi-tenant está probado | ✅ | `tests/brain-isolation.test.ts` (8 tests): aislamiento entre proyectos de la misma organización y entre organizaciones, contra Postgres real con RLS. |
| 9 | La aplicación compila correctamente | ✅ | `npm run typecheck`, `npm run lint` y `npm run build` sin errores. |
| 10 | Las pruebas automatizadas pasan | ✅ | 28/28 (`npm run test`): 10 de Fase 0 + 18 nuevas de Fase 1. |
| 11 | La documentación queda actualizada | ✅ | Esta sección. |

### Riesgos/pendientes abiertos de esta fase

- **pgvector no instalado**: hay que instalarlo (o migrar a un Postgres gestionado que lo incluya) antes de poder agregar la columna `embedding` en la fase del proveedor de IA.
- **Proveedor de embeddings sin definir**: `EmbeddingProvider` es solo la interfaz; no se ha pedido ni recibido ninguna credencial.
- **PDF/DOCX no soportados**: solo `.txt`/`.md` extraen texto por ahora.
- **Storage de archivos es local (disco del servidor)**: no hay integración con S3/R2; para producción real esto es una decisión de proveedor pendiente.
- **Sin cola de procesamiento**: la extracción/chunking es síncrona; si el volumen de archivos crece, esto necesitará un worker.
- Los mismos pendientes heredados de Fase 0 (vulnerabilidades de `npm audit` que requieren Next.js v16, sin CI configurado) siguen abiertos.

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
