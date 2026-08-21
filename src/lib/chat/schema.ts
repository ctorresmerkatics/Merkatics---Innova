import { z } from "zod";

export const createConversationSchema = z.object({
  assistantId: z.string().trim().min(1, "Selecciona un asistente"),
  title: z.string().trim().min(1, "El título es obligatorio").max(200),
});

export const sendMessageSchema = z.object({
  content: z.string().trim().min(1, "El mensaje no puede estar vacío").max(8000),
});
