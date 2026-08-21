import { z } from "zod";
import { OUTPUT_FORMATS } from "@/lib/assistants/types";

export const createConversationSchema = z.object({
  assistantId: z.string().trim().min(1, "Selecciona un asistente"),
  title: z.string().trim().min(1, "El título es obligatorio").max(200),
});

export const sendMessageSchema = z.object({
  content: z.string().trim().min(1, "El mensaje no puede estar vacío").max(8000),
  taskTypeName: z.string().trim().min(1).max(200).optional(),
  outputFormat: z.enum(OUTPUT_FORMATS).optional(),
  modelLevelOverride: z.enum(["economy", "primary"]).optional(),
});
