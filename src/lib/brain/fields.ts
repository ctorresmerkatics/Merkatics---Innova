import type { BrainSectionKey } from "./schema";

export type FieldConfig = {
  name: string;
  label: string;
  type: "text" | "textarea" | "list";
};

// "list" = textarea donde cada línea es un elemento (ver schema.ts: listField).
export const SECTION_FIELDS: Record<BrainSectionKey, FieldConfig[]> = {
  company: [
    { name: "name", label: "Nombre", type: "text" },
    { name: "description", label: "Descripción", type: "textarea" },
    { name: "industry", label: "Industria", type: "text" },
    { name: "website", label: "Sitio web", type: "text" },
    { name: "location", label: "Ubicación", type: "text" },
    { name: "businessModel", label: "Modelo de negocio", type: "textarea" },
    { name: "productsServices", label: "Productos y servicios", type: "textarea" },
  ],
  strategy: [
    { name: "mainGoal", label: "Objetivo principal", type: "textarea" },
    { name: "secondaryGoals", label: "Objetivos secundarios (uno por línea)", type: "list" },
    { name: "valueProposition", label: "Propuesta de valor", type: "textarea" },
    { name: "differentiators", label: "Diferenciadores (uno por línea)", type: "list" },
    { name: "mainOffer", label: "Oferta principal", type: "textarea" },
    { name: "callsToAction", label: "Llamados a la acción (uno por línea)", type: "list" },
  ],
  idealCustomer: [
    { name: "segment", label: "Segmento", type: "text" },
    { name: "roleProfile", label: "Puesto o perfil", type: "text" },
    { name: "problems", label: "Problemas (uno por línea)", type: "list" },
    { name: "needs", label: "Necesidades (una por línea)", type: "list" },
    { name: "aspirations", label: "Aspiraciones (una por línea)", type: "list" },
    { name: "objections", label: "Objeciones (una por línea)", type: "list" },
    { name: "purchaseCriteria", label: "Criterios de compra (uno por línea)", type: "list" },
  ],
  communication: [
    { name: "brandPersonality", label: "Personalidad de marca", type: "textarea" },
    { name: "voice", label: "Voz", type: "text" },
    { name: "tone", label: "Tono", type: "text" },
    { name: "recommendedWords", label: "Palabras recomendadas (una por línea)", type: "list" },
    { name: "wordsToAvoid", label: "Palabras que deben evitarse (una por línea)", type: "list" },
    { name: "keyMessages", label: "Mensajes principales (uno por línea)", type: "list" },
  ],
  market: [
    { name: "competitors", label: "Competidores (uno por línea)", type: "list" },
    { name: "competitiveAdvantages", label: "Ventajas competitivas (una por línea)", type: "list" },
    { name: "salesChannels", label: "Canales comerciales (uno por línea)", type: "list" },
    { name: "regions", label: "Regiones atendidas (una por línea)", type: "list" },
  ],
};
