import { describe, it, expect } from "vitest";
import { computeBrainProgress } from "../src/lib/brain/progress";
import { chunkText } from "../src/lib/brain/chunk";
import { validateUploadedFile } from "../src/lib/files/validate";
import { EMPTY_BRAIN_CONTENT } from "../src/lib/brain/schema";

describe("computeBrainProgress", () => {
  it("da 0% para contenido vacío", () => {
    const stats = computeBrainProgress(EMPTY_BRAIN_CONTENT);
    expect(stats.filled).toBe(0);
    expect(stats.percent).toBe(0);
    expect(stats.total).toBeGreaterThan(0);
  });

  it("cuenta campos de texto y de lista llenos", () => {
    const content = {
      ...EMPTY_BRAIN_CONTENT,
      company: { ...EMPTY_BRAIN_CONTENT.company, name: "Acme", industry: "Marketing" },
      strategy: { ...EMPTY_BRAIN_CONTENT.strategy, secondaryGoals: ["Crecer", "Retener"] },
    };
    const stats = computeBrainProgress(content);
    expect(stats.filled).toBe(3);
    expect(stats.percent).toBe(Math.round((3 / stats.total) * 100));
  });
});

describe("chunkText", () => {
  it("devuelve un array vacío para texto vacío", () => {
    expect(chunkText("   ")).toEqual([]);
  });

  it("no fragmenta texto más corto que el tamaño de chunk", () => {
    const chunks = chunkText("Hola mundo", 800, 100);
    expect(chunks).toEqual(["Hola mundo"]);
  });

  it("fragmenta texto largo en múltiples chunks con solapamiento", () => {
    const text = "a".repeat(2000);
    const chunks = chunkText(text, 800, 100);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((c) => c.length <= 800)).toBe(true);
  });

  it("rechaza overlap mayor o igual al tamaño del chunk", () => {
    expect(() => chunkText("hola", 100, 100)).toThrow();
  });
});

describe("validateUploadedFile", () => {
  it("acepta .txt y .md dentro del límite de tamaño", () => {
    expect(validateUploadedFile({ fileName: "notas.txt", sizeBytes: 1024 })).toEqual({ ok: true });
    expect(validateUploadedFile({ fileName: "brief.md", sizeBytes: 1024 })).toEqual({ ok: true });
  });

  it("rechaza extensiones no permitidas", () => {
    const result = validateUploadedFile({ fileName: "malware.exe", sizeBytes: 100 });
    expect(result.ok).toBe(false);
  });

  it("rechaza archivos que superan el límite de tamaño", () => {
    const result = validateUploadedFile({ fileName: "grande.txt", sizeBytes: 10 * 1024 * 1024 });
    expect(result.ok).toBe(false);
  });

  it("rechaza archivos vacíos", () => {
    const result = validateUploadedFile({ fileName: "vacio.txt", sizeBytes: 0 });
    expect(result.ok).toBe(false);
  });
});
