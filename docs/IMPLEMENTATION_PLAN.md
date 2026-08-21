# Plan de Implementación — Merkatics

Este documento vive junto al código y se actualiza al cerrar cada fase. Ver `docs/ARCHITECTURE.md` para el detalle de arquitectura.

## Estado general

| Fase | Nombre | Estado |
|---|---|---|
| 0 | Fundaciones multi-tenant | 🟢 Completa y aprobada |
| 1 | Cerebro personalizado por proyecto | 🟢 Completa y aprobada (fusionada a `master`, tag `v0.2.0-project-brain`) |
| 2.1 | Esqueleto de asistentes y chat (sin IA real) | 🟢 Completa y aprobada (fusionada a `master`, tag `v0.3.0-assistants-chat`) |
| 2.2 | Decisión de proveedores de IA | 🟢 Completa y aprobada (Anthropic + Voyage AI + pgvector) |
| 2.3 | Integración real (AI Gateway, RAG, chat) | 🟡 Cerrada técnicamente en modo simulado (fusionada a `master`, tag `v0.4.0-ai-rag-simulated`). Validación con proveedores reales pendiente por decisión del propietario. |
| 2.4 | Personalidad, comportamiento y experiencia de los asistentes | 🟢 Completa y validada manualmente por el propietario (fusionada a `master`, tag `v0.5.0-specialized-assistants`) |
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

## Fase 2 — Asistentes especializados de IA y chat contextual

Propuesta aprobada el 2026-08-21, dividida en 4 sub-entregas para aislar las decisiones que dependen de proveedores externos:

- **2.1 — Esqueleto de asistentes y chat, sin IA real** (autorizada, completada y validada el 2026-08-21. Fusionada a `master` con merge normal, tag `v0.3.0-assistants-chat`).
- **2.2 — Checkpoint de decisión de proveedores** (LLM, embeddings, estrategia de pgvector) — aprobada el 2026-08-21: Anthropic (Claude Sonnet + Haiku), Voyage AI, PostgreSQL + pgvector, todo configurable por variable de entorno.
- **2.3 — Integración real** (AI Gateway, RAG, streaming, citas) — cerrada técnicamente el 2026-08-21 en modo simulado (fusionada a `master`, tag `v0.4.0-ai-rag-simulated`). Arquitectura completa, pgvector 0.8.6 instalado y migrado, 72/72 pruebas con proveedores simulados. **Validación con proveedores reales pospuesta por decisión del propietario** — la integración real no se considera validada todavía; ver checklist "Activación futura de proveedores reales" abajo.
- **2.4 — Personalidad, comportamiento y experiencia de los asistentes** — completada y validada manualmente por el propietario el 2026-08-21 (fusionada a `master`, tag `v0.5.0-specialized-assistants`). Ver detalle abajo.

**Dependencias:** Fase 1 completa (cerebro con contenido aprobado y fuentes fragmentadas disponibles).

### Fase 2.1 — Esqueleto de asistentes y chat (sin IA real) — completada y validada

**Alcance aprobado:** catálogo de 15 asistentes predeterminados definidos desde una fuente central única; asistentes personalizados por proyecto (crear/editar/activar-desactivar/duplicar/archivar); conversaciones (crear, título, historial, archivar, reabrir, filtrar por asistente); mensajes con campos preparados para uso futuro (modelo, tokens, citas, error técnico); respuesta simulada servida por una capa de proveedor (`SimulatedAssistantProvider`), no escrita en el componente visual; interfaz de chat con componente cliente aislado; integración de solo lectura con el estado del cerebro (Fase 1); RLS + aislamiento por organización y proyecto; auditoría de creación/modificación/archivado.

**Explícitamente fuera de esta sub-entrega:** cualquier proveedor de IA real, pgvector, credenciales, streaming real, envío de información a servicios externos, control de costos (Fase 3).

#### Modelo de datos nuevo

`assistant_profiles` (catálogo global `is_global=true, organization_id=NULL` + personalizados por proyecto; campo `slug` único solo para los globales), `conversations` (proyecto, organización, asistente, autor, estado ACTIVE/ARCHIVED), `messages` (conversación, rol USER/ASSISTANT/SYSTEM, contenido, estado, autor, y los campos `model`/`tokensInput`/`tokensOutput`/`citations` preparados pero sin usar todavía).

#### Decisiones técnicas

1. **Catálogo central sin duplicar.** Los 15 asistentes predeterminados viven en `src/lib/assistants/catalog.ts` (un solo archivo TypeScript) y se insertan en `assistant_profiles` vía `scripts/seed-assistants.ts` (`npm run seed:assistants`, idempotente por `slug`). La UI siempre lee de la base de datos, nunca del catálogo hardcodeado en un componente. Se agregó `tsx` como devDependency para poder correr ese script en TypeScript sin duplicar el catálogo en JS plano.
2. **RLS distinta para `assistant_profiles`.** A diferencia de las tablas 100% tenant-scoped de Fases 0-1, aquí una fila puede ser visible sin pertenecer a ninguna organización (`is_global = true`). Se usan dos políticas: una de SELECT que permite ver globales O (organización propia + membresía), y otra `FOR ALL` que exige `is_global = false` para cualquier escritura — así ningún usuario puede crear, editar ni borrar una fila marcada como global desde la aplicación; esas filas solo las crea el script de seed con el rol de administración.
3. **Aislamiento por proyecto sigue siendo responsabilidad explícita del código**, igual que en Fase 1: RLS de `conversations`/`messages`/`assistant_profiles` personalizados solo filtra por organización. Todas las consultas en `src/lib/chat/queries.ts` y `src/lib/assistants/queries.ts` filtran además por `projectId` explícito, y cada acción re-verifica la integridad asistente↔conversación↔proyecto antes de escribir (nunca confía en IDs recibidos del formulario/URL).
4. **"Eliminar" siempre es archivar.** No hay borrado físico de asistentes personalizados ni de conversaciones en esta fase — se marca `archivedAt`/`status=ARCHIVED`, preservando integridad referencial e historial. Los asistentes globales no se pueden archivar ni editar desde la UI en absoluto.
5. **Un solo componente cliente en todo el módulo.** Solo `chat-panel.tsx` (la lista de mensajes + campo de envío dentro de una conversación) es `"use client"`; el resto del módulo (catálogo, gestión de asistentes, listado de conversaciones) sigue el mismo patrón 100% server-rendered de Fases 0-1.
6. **Proveedor simulado, no texto hardcodeado en la UI.** `src/lib/ai/assistant-provider.ts` define la interfaz `AssistantProvider` y `SimulatedAssistantProvider`, que es lo único que la acción de enviar mensaje invoca. Cuando se apruebe un proveedor real (Fase 2.3), solo se reemplaza esta implementación.

#### Criterios de aceptación

| # | Criterio | Estado | Evidencia |
|---|---|---|---|
| 1 | El usuario puede ver los 15 asistentes predeterminados | ✅ | `scripts/seed-assistants.ts` sembró 15 filas `is_global=true`; `tests/assistants-catalog.test.ts` confirma 15 únicos; verificado end-to-end en `/chat`. |
| 2 | Puede seleccionar un asistente e iniciar una conversación | ✅ | Probado end-to-end: formulario "Iniciar conversación" en cada tarjeta crea la conversación y redirige a su vista. |
| 3 | El mensaje se guarda correctamente | ✅ | `tests/chat-isolation.test.ts`: el mensaje USER se persiste con su contenido exacto. |
| 4 | Se recibe la respuesta simulada | ✅ | `tests/chat-isolation.test.ts` verifica el texto exacto devuelto por `SimulatedAssistantProvider`. |
| 5 | El historial persiste al recargar | ✅ | `getConversationWithMessages` probado (orden de mensajes conservado); es una página server-rendered, no depende de estado de cliente. |
| 6 | Los permisos se validan en backend | ✅ | `assertRole` en todas las server actions (ADMIN+ para administrar asistentes, EDITOR+ para chatear); `tests/chat-isolation.test.ts` cubre los tres roles. |
| 7 | El aislamiento multi-tenant está probado | ✅ | `tests/chat-isolation.test.ts` (15 tests): aislamiento entre proyectos de la misma organización, entre organizaciones, e integridad conversación↔asistente↔proyecto — contra Postgres real con RLS. |
| 8 | La interfaz funciona en escritorio y móvil | ✅ | Layout con `grid`/`flex` y unidades relativas, sin anchos fijos; mismo enfoque responsive que Fases 0-1. |
| 9 | La aplicación pasa lint, typecheck, pruebas y build | ✅ | `npm run lint`, `npm run typecheck`, `npm run build` sin errores; `npm run test` → 47/47. |
| 10 | No se realiza ninguna llamada externa de IA | ✅ | `SimulatedAssistantProvider` es la única implementación de `AssistantProvider`; no hay ningún `fetch`/SDK de proveedor de IA en el código de esta sub-entrega. |
| 11 | No se generan costos | ✅ | Consecuencia directa del punto anterior — no hay llamadas facturables. |
| 12 | La documentación queda actualizada | ✅ | Esta sección. |

### Fase 2.2 — Checkpoint de decisión de proveedores — completada

**Decisión aprobada el 2026-08-21:** proveedor de LLM Anthropic (Claude Sonnet como modelo principal, Claude Haiku como económico); proveedor de embeddings Voyage AI; base vectorial PostgreSQL + pgvector, compilado desde el código fuente oficial en Windows (no existe binario oficial para esta plataforma). Selección de proveedor y de modelo configurable exclusivamente por variable de entorno, nunca hardcodeada en la lógica de negocio (`src/lib/ai/config.ts` es la única lectura de esas variables).

### Fase 2.3 — Integración real — cerrada técnicamente en modo simulado

**Cierre el 2026-08-21, por decisión explícita del propietario del producto:** la arquitectura de IA (AI Gateway, prompt contextual, RAG, chat con streaming, protección de costos, seguridad) está completamente implementada, pgvector 0.8.6 está instalado y confirmado contra la base de datos real, la columna `brain_source_chunks.embedding` (vector de 1024 dimensiones) está migrada, y las 72 pruebas automatizadas pasan — todas con proveedores simulados. El propietario decidió **posponer** la configuración de credenciales reales de Anthropic y Voyage AI; en consecuencia:

- `AI_PROVIDER="simulated"` y `EMBEDDING_PROVIDER="simulated"` se mantienen en `.env`.
- `.env` no contiene ninguna credencial real (`ANTHROPIC_API_KEY`/`VOYAGE_API_KEY` vacías, verificado sin leer ni registrar su contenido).
- **La integración con proveedores reales no se considera validada todavía** — todo lo anterior es validación estructural (código, migración, pruebas simuladas), no una prueba end-to-end contra Anthropic/Voyage AI real. Esa validación queda explícitamente pendiente para cuando el propietario decida activarla (ver checklist "Activación futura de proveedores reales" abajo).
- Se agregó una protección adicional en `src/lib/ai/config.ts` (`assertNotSimulatedInProduction`): si `NODE_ENV=production` y cualquiera de los dos proveedores sigue en `"simulated"`, la aplicación **falla al arrancar** con un error de configuración explícito, en vez de servir tráfico real con respuestas simuladas en silencio. El modo simulado sigue siendo el valor por defecto seguro en desarrollo/pruebas (cuando no hay credenciales) — la restricción aplica únicamente a producción.

**Alcance aprobado originalmente:** AI Gateway (adaptadores Anthropic/Voyage + simulados, circuit breaker, reintentos, timeout, logging de costo/latencia sin exponer prompts); prompt contextual de 8 capas con defensa contra inyección de prompt vía documentos cargados; embeddings reales sobre `brain_source_chunks` con pgvector; RAG acotado estrictamente a organización y proyecto activos, con citas y umbral de relevancia; chat con streaming SSE real, cancelación y estado "escribiendo"; protección de costos (límite diario, límite de tokens de salida/contexto, límite de mensajes por minuto y de concurrencia); RLS reforzado en chunks/embeddings/conversaciones/consumo; pruebas automatizadas exclusivamente con proveedores simulados.

**Explícitamente fuera de esta sub-entrega:** cualquier llamada real a Anthropic o Voyage AI (se ejecuta solo cuando el usuario lo autorice explícitamente tras configurar sus propias claves), merge a `master`, avance a Fase 2.4, facturación o límites por plan comercial (Fase 4).

#### Modelos verificados (no asumidos)

Verificados en vivo contra la documentación oficial de cada proveedor el 2026-08-21 — detalle completo, precios y fuentes en `docs/AI_PROVIDERS.md`:

| Uso | Proveedor | Identificador de API |
|---|---|---|
| Modelo principal | Anthropic | `claude-sonnet-5` |
| Modelo económico | Anthropic | `claude-haiku-4-5-20251001` |
| Embeddings | Voyage AI | `voyage-4` (dimensión 1024) |

#### Instalación de pgvector en Windows

PostgreSQL 16 instalado localmente vía winget no incluye pgvector y no existe binario oficial para Windows. Se compiló desde el repositorio oficial (`github.com/pgvector/pgvector`, tag `v0.8.6`) con Visual Studio Build Tools + `nmake`, siguiendo las instrucciones de Windows del propio repo. El paso final de instalación requiere copiar archivos a `Program Files\PostgreSQL\16\lib` y `...\share\extension`, lo cual exige privilegios de administrador; como la elevación no puede otorgarse de forma no interactiva (el prompt de UAC se queda esperando un clic humano), el usuario ejecutó el script de instalación (previamente auditado línea por línea) él mismo desde una terminal elevada.

**Verificación posterior (2026-08-21), confirmada contra la base de datos real:**
- `CREATE EXTENSION IF NOT EXISTS vector;` ejecutado con éxito.
- `SELECT extversion FROM pg_extension WHERE extname = 'vector'` → `0.8.6`.
- Columna `brain_source_chunks.embedding` de tipo `vector(1024)`, agregada con la migración `20260821205424_add_embedding_vector_column`: **aditiva y reversible** — solo `CREATE EXTENSION IF NOT EXISTS` + `ALTER TABLE ... ADD COLUMN` nullable sin default + `CREATE INDEX` HNSW parcial (`vector_cosine_ops`, `WHERE embedding IS NOT NULL`, acorde al operador `<=>` usado en `src/lib/ai/retrieval.ts`). No se tocó ninguna fila ni columna existente.
- RLS confirmado con `relrowsecurity`/`relforcerowsecurity` en `true` y política `tenant_scope` (organización + `app_is_org_member()`) en `brain_source_chunks`, `brain_sources`, `conversations` y `messages`.

#### Decisiones técnicas relevantes

1. **Nunca se retiene una transacción de base de datos durante una llamada de red externa.** `sendMessageFull` (`src/lib/chat/send-message.ts`) usa transacciones cortas independientes para preparar el mensaje, recuperar contexto y persistir el resultado; la llamada al proveedor de IA ocurre fuera de cualquier transacción.
2. **SAVEPOINT alrededor de la escritura del embedding.** Si `$executeRaw` falla al escribir el vector (proveedor caído, columna aún no migrada, etc.), Postgres aborta el resto de la transacción hasta un `ROLLBACK` — sin un `SAVEPOINT`/`ROLLBACK TO SAVEPOINT` explícito en `embedAndFinalize` (`src/lib/brain/queries.ts`), el propio manejo de error (marcar la fuente como `ERROR`) también fallaría, inutilizando la transacción externa completa.
3. **El asistente nunca finge responder desde el cerebro sin fuentes suficientes.** Si no hay cerebro aprobado ni fragmentos relevantes recuperados, se devuelve un aviso explícito sin llamar al proveedor de IA (sin costo).
4. **Límite de concurrencia de 1 solicitud simultánea por usuario** (`src/lib/ai/rate-limit.ts`) — evita que el mismo usuario dispare una segunda generación mientras la primera sigue en curso.
5. **Presupuesto diario de IA en modo desarrollo: USD $1** (`AI_DAILY_BUDGET_USD`), verificado por organización antes de cada llamada.

#### Criterios de aceptación

| # | Criterio | Estado | Evidencia |
|---|---|---|---|
| 1 | Modelos verificados oficialmente, no asumidos | ✅ | `docs/AI_PROVIDERS.md`, verificado 2026-08-21 contra la documentación oficial de Anthropic y Voyage AI. |
| 2 | Ningún nombre de modelo hardcodeado en la lógica de negocio | ✅ | Único punto de lectura: `src/lib/ai/config.ts`. |
| 3 | pgvector instalado y confirmado en la base real | ✅ | `extversion = 0.8.6`; ver detalle arriba. |
| 4 | Migración de la columna `embedding` reversible y no destructiva | ✅ | `20260821205424_add_embedding_vector_column`: solo aditiva (columna nullable, índice), sin tocar datos existentes. |
| 5 | RAG acotado a organización y proyecto activos | ✅ | `tests/rag-chat.test.ts`: aislamiento entre proyectos de la misma organización y entre organizaciones (RLS), con citas exactas de fuente/fragmento. |
| 6 | Protección contra inyección de prompt vía documentos | ✅ | `tests/prompt-builder.test.ts`: neutralización de etiquetas falsas de cierre de bloque no confiable e instrucciones de sistema. |
| 7 | Límite de tasa, concurrencia y presupuesto diario | ✅ | `tests/ai-gateway.test.ts`, `tests/rag-chat.test.ts`: bloqueo verificado en los tres casos. |
| 8 | Todas las pruebas usan proveedores simulados, nunca APIs reales | ✅ | `tests/setup.ts` fuerza `AI_PROVIDER`/`EMBEDDING_PROVIDER` a `"simulated"` antes de cualquier import; confirmado que ningún test los cambia. |
| 9 | La aplicación pasa lint, typecheck, pruebas y build | ✅ | `npm run lint`, `npm run typecheck`, `npm run build` sin errores; `npm run test` → 72/72. |
| 10 | No se realizó ninguna llamada real a Anthropic ni Voyage AI | ✅ | El propietario decidió posponer la configuración de credenciales reales; `.env` confirmado sin claves. |
| 11 | Producción no puede arrancar en modo simulado sin fallar explícitamente | ✅ | `assertNotSimulatedInProduction` en `src/lib/ai/config.ts`, cubierto por 4 pruebas nuevas en `tests/ai-gateway.test.ts`. |
| 12 | Fusión a `master` mediante merge normal (sin reescribir historial) | ✅ | Ver commit de merge y tag `v0.4.0-ai-rag-simulated` más abajo. |
| 13 | No se avanzó a Fase 2.4 | ✅ | Fase 2.4 sigue "no iniciada" — solo hay una propuesta en revisión. |
| 14 | La documentación queda actualizada | ✅ | Esta sección y `docs/AI_PROVIDERS.md`. |

#### Activación futura de proveedores reales

Checklist a seguir cuando el propietario decida activar Anthropic/Voyage AI real (ninguno de estos pasos se ha ejecutado todavía):

- [ ] Crear la clave de Anthropic en <https://console.anthropic.com/settings/keys> y la de Voyage AI en <https://dashboard.voyageai.com/>.
- [ ] Colocar ambas claves en el `.env` **local** (nunca en el repositorio ni en el chat).
- [ ] Cambiar `AI_PROVIDER="anthropic"` y `EMBEDDING_PROVIDER="voyage"` en ese mismo `.env`.
- [ ] Re-verificar en la documentación oficial que `claude-sonnet-5`, `claude-haiku-4-5-20251001` y `voyage-4` (y sus precios) siguen vigentes si ha pasado tiempo desde 2026-08-21 — actualizar `docs/AI_PROVIDERS.md` si algo cambió.
- [ ] Ejecutar una única prueba real controlada y acotada (una fuente breve + una pregunta con el modelo económico), confirmando dimensión del vector, cita generada, tokens, latencia y costo — sin exponer las claves en ningún log o mensaje.
- [ ] Confirmar que el presupuesto diario (`AI_DAILY_BUDGET_USD`) y los límites de tasa/concurrencia siguen configurados a un valor conservador antes de cualquier prueba con tráfico real.
- [ ] Solo después de esa validación real, considerar la integración "validada" (no solo "implementada").
- [ ] Si se despliega a producción, confirmar que `NODE_ENV=production` y que ambos proveedores están en su valor real — de lo contrario la aplicación no arrancará (`assertNotSimulatedInProduction`).

### Fase 2.4 — Personalidad, comportamiento y experiencia de los asistentes — completada y validada

**Aprobada el 2026-08-21, validada manualmente por el propietario y cerrada el mismo día** (fusionada a `master` con merge normal, tag `v0.5.0-specialized-assistants`). A diferencia de la 2.3, esta fase **no requiere proveedores reales** — todo se construye y se evalúa con el proveedor simulado.

**Alcance aprobado, en el orden de prioridad dado por el propietario:**
1. Personalidad, instrucciones y límites profesionales de los 15 asistentes.
2. Uso correcto del cerebro del proyecto (transparencia de cuándo y qué tanto se usó).
3. Formatos de salida accionables.
4. Selección entre modelo económico y principal por tipo de tarea.
5. Citas, fuentes y transparencia.
6. Experiencia visual del catálogo y del chat.

**Explícitamente fuera de esta sub-entrega:** credenciales o llamadas reales a Anthropic/Voyage AI, Fase 3 (control de consumo/dashboards), Fase 4 (suscripciones/Stripe).

#### 1. Arquitectura de prompts (independiente del proveedor)

`src/lib/ai/prompt-builder.ts` se reescribió con 14 secciones identificables (`PROMPT_ARCHITECTURE_VERSION = "2.4.0"`). Los bloques 10 (historial) y 11 (tarea solicitada) se realizan como turnos nativos `user`/`assistant` de la Messages API — no como texto embebido en el system prompt — porque es la forma idiomática de pasar diálogo real; los otros 12 son bloques XML propios: `<merkatics_global_behavior>`, `<merkatics_system_instructions>`, `<assistant_identity>`, `<assistant_objective>`, `<assistant_capabilities>`, `<assistant_restrictions>`, `<authorized_context>`, `<approved_project_brain>`, `<untrusted_retrieved_sources>`, `<output_format>`, `<quality_criteria>`, `<citation_transparency_rules>`. La neutralización de intentos de inyección (`escapeDelimiters`) se generalizó a **todas** las etiquetas reservadas, no solo a las dos de la Fase 2.3. Nunca se concatena un prompt en un componente visual — todo pasa por este único módulo.

#### 2. Especialización de los 15 asistentes

`src/lib/assistants/catalog.ts` y el nuevo `src/lib/assistants/types.ts` amplían cada definición con: misión, perfil profesional, objetivos, responsabilidades, información requerida, preguntas de diagnóstico, tipos de tarea (cada uno con su nivel de modelo), formatos de salida permitidos, criterios de calidad, reglas de escalamiento a otro asistente, modelo recomendado por defecto y ejemplos de entregables — todo tomado del contenido aprobado por el propietario para los 15 roles. `GLOBAL_BEHAVIOR_RULES` centraliza las reglas de comportamiento obligatorias (español de México por defecto, distinguir hechos/inferencias/recomendaciones, no inventar cifras/fuentes, no mezclar proyectos, proponer siempre un siguiente paso, etc.) en un solo lugar, no repetidas 15 veces.

Los **asistentes personalizados por proyecto** (creados por el usuario) deliberadamente **no** llenan estos campos nuevos desde su formulario actual — quedan en su valor por defecto seguro (listas vacías, `recommendedModel="economy"`, formato `free_text`). La especialización profunda es, por ahora, solo para el catálogo global; `sendMessageFull` y el prompt-builder están probados para no fallar con esos valores por defecto (`tests/assistants-specialization.test.ts`).

#### 3. Selección de modelo por tipo de tarea

`src/lib/ai/task-policy.ts` (`resolveModelLevel`) decide el nivel de modelo en este orden: (1) sobrescritura manual — solo si `overrideAuthorized` es `true`, verificado con el rol real de la membresía (ADMIN/OWNER) en el route handler, nunca confiando en lo que el cliente afirme; (2) el tipo de tarea elegido por el usuario, si coincide con uno declarado por el asistente; (3) el nivel por defecto del asistente (`economy`/`primary`/`mixed`, donde `mixed` cae a `economy` por conservador en costo si no hay tipo de tarea). La decisión y su razón quedan registradas en `Message.contextMeta` (nunca implícitas). Sobrescribir sin autorización lanza `ModelLevelOverrideNotAuthorizedError`.

#### 4. Transparencia del cerebro y formatos de salida

Migración `20260821214326_assistant_specialization_and_context_meta` (aditiva y reversible: solo `ADD COLUMN`, todas nullable o con default, ninguna fila existente se toca) agrega los campos de especialización a `assistant_profiles` y una columna `Message.contextMeta` (JSON) que registra por mensaje: si se usó el cerebro, su estado y versión, cuántos fragmentos se recuperaron, el nivel de modelo y su razón, el formato de salida y el tipo de tarea. El chat muestra esta información junto a cada respuesta. Las citas ahora incluyen el tipo de fuente (manual/archivo) y una etiqueta de relevancia (alta/media/baja), además de un enlace directo a la vista de fuentes del proyecto.

#### Criterios de aceptación

| # | Criterio | Estado | Evidencia |
|---|---|---|---|
| 1 | Los 15 asistentes tienen personalidad y alcance diferenciados | ✅ | `src/lib/assistants/catalog.ts`; prueba de integridad en `tests/assistants-catalog.test.ts`. |
| 2 | Sus instrucciones están centralizadas y versionadas | ✅ | `prompt-builder.ts` (`PROMPT_ARCHITECTURE_VERSION`), catálogo único, sin concatenación en componentes visuales. |
| 3 | Cada asistente produce un contexto distinto y verificable | ✅ | `tests/assistants-specialization.test.ts`: dos asistentes con distinto `recommendedModel` resuelven niveles distintos de forma independiente. |
| 4 | Existe selección explícita de nivel de modelo | ✅ | `task-policy.ts` + registro en `contextMeta`; override autorizado probado end-to-end. |
| 5 | Los formatos de salida son configurables | ✅ | Selector en el chat + bloque `<output_format>` en el prompt + registrado en `contextMeta`. |
| 6 | El chat muestra uso del cerebro y fuentes | ✅ | Panel de transparencia en `chat-panel.tsx` (cerebro usado/estado/versión/fragmentos). |
| 7 | Las citas son claras y navegables | ✅ | Tipo de fuente, relevancia y enlace a la vista de fuentes del proyecto. |
| 8 | El aislamiento multi-tenant permanece intacto | ✅ | `tests/assistants-specialization.test.ts` + suites previas de Fase 1-2.3 siguen en verde. |
| 9 | No se realizan llamadas externas | ✅ | Todo con `AI_PROVIDER=simulated`/`EMBEDDING_PROVIDER=simulated`. |
| 10 | No se generan costos | ✅ | Consecuencia directa del punto anterior. |
| 11 | Pasan lint, typecheck, pruebas y build | ✅ | 97/97 pruebas, lint y build sin errores. |
| 12 | La documentación queda actualizada | ✅ | Esta sección. |
| 13 | Validación manual del propietario | ✅ | Validada manualmente el 2026-08-21; aprobado el cierre de la fase. |

## Fase 3 — Control de consumo de IA (no iniciada)

Requiere aprobación explícita. Incluye: tracking de tokens/costos, dashboards, guardrails de cuota, integración Langfuse.

**Dependencias:** Fase 2 completa (hay llamadas a IA que medir).

## Fase 4 — Suscripciones (no iniciada)

Requiere aprobación explícita. Incluye: integración Stripe (requiere cuenta y claves reales — decisión de costo/proveedor a confirmar con el usuario), planes, enforcement de límites, portal de facturación.

**Dependencias:** Fase 0 completa (organizaciones y roles ya existen).

## Fase 5 — Pulido y hardening (no iniciada)

Requiere aprobación explícita. Incluye: revisión de seguridad, auditoría avanzada, E2E completos, preparación de despliegue (sin desplegar sin autorización explícita).

**Dependencias:** todas las fases anteriores.
