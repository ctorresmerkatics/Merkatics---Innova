// Tipos compartidos entre el catálogo de asistentes, el constructor de
// prompts, la política de selección de modelo y la UI — una sola fuente de
// verdad para que ningún componente invente su propia lista de formatos o
// niveles de modelo por separado.

export const OUTPUT_FORMATS = [
  "free_text",
  "executive_summary",
  "actionable_list",
  "table",
  "phased_plan",
  "calendar",
  "checklist",
  "script",
  "message_sequence",
  "heading_structure",
  "structured_json",
] as const;

export type OutputFormat = (typeof OUTPUT_FORMATS)[number];

export const OUTPUT_FORMAT_LABELS: Record<OutputFormat, string> = {
  free_text: "Texto libre",
  executive_summary: "Resumen ejecutivo",
  actionable_list: "Lista accionable",
  table: "Tabla",
  phased_plan: "Plan por etapas",
  calendar: "Calendario",
  checklist: "Checklist",
  script: "Guion",
  message_sequence: "Secuencia de mensajes",
  heading_structure: "Estructura H1/H2/H3",
  structured_json: "JSON estructurado",
};

// Guía estructural que se inyecta en el prompt para que el modelo sepa
// exactamente qué se espera de cada formato, no solo su nombre.
export const OUTPUT_FORMAT_GUIDANCE: Record<OutputFormat, string> = {
  free_text: "Responde en prosa clara y profesional, sin estructura forzada.",
  executive_summary:
    "Resume en un máximo de 5 a 7 líneas los puntos clave, pensado para alguien con poco tiempo que debe decidir algo.",
  actionable_list:
    "Presenta una lista numerada de acciones concretas; cada elemento debe iniciar con un verbo en infinitivo o imperativo.",
  table: "Presenta la información como una tabla en Markdown con encabezados de columna claros.",
  phased_plan: "Organiza la respuesta en etapas o fases secuenciales, cada una con su objetivo y sus acciones concretas.",
  calendar: "Presenta la información como un calendario o cronograma, con fechas o periodos relativos (semana 1, día 3, etc.).",
  checklist: "Presenta una lista de verificación (checklist), una tarea concreta por línea.",
  script: "Escribe un guion con los turnos de habla claramente marcados (quién dice qué).",
  message_sequence: "Presenta una secuencia numerada de mensajes independientes, cada uno listo para enviarse tal cual.",
  heading_structure: "Organiza la respuesta con encabezados H1/H2/H3 en Markdown y el contenido correspondiente debajo de cada uno.",
  structured_json: "Responde ÚNICAMENTE con un objeto JSON válido y bien formado, sin texto ni explicación fuera del JSON.",
};

export type ModelLevel = "economy" | "primary";

/** "mixed" es la postura por defecto de un asistente que atiende tareas de ambos niveles según el tipo de tarea elegido. */
export type RecommendedModelLevel = ModelLevel | "mixed";

export type TaskTypeDefinition = {
  /** Identificador estable usado en la UI y en las pruebas — no traducir dinámicamente. */
  name: string;
  modelLevel: ModelLevel;
  description: string;
};

export type EscalationRule = {
  /** slug del asistente global al que se debería derivar la conversación. */
  toSlug: string;
  when: string;
};
