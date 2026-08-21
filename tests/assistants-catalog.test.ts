import { describe, it, expect } from "vitest";
import { DEFAULT_ASSISTANT_CATALOG, GLOBAL_BEHAVIOR_RULES } from "../src/lib/assistants/catalog";
import { OUTPUT_FORMATS } from "../src/lib/assistants/types";

describe("catálogo central de asistentes predeterminados", () => {
  it("tiene exactamente 15 asistentes", () => {
    expect(DEFAULT_ASSISTANT_CATALOG).toHaveLength(15);
  });

  it("tiene slugs únicos", () => {
    const slugs = DEFAULT_ASSISTANT_CATALOG.map((a) => a.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
  });

  it("cada asistente tiene todos los campos requeridos no vacíos", () => {
    for (const assistant of DEFAULT_ASSISTANT_CATALOG) {
      expect(assistant.name.length).toBeGreaterThan(0);
      expect(assistant.description.length).toBeGreaterThan(0);
      expect(assistant.specialty.length).toBeGreaterThan(0);
      expect(assistant.objective.length).toBeGreaterThan(0);
      expect(assistant.baseInstructions.length).toBeGreaterThan(0);
      expect(assistant.capabilities.length).toBeGreaterThan(0);
      expect(assistant.restrictions.length).toBeGreaterThan(0);
      expect(assistant.icon.length).toBeGreaterThan(0);
    }
  });

  it("tiene displayOrder único y consecutivo", () => {
    const orders = DEFAULT_ASSISTANT_CATALOG.map((a) => a.displayOrder).sort((a, b) => a - b);
    expect(orders).toEqual(Array.from({ length: 15 }, (_, i) => i + 1));
  });

  it("hay al menos una regla global de comportamiento obligatoria", () => {
    expect(GLOBAL_BEHAVIOR_RULES.length).toBeGreaterThan(0);
  });

  // Prueba de integridad (Fase 2.4): ningún asistente puede carecer de
  // misión, capacidades, restricciones, formatos de salida o tipos de tarea
  // — si un asistente nuevo se agrega incompleto, esta prueba debe fallar.
  it("prueba de integridad: los 15 asistentes tienen configuración de especialización completa", () => {
    for (const assistant of DEFAULT_ASSISTANT_CATALOG) {
      const label = `[${assistant.slug}]`;
      expect(assistant.mission.length, `${label} mission`).toBeGreaterThan(0);
      expect(assistant.professionalProfile.length, `${label} professionalProfile`).toBeGreaterThan(0);
      expect(assistant.objectives.length, `${label} objectives`).toBeGreaterThan(0);
      expect(assistant.responsibilities.length, `${label} responsibilities`).toBeGreaterThan(0);
      expect(assistant.requiredInfo.length, `${label} requiredInfo`).toBeGreaterThan(0);
      expect(assistant.diagnosticQuestions.length, `${label} diagnosticQuestions`).toBeGreaterThan(0);
      expect(assistant.taskTypes.length, `${label} taskTypes`).toBeGreaterThan(0);
      expect(assistant.outputFormats.length, `${label} outputFormats`).toBeGreaterThan(0);
      expect(assistant.qualityCriteria.length, `${label} qualityCriteria`).toBeGreaterThan(0);
      expect(assistant.exampleDeliverables.length, `${label} exampleDeliverables`).toBeGreaterThan(0);
      expect(["economy", "primary", "mixed"], `${label} recommendedModel`).toContain(assistant.recommendedModel);

      for (const taskType of assistant.taskTypes) {
        expect(["economy", "primary"], `${label} taskType "${taskType.name}" modelLevel`).toContain(taskType.modelLevel);
      }
      for (const format of assistant.outputFormats) {
        expect(OUTPUT_FORMATS as readonly string[], `${label} outputFormat "${format}"`).toContain(format);
      }
      for (const escalation of assistant.escalatesTo) {
        const targetExists = DEFAULT_ASSISTANT_CATALOG.some((a) => a.slug === escalation.toSlug);
        expect(targetExists, `${label} escalatesTo.toSlug "${escalation.toSlug}" debe existir en el catálogo`).toBe(true);
      }
    }
  });
});
