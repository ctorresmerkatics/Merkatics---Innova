import { z } from "zod";

export const BRAIN_SECTIONS = [
  "company",
  "strategy",
  "idealCustomer",
  "communication",
  "market",
] as const;

export type BrainSectionKey = (typeof BRAIN_SECTIONS)[number];

export const SECTION_LABELS: Record<BrainSectionKey, string> = {
  company: "Empresa / marca",
  strategy: "Estrategia",
  idealCustomer: "Cliente ideal",
  communication: "Comunicación",
  market: "Mercado",
};

// Fuente única de verdad de qué campos tiene cada sección y de qué tipo son
// ("list" = una lista de strings; "text" = un string simple). A partir de
// esto se derivan DOS esquemas distintos y DELIBERADAMENTE separados:
//
//   - "form" schema: parsea FormData cruda del formulario, donde un campo de
//     lista llega como un textarea (un string con saltos de línea) y hay que
//     transformarlo a string[].
//   - "content" schema: valida el JSON ya guardado en `brain_versions.content`,
//     donde los campos de lista YA SON string[] (el resultado de aplicar el
//     form schema una vez). Reutilizar el form schema para esto es el bug
//     exacto que se encontró: reparsear un array contra `z.string()` falla
//     silenciamente (safeParse success:false) y parseBrainContent caía a
//     contenido vacío, borrando todo lo guardado.
type FieldType = "text" | "list";
const SECTION_FIELD_TYPES: Record<BrainSectionKey, Record<string, FieldType>> = {
  company: {
    name: "text",
    description: "text",
    industry: "text",
    website: "text",
    location: "text",
    businessModel: "text",
    productsServices: "text",
  },
  strategy: {
    mainGoal: "text",
    secondaryGoals: "list",
    valueProposition: "text",
    differentiators: "list",
    mainOffer: "text",
    callsToAction: "list",
  },
  idealCustomer: {
    segment: "text",
    roleProfile: "text",
    problems: "list",
    needs: "list",
    aspirations: "list",
    objections: "list",
    purchaseCriteria: "list",
  },
  communication: {
    brandPersonality: "text",
    voice: "text",
    tone: "text",
    recommendedWords: "list",
    wordsToAvoid: "list",
    keyMessages: "list",
  },
  market: {
    competitors: "list",
    competitiveAdvantages: "list",
    salesChannels: "list",
    regions: "list",
  },
};

const formTextField = z.string().trim().optional().default("");
const formListField = z
  .string()
  .optional()
  .transform((v) =>
    (v ?? "")
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean)
  );

const contentTextField = z.string().default("");
const contentListField = z.array(z.string()).default([]);

function buildSectionSchema(fieldTypes: Record<string, FieldType>, kind: "form" | "content") {
  const shape: Record<string, z.ZodTypeAny> = {};
  for (const [name, type] of Object.entries(fieldTypes)) {
    if (kind === "form") {
      shape[name] = type === "list" ? formListField : formTextField;
    } else {
      shape[name] = type === "list" ? contentListField : contentTextField;
    }
  }
  return z.object(shape);
}

export const SECTION_FORM_SCHEMAS: Record<BrainSectionKey, z.ZodTypeAny> = {
  company: buildSectionSchema(SECTION_FIELD_TYPES.company, "form"),
  strategy: buildSectionSchema(SECTION_FIELD_TYPES.strategy, "form"),
  idealCustomer: buildSectionSchema(SECTION_FIELD_TYPES.idealCustomer, "form"),
  communication: buildSectionSchema(SECTION_FIELD_TYPES.communication, "form"),
  market: buildSectionSchema(SECTION_FIELD_TYPES.market, "form"),
};

// Alias usado por las server actions (más claro en el sitio de uso que el
// nombre completo "SECTION_FORM_SCHEMAS").
export const SECTION_SCHEMAS = SECTION_FORM_SCHEMAS;

const companyContentSchema = buildSectionSchema(SECTION_FIELD_TYPES.company, "content");
const strategyContentSchema = buildSectionSchema(SECTION_FIELD_TYPES.strategy, "content");
const idealCustomerContentSchema = buildSectionSchema(SECTION_FIELD_TYPES.idealCustomer, "content");
const communicationContentSchema = buildSectionSchema(SECTION_FIELD_TYPES.communication, "content");
const marketContentSchema = buildSectionSchema(SECTION_FIELD_TYPES.market, "content");

const brainContentSchema = z.object({
  company: companyContentSchema.default({}),
  strategy: strategyContentSchema.default({}),
  idealCustomer: idealCustomerContentSchema.default({}),
  communication: communicationContentSchema.default({}),
  market: marketContentSchema.default({}),
});

export type Company = z.infer<typeof companyContentSchema>;
export type Strategy = z.infer<typeof strategyContentSchema>;
export type IdealCustomer = z.infer<typeof idealCustomerContentSchema>;
export type Communication = z.infer<typeof communicationContentSchema>;
export type Market = z.infer<typeof marketContentSchema>;
export type BrainContent = z.infer<typeof brainContentSchema>;

export const EMPTY_BRAIN_CONTENT: BrainContent = brainContentSchema.parse({});

/**
 * Parsea el contenido guardado (Json de Postgres) contra el shape de
 * contenido actual. Si no matchea (versión antigua o corrupta), devuelve el
 * contenido vacío en vez de lanzar, para que la UI siga siendo utilizable.
 */
export function parseBrainContent(raw: unknown): BrainContent {
  const parsed = brainContentSchema.safeParse(raw);
  return parsed.success ? parsed.data : EMPTY_BRAIN_CONTENT;
}
