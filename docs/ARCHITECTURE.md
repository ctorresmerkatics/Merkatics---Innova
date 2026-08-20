# Merkatics — Arquitectura y Plan de MVP

> Documento de arquitectura aprobado. Plataforma SaaS multi-tenant de inteligencia de marketing con IA: cada organización gestiona proyectos (uno por marca/cliente), cada proyecto tiene su propio "cerebro" (base de conocimiento) y un asistente de IA con contexto de ese proyecto.

## 1. Definición precisa del MVP

Merkatics MVP permite a una organización crear proyectos (uno por marca o cliente), cargar el conocimiento de marketing de ese proyecto (briefs, brand guidelines, buyer personas, resultados de campañas, research de mercado/competencia), y conversar con un asistente de IA que responde con base en ese conocimiento (RAG), citando sus fuentes. El equipo controla usuarios, roles, consumo de tokens de IA y su plan de suscripción.

## 2. Funcionalidades incluidas

- Registro de organización (tenant) + invitación de miembros
- Roles a nivel de organización (Owner, Admin, Editor, Viewer)
- CRUD de proyectos
- Carga de documentos al cerebro del proyecto (PDF, DOCX, TXT, pegar texto, pegar URL)
- Pipeline de ingestión: extracción → chunking → embeddings → almacenamiento vectorial
- Chat con el asistente de IA por proyecto, con citas de fuente y streaming de respuesta
- Campo estructurado de "brand voice / guidelines" por proyecto
- Dashboard de consumo de tokens/costos por proyecto y organización
- Gestión de suscripción (planes con límites) vía Stripe
- Auditoría básica de acciones sensibles

## 3. Funcionalidades fuera de la primera versión

- Integraciones nativas (HubSpot, Meta Ads, Google Ads, Slack, Notion, Drive)
- Reportes programados / digests automáticos
- Multi-idioma de UI
- Colaboración en tiempo real tipo Google Docs
- Permisos granulares por documento (solo a nivel proyecto en MVP)
- Multi-agente / orquestación de varios asistentes
- White-labeling / dominio custom
- App móvil
- SSO empresarial (SAML/OIDC)
- Analítica avanzada de campañas (conexión directa a APIs de ads)

## 4. Stack tecnológico recomendado

| Capa | Recomendación | Motivo |
|---|---|---|
| Frontend | Next.js (App Router) + TypeScript, Tailwind, shadcn/ui | Velocidad de desarrollo, SSR/streaming nativo para el chat |
| Backend | Next.js server actions/route handlers (monolito) | Evita split prematuro de servicios en MVP |
| Worker | Node.js + BullMQ | Ingestión de documentos es asíncrona por naturaleza |
| DB | PostgreSQL + extensión pgvector | Un solo motor para datos relacionales y vectores; evita infra extra en MVP |
| Auth | Auth.js (self-hosted, credentials provider) | Ver nota de decisión más abajo |
| LLM | Anthropic Claude (Sonnet) | Calidad/costo para chat con contexto largo |
| Embeddings | Voyage AI | Partner recomendado por Anthropic; Claude no ofrece embeddings propios |
| Storage | Cloudflare R2 / AWS S3 | Documentos originales subidos |
| Cola | Redis (Upstash) | Requerido por BullMQ |
| Pagos | Stripe Billing + Customer Portal | Estándar de facturación SaaS |
| Email transaccional | Resend | Invitaciones, notificaciones de cuota |
| Observabilidad de IA | Langfuse | Trazabilidad de prompts, tokens y costos sin construirlo a mano |
| Errores/Analytics | Sentry + PostHog | Estándar, bajo esfuerzo de integración |
| Hosting | Vercel (app) + Neon/Supabase (Postgres) + Railway (worker) | Todo administrado, mínimo ops para MVP |
| Testing | Vitest, Playwright | Unit/integration + E2E |

> **Nota de decisión (Fase 0):** el documento original recomendaba Clerk para auth/organizations. Al iniciar la implementación se decidió usar **Auth.js self-hosted** en su lugar, porque Clerk requiere una cuenta externa y claves de API reales incluso para desarrollo local, lo cual viola la regla "no usar credenciales reales" de esta fase. Auth.js corre 100% local sin dependencias externas. Ver `docs/IMPLEMENTATION_PLAN.md` para el detalle de esta decisión y la posibilidad de migrar a Clerk en una fase posterior si el negocio lo requiere.

## 5. Arquitectura general

```
Cliente (Next.js, streaming UI)
        │
        ▼
API layer (route handlers / server actions)
    │            │
    ▼            ▼
Postgres      AI Gateway (interno)
(RLS, pgvector)   │
    │            ▼
    │        Claude API / Voyage API
    ▼
Redis (cola) ──► Worker (ingestión: parse → chunk → embed → guardar)
```

La API nunca expone claves de IA al cliente; todo pasa por el AI Gateway interno, que además registra tokens/costo de cada llamada. (El AI Gateway y el worker se implementan a partir de la Fase 1/2 — no existen en Fase 0.)

## 6. Arquitectura multi-tenant

**Modelo: esquema compartido + Row-Level Security (RLS) en Postgres.** Cada tabla lleva `organization_id`; las políticas RLS filtran por variables de sesión (`app.current_org_id`, `app.current_user_id`) como defensa adicional a la validación en el código de aplicación (nunca confiar solo en el filtro del backend).

Jerarquía: `Organization` → `Project` → `Document`/`Cerebro` → `Conversation`.

Se descartan para MVP: schema-per-tenant (complica migraciones) y database-per-tenant (solo justificable para clientes enterprise grandes). El modelo por `organization_id` deja abierta esa migración a futuro sin rediseñar el esquema.

## 7. Modelo inicial de datos

```
organizations(id, name, slug, plan_id, stripe_customer_id, created_at)
users(id, email, name, password_hash, created_at)
memberships(id, user_id, organization_id, role, created_at)
projects(id, organization_id, name, brand_voice, status, created_by, created_at)
documents(id, project_id, organization_id, title, source_type, storage_url, status, uploaded_by, created_at)
document_chunks(id, document_id, project_id, organization_id, content, embedding vector, token_count, chunk_index)
conversations(id, project_id, organization_id, user_id, title, created_at)
messages(id, conversation_id, role, content, tokens_input, tokens_output, cost_usd, model, created_at)
subscription_plans(id, name, price, max_projects, max_members, monthly_token_quota, max_storage_mb)
subscriptions(id, organization_id, plan_id, stripe_subscription_id, status, current_period_end)
audit_logs(id, organization_id, actor_user_id, action, target_type, target_id, created_at)
```

> En Fase 0 solo se implementan: `users`, `organizations`, `memberships`, `projects`, `audit_logs`. El resto de tablas se crean en fases posteriores cuando la funcionalidad correspondiente esté aprobada.

## 8. Autenticación, roles y permisos

- **Auth:** email/password (Auth.js, credentials provider, hash con bcrypt); sesión JWT con `user_id`. La organización activa se resuelve por ruta/cookie, no va embebida en el JWT (permite pertenecer a varias organizaciones sin reautenticar).
- **Roles de organización:** Owner (todo + billing), Admin (usuarios/proyectos), Editor (crea proyectos, sube documentos, chatea), Viewer (solo lectura y chat).
- **Nivel de proyecto:** en MVP se hereda el rol de organización — no hay ACL por proyecto todavía (decisión consciente para no sobre-diseñar antes de validar necesidad real).
- **Enforcement:** doble capa — RLS en DB + middleware/chequeo de autorización en cada server action.

## 9. Arquitectura de asistentes de IA

*(No implementado en Fase 0 — documentado para las fases siguientes.)*

Patrón RAG single-agent por proyecto:

1. La pregunta del usuario se embebe (Voyage).
2. Similarity search en `document_chunks` filtrado por `project_id`.
3. Top-k chunks + `brand_voice` del proyecto + historial reciente se inyectan en el prompt (system + user).
4. Claude genera la respuesta con streaming (SSE) al cliente, citando el documento fuente de cada afirmación relevante.

## 10. Administración del cerebro de cada proyecto

*(No implementado en Fase 0.)* UI de documentos, pipeline asíncrono de ingestión (extracción → chunking → embeddings → pgvector), límite de tamaño del cerebro por plan, campo `brand_voice` como contexto estructurado.

## 11. Control de tokens, consumo y costos de IA

*(No implementado en Fase 0.)* Registro de tokens/costo por llamada a Claude/Voyage, rollup mensual por organización, guardrails de cuota, Langfuse para trazabilidad.

## 12. Suscripciones y límites por plan

*(No implementado en Fase 0 — sin pagos en esta fase.)*

| Plan | Proyectos | Miembros | Tokens/mes | Cerebro |
|---|---|---|---|---|
| Free | 1 | 2 | 50k | 20 MB |
| Starter | 5 | 5 | 500k | 200 MB |
| Pro | Ilimitado | 20 | 3M | 2 GB |

## 13. Integraciones iniciales

*(Ninguna integración externa en Fase 0.)* Fases posteriores: Stripe (pagos), storage S3-compatible, email transaccional (Resend). Explícitamente fuera: HubSpot, Ads, Slack, Notion.

## 14. Estructura propuesta de carpetas

Estructura objetivo a mediano plazo (monorepo con worker y AI gateway, a partir de Fase 1):

```
merkatics/
  apps/
    web/                  # Next.js: frontend + API
    worker/                # ingestión y embeddings (Fase 1+)
  packages/
    db/                    # Prisma schema + client
    ai-gateway/            # wrapper de llamadas a Claude/Voyage + logging de uso (Fase 2+)
    ui/                    # componentes compartidos
```

> **Decisión de alcance para Fase 0:** dado que esta fase no incluye worker ni AI gateway, se implementa como una única app Next.js en la raíz del repo (sin monorepo/workspaces todavía), para no introducir tooling que no tiene consumidores aún. La migración a la estructura de monorepo de arriba se hace en Fase 1, cuando el worker de ingestión sea necesario. Ver `docs/IMPLEMENTATION_PLAN.md`.

## 15. Estrategia de seguridad

- Aislamiento multi-tenant: RLS en Postgres (con `FORCE ROW LEVEL SECURITY`) + validación de `organization_id` en cada query desde la aplicación.
- La aplicación se conecta a Postgres con un rol restringido (`app_user`, sin privilegios de owner) para que RLS no pueda ser eludido; las migraciones corren con un rol distinto con privilegios de esquema.
- Claves de IA nunca expuestas al cliente; todo pasa por el backend (a partir de Fase 2).
- TLS en tránsito, cifrado en reposo (nativo del proveedor) en producción.
- Secretos en variables de entorno, nunca en el repo (`.env` en `.gitignore`, solo `.env.example` versionado).
- Validación estricta de input (zod) y sanitización de contenido subido antes de renderizar.
- Rate limiting en endpoints de chat e ingestión (a partir de Fase 2/3).
- `audit_logs` para acciones sensibles (creación de organización, alta/baja de miembros, cambios de rol, creación de proyecto).

## 16. Estrategia de pruebas

- Unit (Vitest): lógica de negocio (permisos por rol, validaciones).
- Integration: endpoints críticos (auth, organizaciones, membresías, proyectos) contra Postgres real.
- **Tests de aislamiento multi-tenant obligatorios**: verificar explícitamente que la organización A no puede leer datos de la organización B — crítico en un modelo de esquema compartido. Implementados desde Fase 0.
- E2E (Playwright): a partir de fases posteriores, cuando haya más superficie de UI.
- CI (GitHub Actions): lint + typecheck + unit + integration en cada PR (a configurar cuando el repo tenga remoto).

## 17. Fases de implementación

- **Fase 0 — Fundaciones multi-tenant:** monorepo/estructura base, auth, organizations/memberships/roles, proyectos básicos, RLS, auditoría básica, UI mínima, tests de aislamiento. **(En curso)**
- **Fase 1 — Proyectos y Cerebro:** monorepo real (worker), carga de documentos, pipeline de ingestión, pgvector.
- **Fase 2 — Asistente de IA:** AI Gateway, RAG chat por proyecto, streaming, citas de fuente.
- **Fase 3 — Control de consumo:** tracking de tokens/costos, dashboards, guardrails de cuota.
- **Fase 4 — Suscripciones:** Stripe, planes, enforcement de límites, portal de facturación.
- **Fase 5 — Pulido y hardening:** seguridad, auditoría avanzada, E2E completos, onboarding.

## 18. Criterios de aceptación por fase

- **Fase 0:** un usuario puede registrarse, crear una organización, invitar a otro miembro con un rol, crear proyectos, y RLS bloquea comprobadamente el acceso cruzado entre organizaciones. (Detalle completo en `docs/IMPLEMENTATION_PLAN.md`.)
- **Fase 1:** se puede crear un proyecto, subir un documento y verlo pasar a estado "ready" con chunks generados en pgvector.
- **Fase 2:** una pregunta en el chat devuelve una respuesta en streaming que cita al menos un documento del cerebro del proyecto.
- **Fase 3:** el dashboard refleja con precisión el consumo real registrado, y se dispara el aviso de cuota al umbral definido.
- **Fase 4:** un usuario puede suscribirse, cambiar de plan, y el sistema bloquea correctamente una acción que excede el límite del plan.
- **Fase 5:** suite E2E del golden path pasa en CI; revisión de seguridad sin hallazgos críticos abiertos.

## 19. Riesgos técnicos

- **Fuga de datos entre tenants** por error en RLS/queries → mitigar con tests automatizados de aislamiento obligatorios, no solo revisión manual.
- **Costos de IA impredecibles** si el tracking no existe desde el inicio → por eso Fase 3 no es opcional ni tardía.
- **pgvector puede no escalar** con millones de chunks o tenants muy grandes → monitorear desde temprano; el AI Gateway ya deja abierta la migración a un vector DB dedicado.
- **Calidad de ingestión** (PDFs complejos, tablas) puede degradar el RAG → prever fallback y mecanismo de feedback del usuario sobre respuestas.
- **Vendor lock-in** (Anthropic, Voyage) → mitigado por la capa `ai-gateway` que abstrae el proveedor.
- **Concurrencia en cuotas**: contar tokens de forma ingenua puede permitir exceder el límite bajo carga → usar contadores atómicos o cola.
- **RLS con Prisma y connection pooling**: `SET LOCAL` para variables de sesión debe ejecutarse dentro de la misma transacción que la query; requiere disciplina para no abrir queries fuera del helper de contexto de tenant (ver `lib/db/tenant-context.ts`).

## 20. Recomendación del primer módulo a desarrollar

**Fase 0 (Fundaciones multi-tenant): auth + organizations + RLS + esqueleto de proyecto.** Todo lo demás —cerebro, asistente de IA, facturación— depende de que el aislamiento entre organizaciones y el modelo de permisos estén sólidos desde el principio.
