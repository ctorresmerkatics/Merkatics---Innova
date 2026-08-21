import type { BrainContent } from "./schema";

export type ProgressStats = { filled: number; total: number; percent: number };

function isFilled(value: string | string[]): boolean {
  return Array.isArray(value) ? value.length > 0 : value.trim().length > 0;
}

/**
 * Cuenta cuántos campos (escalares o de lista) tienen contenido, sobre el
 * total de campos definidos en el schema. Cada campo — sea texto o lista —
 * cuenta como una sola unidad, sin ponderar por sección.
 */
export function computeBrainProgress(content: BrainContent): ProgressStats {
  const sections = Object.values(content) as Record<string, string | string[]>[];
  let filled = 0;
  let total = 0;

  for (const section of sections) {
    for (const value of Object.values(section)) {
      total += 1;
      if (isFilled(value)) filled += 1;
    }
  }

  const percent = total === 0 ? 0 : Math.round((filled / total) * 100);
  return { filled, total, percent };
}
