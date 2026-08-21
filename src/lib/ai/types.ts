export type ChatRole = "user" | "assistant";

export type ChatTurn = { role: ChatRole; content: string };

export type TaskType = "primary" | "economy";

export type ChatCompletionParams = {
  requestId: string;
  taskType: TaskType;
  systemPrompt: string;
  messages: ChatTurn[];
  maxOutputTokens: number;
  signal?: AbortSignal;
};

export type ChatCompletionResult = {
  content: string;
  model: string;
  tokensInput: number;
  tokensOutput: number;
  estimatedCostUsd: number;
  latencyMs: number;
  requestId: string;
};

export type ChatStreamEvent = { type: "delta"; text: string } | { type: "done"; result: ChatCompletionResult };

export interface LLMProvider {
  readonly name: string;
  streamChatCompletion(params: ChatCompletionParams): AsyncGenerator<ChatStreamEvent>;
}

export type EmbedParams = { texts: string[]; signal?: AbortSignal };

export type EmbedResult = {
  embeddings: number[][];
  model: string;
  dimensions: number;
  tokensUsed: number;
};

export interface EmbeddingProvider {
  readonly name: string;
  readonly dimensions: number;
  embed(params: EmbedParams): Promise<EmbedResult>;
}
