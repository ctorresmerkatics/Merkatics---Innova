import { randomUUID } from "node:crypto";
import { aiConfig } from "./config";
import { withResilience } from "./resilience";
import { AnthropicProvider } from "./providers/anthropic";
import { SimulatedLLMProvider } from "./providers/simulated-llm";
import type { LLMProvider, ChatTurn, TaskType, ChatStreamEvent } from "./types";

function buildRawProvider(): LLMProvider {
  if (aiConfig.AI_PROVIDER === "anthropic") return new AnthropicProvider();
  return new SimulatedLLMProvider();
}

let cachedProvider: LLMProvider | null = null;

/** Selección de proveedor mediante AI_PROVIDER — nunca se instancia un proveedor concreto fuera de aquí. */
export function getLLMProvider(): LLMProvider {
  if (!cachedProvider) cachedProvider = withResilience(buildRawProvider());
  return cachedProvider;
}

export function streamChatCompletion(params: {
  taskType: TaskType;
  systemPrompt: string;
  messages: ChatTurn[];
  maxOutputTokens: number;
  signal?: AbortSignal;
}): AsyncGenerator<ChatStreamEvent> {
  const requestId = randomUUID();
  return getLLMProvider().streamChatCompletion({ ...params, requestId });
}
