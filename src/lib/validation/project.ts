import { z } from "zod";

export const createProjectSchema = z.object({
  name: z.string().trim().min(2, "El nombre debe tener al menos 2 caracteres").max(120),
  description: z.string().trim().max(2000).optional().or(z.literal("")),
});
