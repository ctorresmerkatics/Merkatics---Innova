import type { ModelLevel, RecommendedModelLevel, TaskTypeDefinition } from "@/lib/assistants/types";
import { ModelLevelOverrideNotAuthorizedError } from "./errors";

// Política global de referencia (Fase 2.4): qué clase de tarea corresponde a
// qué nivel de modelo por defecto. Cada asistente declara sus propios
// `taskTypes` con un `modelLevel` explícito (ver src/lib/assistants/catalog.ts);
// estas listas son la referencia usada por las pruebas de integridad para
// verificar que esas declaraciones sean consistentes, y sirven como
// clasificador de respaldo si algún día se necesita inferir el nivel a partir
// de una descripción libre en vez de un tipo de tarea ya declarado.
export const ECONOMY_TASK_KEYWORDS = [
  "reformatear",
  "resumir",
  "clasificar",
  "variaciones breves",
  "extraer información",
  "corregir estilo",
  "respuesta simple",
  "seguimiento breve",
] as const;

export const PRIMARY_TASK_KEYWORDS = [
  "estrategia",
  "diagnóstico",
  "planeación",
  "análisis complejo",
  "embudo completo",
  "propuesta de valor",
  "investigación",
  "decisión con múltiples variables",
  "documento extenso",
  "coordinación entre asistentes",
] as const;

export type ModelLevelDecision = { level: ModelLevel; reason: string };

/**
 * Clasificador de respaldo por palabras clave — solo se usa cuando no hay un
 * `taskTypeName` que empate con uno de los tipos de tarea declarados por el
 * asistente. Nunca es la vía principal de decisión (esa es la lista
 * `taskTypes` de cada asistente, explícita y auditable).
 */
export function classifyFreeTextTask(description: string): ModelLevel | null {
  const lower = description.toLowerCase();
  if (PRIMARY_TASK_KEYWORDS.some((kw) => lower.includes(kw))) return "primary";
  if (ECONOMY_TASK_KEYWORDS.some((kw) => lower.includes(kw))) return "economy";
  return null;
}

/**
 * Resuelve qué nivel de modelo usar para un mensaje concreto. Orden de
 * decisión (de mayor a menor prioridad), cada uno con su propia razón
 * registrada junto al mensaje:
 * 1. Sobrescritura manual de un usuario autorizado (ADMIN/OWNER).
 * 2. Tipo de tarea explícito elegido por el usuario, si coincide con uno de
 *    los declarados por el asistente.
 * 3. Nivel recomendado por defecto del asistente ("economy"/"primary"); si es
 *    "mixed" (atiende ambos tipos según la tarea) y no se pudo determinar el
 *    tipo de tarea, se usa "economy" por ser la opción más conservadora en
 *    costo.
 */
export function resolveModelLevel(params: {
  assistantDefaultLevel: RecommendedModelLevel;
  assistantTaskTypes: TaskTypeDefinition[];
  taskTypeName?: string;
  overrideLevel?: ModelLevel;
  overrideAuthorized: boolean;
}): ModelLevelDecision {
  if (params.overrideLevel) {
    if (!params.overrideAuthorized) {
      throw new ModelLevelOverrideNotAuthorizedError(
        "Solo un administrador u propietario de la organización puede sobrescribir el nivel de modelo."
      );
    }
    return { level: params.overrideLevel, reason: "Sobrescrito manualmente por un usuario autorizado." };
  }

  if (params.taskTypeName) {
    const match = params.assistantTaskTypes.find((t) => t.name === params.taskTypeName);
    if (match) {
      return { level: match.modelLevel, reason: `Tipo de tarea "${match.name}" configurado como ${match.modelLevel}.` };
    }
  }

  if (params.assistantDefaultLevel !== "mixed") {
    return { level: params.assistantDefaultLevel, reason: "Nivel por defecto del asistente." };
  }

  return {
    level: "economy",
    reason: 'Nivel por defecto conservador: el asistente es "mixed" y no se especificó un tipo de tarea reconocido.',
  };
}
