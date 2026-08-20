import { z } from "zod";

export const registerSchema = z.object({
  name: z.string().trim().min(1, "El nombre es obligatorio").max(120),
  email: z.string().trim().email("Correo inválido").max(200),
  password: z.string().min(8, "La contraseña debe tener al menos 8 caracteres").max(200),
});

export const loginSchema = z.object({
  email: z.string().trim().email("Correo inválido").max(200),
  password: z.string().min(1, "La contraseña es obligatoria").max(200),
});
