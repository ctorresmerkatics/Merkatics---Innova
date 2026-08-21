import Anthropic from "@anthropic-ai/sdk";
import type { LLMProvider, ChatCompletionParams, ChatStreamEvent } from "../types";
import { aiConfig } from "../config";
import { estimateChatCostUsd } from "../cost";
import { AIProviderError } from "../errors";

let client: Anthropic | null = null;
function getClient(): Anthropic {
  if (!client) client = new Anthropic({ apiKey: aiConfig.ANTHROPIC_API_KEY });
  return client;
}

/**
 * Adaptador real de Anthropic. Modelo principal/económico e identificador de
 * API se leen de src/lib/ai/config.ts (nunca hardcodeados aquí) — ver
 * docs/AI_PROVIDERS.md para los valores verificados.
 */
export class AnthropicProvider implements LLMProvider {
  readonly name = "anthropic";

  async *streamChatCompletion(params: ChatCompletionParams): AsyncGenerator<ChatStreamEvent> {
    const model = params.taskType === "primary" ? aiConfig.AI_MODEL_PRIMARY : aiConfig.AI_MODEL_ECONOMY;
    const start = Date.now();

    let stream: ReturnType<Anthropic["messages"]["stream"]>;
    try {
      stream = getClient().messages.stream(
        {
          model,
          max_tokens: params.maxOutputTokens,
          system: params.systemPrompt,
          messages: params.messages.map((m) => ({ role: m.role, content: m.content })),
        },
        { signal: params.signal }
      );
    } catch (err) {
      throw toProviderError(err);
    }

    let content = "";
    try {
      for await (const event of stream) {
        if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
          content += event.delta.text;
          yield { type: "delta", text: event.delta.text };
        }
      }

      const finalMessage = await stream.finalMessage();
      const tokensInput = finalMessage.usage.input_tokens;
      const tokensOutput = finalMessage.usage.output_tokens;

      yield {
        type: "done",
        result: {
          content,
          model,
          tokensInput,
          tokensOutput,
          estimatedCostUsd: estimateChatCostUsd(model, tokensInput, tokensOutput),
          latencyMs: Date.now() - start,
          requestId: params.requestId,
        },
      };
    } catch (err) {
      throw toProviderError(err);
    }
  }
}

function toProviderError(err: unknown): AIProviderError {
  if (err instanceof Anthropic.APIError) {
    const retryable = err.status === 429 || (typeof err.status === "number" && err.status >= 500);
    return new AIProviderError(`Error del proveedor de IA (Anthropic, código ${err.status}).`, retryable, err);
  }
  if (err instanceof Error && err.name === "AbortError") {
    return new AIProviderError("Solicitud a Anthropic cancelada o agotó el tiempo límite.", false, err);
  }
  return new AIProviderError("Error de red al llamar a Anthropic.", true, err);
}
