import type { LLMProvider, ChatCompletionParams, ChatStreamEvent } from "../types";

const SIMULATED_RESPONSE =
  "Este asistente está preparado, pero la inteligencia artificial todavía no ha sido configurada.";

function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

/**
 * Proveedor de respaldo: nunca llama a ningún servicio externo. Simula
 * streaming (emite palabra por palabra) para que el resto del pipeline
 * (UI, persistencia de mensajes, cálculo de costo/tokens) se ejerza igual
 * que con el proveedor real, sin gastar nada. Es también el único proveedor
 * permitido en las pruebas automatizadas.
 */
export class SimulatedLLMProvider implements LLMProvider {
  readonly name = "simulated";

  async *streamChatCompletion(params: ChatCompletionParams): AsyncGenerator<ChatStreamEvent> {
    const words = SIMULATED_RESPONSE.split(" ");
    for (const word of words) {
      if (params.signal?.aborted) {
        throw Object.assign(new Error("Aborted"), { name: "AbortError" });
      }
      yield { type: "delta", text: word + " " };
      await new Promise((resolve) => setTimeout(resolve, 5));
    }

    const inputText = params.systemPrompt + params.messages.map((m) => m.content).join(" ");
    yield {
      type: "done",
      result: {
        content: SIMULATED_RESPONSE,
        model: `simulated-${params.taskType}`,
        tokensInput: estimateTokens(inputText),
        tokensOutput: estimateTokens(SIMULATED_RESPONSE),
        estimatedCostUsd: 0,
        latencyMs: 0,
        requestId: params.requestId,
      },
    };
  }
}
