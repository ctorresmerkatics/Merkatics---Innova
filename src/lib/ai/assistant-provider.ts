/**
 * Interfaz de proveedor de respuestas de asistente, desacoplada de
 * cualquier proveedor de IA concreto — mismo principio que
 * src/lib/ai/embedding-provider.ts. La acción de enviar un mensaje
 * (src/lib/chat/queries.ts) SOLO conoce esta interfaz; nunca hay texto de
 * respuesta escrito directamente en un componente visual.
 *
 * Fase 2.1 usa `SimulatedAssistantProvider`, que no llama a ningún servicio
 * externo. Se reemplaza por una implementación real en Fase 2.3, una vez
 * aprobado un proveedor de IA y con sus credenciales.
 */
export type AssistantProviderInput = {
  assistant: { name: string; baseInstructions: string };
  conversationHistory: Array<{ role: "USER" | "ASSISTANT" | "SYSTEM"; content: string }>;
  userMessage: string;
};

export type AssistantProviderResult = {
  content: string;
  status: "COMPLETE" | "ERROR";
  errorMessage?: string;
  model: string | null;
  tokensInput: number | null;
  tokensOutput: number | null;
  citations: unknown | null;
};

export interface AssistantProvider {
  readonly name: string;
  respond(input: AssistantProviderInput): Promise<AssistantProviderResult>;
}

export class SimulatedAssistantProvider implements AssistantProvider {
  readonly name = "simulated";

  async respond(_input: AssistantProviderInput): Promise<AssistantProviderResult> {
    return {
      content: "Este asistente está preparado, pero la inteligencia artificial todavía no ha sido configurada.",
      status: "COMPLETE",
      model: null,
      tokensInput: null,
      tokensOutput: null,
      citations: null,
    };
  }
}

export const assistantProvider: AssistantProvider = new SimulatedAssistantProvider();
