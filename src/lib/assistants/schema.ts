import { z } from "zod";

const listField = z
  .string()
  .optional()
  .transform((v) =>
    (v ?? "")
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean)
  );

export const assistantFormSchema = z.object({
  name: z.string().trim().min(2, "El nombre debe tener al menos 2 caracteres").max(120),
  description: z.string().trim().min(1, "La descripción es obligatoria").max(500),
  specialty: z.string().trim().min(1, "La especialidad es obligatoria").max(200),
  objective: z.string().trim().min(1, "El objetivo es obligatorio").max(500),
  baseInstructions: z.string().trim().min(1, "Las instrucciones base son obligatorias").max(4000),
  capabilities: listField,
  restrictions: listField,
  icon: z.string().trim().min(1).max(8).optional().default("🤖"),
});

export type AssistantFormData = z.infer<typeof assistantFormSchema>;
