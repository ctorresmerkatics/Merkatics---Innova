import { z } from "zod";
import { PHASE_PRODUCTION_BUILD } from "next/constants";

// Única fuente de configuración de IA: ningún identificador de modelo se
// escribe directamente en la lógica de negocio (server actions, queries,
// prompts) — todo pasa por este módulo. Ver docs/AI_PROVIDERS.md para el
// detalle y las fuentes oficiales de cada valor por defecto.
const configSchema = z.object({
  AI_PROVIDER: z.enum(["simulated", "anthropic"]).default("simulated"),
  EMBEDDING_PROVIDER: z.enum(["simulated", "voyage"]).default("simulated"),
  ANTHROPIC_API_KEY: z.string().default(""),
  AI_MODEL_PRIMARY: z.string().min(1).default("claude-sonnet-5"),
  AI_MODEL_ECONOMY: z.string().min(1).default("claude-haiku-4-5-20251001"),
  VOYAGE_API_KEY: z.string().default(""),
  EMBEDDING_MODEL: z.string().min(1).default("voyage-4"),
  AI_MAX_OUTPUT_TOKENS: z.coerce.number().int().positive().default(1024),
  AI_MAX_CONTEXT_TOKENS: z.coerce.number().int().positive().default(20000),
  AI_DAILY_BUDGET_USD: z.coerce.number().positive().default(1),
  AI_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(6),
});

type AiConfig = z.infer<typeof configSchema>;

/**
 * El proveedor "simulated" es el valor seguro por defecto cuando no hay
 * credenciales configuradas (nunca se llama a una API real por accidente).
 * Pero ese mismo valor por defecto sería peligroso en producción: un despliegue
 * mal configurado podría arrancar "funcionando" mientras responde con datos
 * simulados a usuarios reales, sin que nadie lo note. Por eso, en
 * NODE_ENV=production, "simulated" deja de ser una opción válida — falla
 * rápido y con un mensaje explícito en vez de arrancar en silencio.
 *
 * `next build` fija NODE_ENV=production internamente incluso cuando solo se
 * está compilando en local (no desplegando) — sin excluir esa fase, `npm run
 * build` fallaría siempre que los proveedores estén en "simulated", aunque
 * eso sea exactamente lo esperado en desarrollo. Next.js expone la fase
 * actual en NEXT_PHASE; solo se aplica esta restricción fuera de
 * PHASE_PRODUCTION_BUILD (es decir, en el arranque real del servidor).
 */
export function assertNotSimulatedInProduction(
  config: Pick<AiConfig, "AI_PROVIDER" | "EMBEDDING_PROVIDER">,
  nodeEnv: string | undefined,
  nextPhase: string | undefined = process.env.NEXT_PHASE
): void {
  if (nodeEnv !== "production") return;
  if (nextPhase === PHASE_PRODUCTION_BUILD) return;
  if (config.AI_PROVIDER === "simulated") {
    throw new Error(
      'Configuración de IA inválida para producción: AI_PROVIDER="simulated" no está permitido cuando NODE_ENV=production. ' +
        'Configura AI_PROVIDER="anthropic" y ANTHROPIC_API_KEY antes de desplegar.'
    );
  }
  if (config.EMBEDDING_PROVIDER === "simulated") {
    throw new Error(
      'Configuración de IA inválida para producción: EMBEDDING_PROVIDER="simulated" no está permitido cuando NODE_ENV=production. ' +
        'Configura EMBEDDING_PROVIDER="voyage" y VOYAGE_API_KEY antes de desplegar.'
    );
  }
}

function loadConfig(): AiConfig {
  const parsed = configSchema.parse({
    AI_PROVIDER: process.env.AI_PROVIDER,
    EMBEDDING_PROVIDER: process.env.EMBEDDING_PROVIDER,
    ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
    AI_MODEL_PRIMARY: process.env.AI_MODEL_PRIMARY,
    AI_MODEL_ECONOMY: process.env.AI_MODEL_ECONOMY,
    VOYAGE_API_KEY: process.env.VOYAGE_API_KEY,
    EMBEDDING_MODEL: process.env.EMBEDDING_MODEL,
    AI_MAX_OUTPUT_TOKENS: process.env.AI_MAX_OUTPUT_TOKENS,
    AI_MAX_CONTEXT_TOKENS: process.env.AI_MAX_CONTEXT_TOKENS,
    AI_DAILY_BUDGET_USD: process.env.AI_DAILY_BUDGET_USD,
    AI_RATE_LIMIT_PER_MINUTE: process.env.AI_RATE_LIMIT_PER_MINUTE,
  });
  assertNotSimulatedInProduction(parsed, process.env.NODE_ENV);
  return parsed;
}

export const aiConfig = loadConfig();

// Dimensión fija del vector de embeddings para voyage-4 (ver
// docs/AI_PROVIDERS.md). Cambiar de modelo/proveedor de embeddings a uno con
// otra dimensión exige una migración de columna + reprocesamiento explícito
// de los chunks existentes — nunca un simple cambio de esta constante.
export const EMBEDDING_DIMENSIONS = 1024;
