import { describe, it, expect } from "vitest";
import { DEFAULT_ASSISTANT_CATALOG } from "../src/lib/assistants/catalog";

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
});
