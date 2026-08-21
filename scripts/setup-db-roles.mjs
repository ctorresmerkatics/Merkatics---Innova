// Configura, de forma idempotente, el rol de base de datos restringido que
// usa la aplicación en runtime (APP_DATABASE_URL) y las políticas de
// Row-Level Security que aplican el aislamiento multi-tenant.
//
// Debe ejecutarse DESPUÉS de `prisma migrate dev` (que crea las tablas con
// el rol de DATABASE_URL) y ANTES de arrancar la app o correr los tests.
//
// Solo para uso local/desarrollo: interpola la contraseña de APP_DATABASE_URL
// en SQL de administración porque ambas URLs vienen del propio .env del
// desarrollador, no de input de usuarios finales.

import "dotenv/config";
import pg from "pg";

const { Client } = pg;

function parseConnection(rawUrl, label) {
  if (!rawUrl) {
    console.error(`Falta ${label} en el entorno. Revisa tu archivo .env (ver .env.example).`);
    process.exit(1);
  }
  const u = new URL(rawUrl);
  return {
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    host: u.hostname,
    port: u.port ? Number(u.port) : 5432,
    database: u.pathname.replace(/^\//, ""),
  };
}

const admin = parseConnection(process.env.DATABASE_URL, "DATABASE_URL");
const app = parseConnection(process.env.APP_DATABASE_URL, "APP_DATABASE_URL");

const client = new Client(admin);
await client.connect();

async function run(sql, label) {
  try {
    await client.query(sql);
    console.log(`OK  ${label}`);
  } catch (err) {
    console.error(`FAIL ${label}`);
    throw err;
  }
}

// --- 1. Rol restringido para runtime de la app ---
await run(
  `DO $$
   BEGIN
     IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = '${app.user}') THEN
       CREATE ROLE "${app.user}" LOGIN PASSWORD '${app.password}';
     ELSE
       ALTER ROLE "${app.user}" PASSWORD '${app.password}';
     END IF;
   END
   $$;`,
  `crear/actualizar rol ${app.user}`
);

await run(`GRANT CONNECT ON DATABASE "${admin.database}" TO "${app.user}";`, "GRANT CONNECT");
await run(`GRANT USAGE ON SCHEMA public TO "${app.user}";`, "GRANT USAGE ON SCHEMA");
await run(
  `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${app.user}";`,
  "GRANT DML en tablas existentes"
);
await run(
  `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO "${app.user}";`,
  "GRANT en secuencias existentes"
);
await run(
  `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO "${app.user}";`,
  "DEFAULT PRIVILEGES en tablas futuras"
);

// --- 2. Row-Level Security ---
const tenantTables = [
  "organizations",
  "memberships",
  "projects",
  "audit_logs",
  "project_brains",
  "brain_versions",
  "brain_sources",
  "brain_source_chunks",
  "assistant_profiles",
  "conversations",
  "messages",
];
for (const table of tenantTables) {
  await run(`ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY;`, `ENABLE RLS en ${table}`);
  await run(`ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;`, `FORCE RLS en ${table}`);
}

// --- 2b. Función auxiliar para romper la recursión de RLS ---
//
// Una política sobre `memberships` que consulta `memberships` dentro de su
// propia USING/WITH CHECK (aunque sea con otro alias) dispara
// "infinite recursion detected in policy for relation memberships" en
// Postgres: evaluar la subconsulta vuelve a aplicar RLS sobre la misma
// tabla, que vuelve a evaluar la subconsulta, indefinidamente. Es una
// limitación conocida de Postgres para este patrón de "tabla de membresía
// que se referencia a sí misma".
//
// La solución estándar es una función SECURITY DEFINER, propiedad de un rol
// que sí puede leer `memberships` sin pasar por RLS (aquí, el rol de
// DATABASE_URL/superusuario local), que se usa desde cualquier política en
// lugar de un EXISTS inline. Al ejecutarse con los privilegios del dueño de
// la función (no los de app_user), la consulta interna nunca reevalúa RLS,
// así que no hay ciclo.
await run(
  `CREATE OR REPLACE FUNCTION app_is_org_member(p_organization_id text, p_user_id text)
   RETURNS boolean
   LANGUAGE sql
   SECURITY DEFINER
   STABLE
   SET search_path = public
   AS $$
     SELECT EXISTS (
       SELECT 1 FROM memberships
       WHERE organization_id = p_organization_id
         AND user_id = p_user_id
     );
   $$;`,
  "CREATE FUNCTION app_is_org_member"
);
await run(`REVOKE ALL ON FUNCTION app_is_org_member(text, text) FROM PUBLIC;`, "REVOKE PUBLIC en app_is_org_member");
await run(
  `GRANT EXECUTE ON FUNCTION app_is_org_member(text, text) TO "${app.user}";`,
  `GRANT EXECUTE en app_is_org_member a ${app.user}`
);

const policies = [
  {
    table: "organizations",
    name: "organizations_member_visible",
    sql: `CREATE POLICY organizations_member_visible ON organizations
      FOR SELECT
      USING (
        app_is_org_member(organizations.id, current_setting('app.current_user_id', true))
      );`,
  },
  {
    table: "organizations",
    name: "organizations_insert_any_authenticated",
    sql: `CREATE POLICY organizations_insert_any_authenticated ON organizations
      FOR INSERT
      WITH CHECK (current_setting('app.current_user_id', true) IS NOT NULL);`,
  },
  {
    table: "memberships",
    name: "memberships_select_own_rows",
    sql: `CREATE POLICY memberships_select_own_rows ON memberships
      FOR SELECT
      USING (user_id = current_setting('app.current_user_id', true));`,
  },
  {
    table: "memberships",
    name: "memberships_manage_within_org_context",
    // FOR ALL cubre SELECT/INSERT/UPDATE/DELETE. Para SELECT se combina (OR)
    // con memberships_select_own_rows, así que un usuario siempre ve sus
    // propias filas aunque no tenga contexto de organización activo.
    //
    // El WITH CHECK deliberadamente NO exige que el actor ya sea miembro:
    // eso permitiría el caso de bootstrap (crear organización + primera
    // membresía OWNER en la misma transacción, ver organizations/actions.ts).
    // La autorización de "quién puede agregar/editar miembros" (rol ADMIN+)
    // se aplica en la capa de aplicación (assertRole), no aquí. RLS aquí
    // garantiza aislamiento por organización, no autorización de roles.
    sql: `CREATE POLICY memberships_manage_within_org_context ON memberships
      FOR ALL
      USING (
        organization_id = current_setting('app.current_org_id', true)
        AND app_is_org_member(organization_id, current_setting('app.current_user_id', true))
      )
      WITH CHECK (
        organization_id = current_setting('app.current_org_id', true)
      );`,
  },
  {
    table: "projects",
    name: "projects_tenant_scope",
    // A diferencia de memberships, projects no tiene un caso de "bootstrap"
    // (para que exista un proyecto, la organización y su primera membresía
    // ya existen), así que aquí WITH CHECK sí exige membresía real, no solo
    // igualdad de organization_id. Esto es lo que hace que RLS por sí sola
    // bloquee un INSERT cruzado aunque la capa de aplicación tuviera un bug.
    sql: `CREATE POLICY projects_tenant_scope ON projects
      FOR ALL
      USING (
        organization_id = current_setting('app.current_org_id', true)
        AND app_is_org_member(organization_id, current_setting('app.current_user_id', true))
      )
      WITH CHECK (
        organization_id = current_setting('app.current_org_id', true)
        AND app_is_org_member(organization_id, current_setting('app.current_user_id', true))
      );`,
  },
  {
    table: "audit_logs",
    name: "audit_logs_tenant_scope",
    sql: `CREATE POLICY audit_logs_tenant_scope ON audit_logs
      FOR ALL
      USING (
        organization_id = current_setting('app.current_org_id', true)
        AND app_is_org_member(organization_id, current_setting('app.current_user_id', true))
      )
      WITH CHECK (
        organization_id = current_setting('app.current_org_id', true)
        AND app_is_org_member(organization_id, current_setting('app.current_user_id', true))
      );`,
  },
  // --- Fase 1: cerebro por proyecto ---
  // Igual que `projects`: no hay caso de bootstrap (para crear un cerebro,
  // el proyecto y la membresía de organización ya existen), así que USING y
  // WITH CHECK son simétricos en las cuatro tablas nuevas.
  //
  // IMPORTANTE: estas políticas solo aíslan por organización (RLS no sabe
  // de "proyectos" como concepto propio). El aislamiento entre dos proyectos
  // de la MISMA organización se hace exclusivamente en la capa de aplicación
  // filtrando siempre por `projectId` explícito — ver src/lib/brain/queries.ts
  // y el mismo patrón ya usado para `memberships` en Fase 0.
  {
    table: "project_brains",
    name: "project_brains_tenant_scope",
    sql: `CREATE POLICY project_brains_tenant_scope ON project_brains
      FOR ALL
      USING (
        organization_id = current_setting('app.current_org_id', true)
        AND app_is_org_member(organization_id, current_setting('app.current_user_id', true))
      )
      WITH CHECK (
        organization_id = current_setting('app.current_org_id', true)
        AND app_is_org_member(organization_id, current_setting('app.current_user_id', true))
      );`,
  },
  {
    table: "brain_versions",
    name: "brain_versions_tenant_scope",
    sql: `CREATE POLICY brain_versions_tenant_scope ON brain_versions
      FOR ALL
      USING (
        organization_id = current_setting('app.current_org_id', true)
        AND app_is_org_member(organization_id, current_setting('app.current_user_id', true))
      )
      WITH CHECK (
        organization_id = current_setting('app.current_org_id', true)
        AND app_is_org_member(organization_id, current_setting('app.current_user_id', true))
      );`,
  },
  {
    table: "brain_sources",
    name: "brain_sources_tenant_scope",
    sql: `CREATE POLICY brain_sources_tenant_scope ON brain_sources
      FOR ALL
      USING (
        organization_id = current_setting('app.current_org_id', true)
        AND app_is_org_member(organization_id, current_setting('app.current_user_id', true))
      )
      WITH CHECK (
        organization_id = current_setting('app.current_org_id', true)
        AND app_is_org_member(organization_id, current_setting('app.current_user_id', true))
      );`,
  },
  {
    table: "brain_source_chunks",
    name: "brain_source_chunks_tenant_scope",
    sql: `CREATE POLICY brain_source_chunks_tenant_scope ON brain_source_chunks
      FOR ALL
      USING (
        organization_id = current_setting('app.current_org_id', true)
        AND app_is_org_member(organization_id, current_setting('app.current_user_id', true))
      )
      WITH CHECK (
        organization_id = current_setting('app.current_org_id', true)
        AND app_is_org_member(organization_id, current_setting('app.current_user_id', true))
      );`,
  },
  // --- Fase 2.1: asistentes y chat (sin IA real) ---
  {
    table: "assistant_profiles",
    name: "assistant_profiles_select",
    // A diferencia de todas las tablas anteriores, una fila puede ser
    // visible SIN pertenecer a ninguna organización: los 15 asistentes
    // predeterminados tienen is_global=true, organization_id=NULL. Se
    // combina (OR, vía dos políticas permisivas) con la visibilidad normal
    // por organización para los personalizados.
    sql: `CREATE POLICY assistant_profiles_select ON assistant_profiles
      FOR SELECT
      USING (
        is_global = true
        OR (
          organization_id = current_setting('app.current_org_id', true)
          AND app_is_org_member(organization_id, current_setting('app.current_user_id', true))
        )
      );`,
  },
  {
    table: "assistant_profiles",
    name: "assistant_profiles_write_own_org",
    // FOR ALL exige is_global = false en el WITH CHECK: ningún usuario
    // puede crear, editar ni borrar una fila marcada como global desde la
    // aplicación. Esas filas solo las crea scripts/seed-assistants.mjs con
    // el rol de administración (que no está sujeto a esta política).
    sql: `CREATE POLICY assistant_profiles_write_own_org ON assistant_profiles
      FOR ALL
      USING (
        is_global = false
        AND organization_id = current_setting('app.current_org_id', true)
        AND app_is_org_member(organization_id, current_setting('app.current_user_id', true))
      )
      WITH CHECK (
        is_global = false
        AND organization_id = current_setting('app.current_org_id', true)
        AND app_is_org_member(organization_id, current_setting('app.current_user_id', true))
      );`,
  },
  {
    table: "conversations",
    name: "conversations_tenant_scope",
    sql: `CREATE POLICY conversations_tenant_scope ON conversations
      FOR ALL
      USING (
        organization_id = current_setting('app.current_org_id', true)
        AND app_is_org_member(organization_id, current_setting('app.current_user_id', true))
      )
      WITH CHECK (
        organization_id = current_setting('app.current_org_id', true)
        AND app_is_org_member(organization_id, current_setting('app.current_user_id', true))
      );`,
  },
  {
    table: "messages",
    name: "messages_tenant_scope",
    sql: `CREATE POLICY messages_tenant_scope ON messages
      FOR ALL
      USING (
        organization_id = current_setting('app.current_org_id', true)
        AND app_is_org_member(organization_id, current_setting('app.current_user_id', true))
      )
      WITH CHECK (
        organization_id = current_setting('app.current_org_id', true)
        AND app_is_org_member(organization_id, current_setting('app.current_user_id', true))
      );`,
  },
];

for (const policy of policies) {
  await run(`DROP POLICY IF EXISTS "${policy.name}" ON "${policy.table}";`, `DROP POLICY ${policy.name} (si existía)`);
  await run(policy.sql, `CREATE POLICY ${policy.name}`);
}

await client.end();
console.log("\nRoles y políticas RLS configurados correctamente.");
