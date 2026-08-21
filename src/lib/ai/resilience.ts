import type { LLMProvider, ChatCompletionParams, ChatStreamEvent } from "./types";
import { AIProviderError, AITimeoutError, CircuitOpenError } from "./errors";

const REQUEST_TIMEOUT_MS = 30_000;
const MAX_ATTEMPTS = 3;
const RETRY_BASE_DELAY_MS = 500;
const CIRCUIT_FAILURE_THRESHOLD = 3;
const CIRCUIT_COOLDOWN_MS = 30_000;

class CircuitBreaker {
  private consecutiveFailures = 0;
  private openedAt: number | null = null;

  canAttempt(): boolean {
    if (this.openedAt === null) return true;
    if (Date.now() - this.openedAt > CIRCUIT_COOLDOWN_MS) {
      this.openedAt = null; // se permite un intento de prueba (medio-abierto)
      return true;
    }
    return false;
  }

  recordSuccess(): void {
    this.consecutiveFailures = 0;
    this.openedAt = null;
  }

  recordFailure(): void {
    this.consecutiveFailures += 1;
    if (this.consecutiveFailures >= CIRCUIT_FAILURE_THRESHOLD) this.openedAt = Date.now();
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function withTimeout(outerSignal: AbortSignal | undefined, ms: number) {
  const controller = new AbortController();

  // Si la señal externa YA estaba abortada al entrar, `addEventListener`
  // nunca dispara (el evento "abort" solo ocurre una vez, en el momento en
  // que se aborta) — hay que revisar `.aborted` explícitamente primero.
  if (outerSignal?.aborted) {
    controller.abort(outerSignal.reason);
    return { signal: controller.signal, cancel: () => {} };
  }

  const onAbort = () => controller.abort(outerSignal?.reason);
  outerSignal?.addEventListener("abort", onAbort);
  const timer = setTimeout(() => controller.abort(new AITimeoutError()), ms);
  return {
    signal: controller.signal,
    cancel: () => {
      clearTimeout(timer);
      outerSignal?.removeEventListener("abort", onAbort);
    },
  };
}

function isRetryable(err: unknown): boolean {
  if (err instanceof AIProviderError) return err.retryable;
  return true; // errores desconocidos/de red: se asumen transitorios, con límite de intentos igual
}

function normalizeError(err: unknown): AIProviderError {
  if (err instanceof AIProviderError) return err;
  if (err instanceof Error && err.name === "AbortError") return new AITimeoutError();
  return new AIProviderError(err instanceof Error ? err.message : "Error desconocido del proveedor de IA", false, err);
}

/**
 * Envuelve cualquier LLMProvider con timeout, reintentos limitados y un
 * circuit breaker — el mismo wrapper sirve tanto para el proveedor real
 * (Anthropic) como para el simulado, así la lógica de resiliencia no se
 * duplica por proveedor.
 *
 * Importante sobre streaming + reintentos: si ya se emitió al menos un
 * fragmento de texto (`delta`) en el intento actual, un fallo posterior NO
 * se reintenta — reintentar duplicaría contenido ya mostrado al usuario. El
 * mensaje parcial que ya se generó queda a cargo del llamador (se persiste
 * con estado ERROR, nunca se descarta silenciosamente).
 */
export function withResilience(provider: LLMProvider): LLMProvider {
  const breaker = new CircuitBreaker();

  return {
    name: provider.name,
    async *streamChatCompletion(params: ChatCompletionParams): AsyncGenerator<ChatStreamEvent> {
      if (!breaker.canAttempt()) throw new CircuitOpenError();

      let lastError: unknown;
      for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        const { signal, cancel } = withTimeout(params.signal, REQUEST_TIMEOUT_MS);
        let yieldedAnyDelta = false;
        try {
          for await (const event of provider.streamChatCompletion({ ...params, signal })) {
            if (event.type === "delta") yieldedAnyDelta = true;
            yield event;
            if (event.type === "done") {
              breaker.recordSuccess();
              cancel();
              return;
            }
          }
          cancel();
          return;
        } catch (err) {
          cancel();
          breaker.recordFailure();
          const retryable = isRetryable(err);
          const isLastAttempt = attempt === MAX_ATTEMPTS;
          if (yieldedAnyDelta || !retryable || isLastAttempt || params.signal?.aborted) {
            throw normalizeError(err);
          }
          lastError = err;
          await sleep(RETRY_BASE_DELAY_MS * attempt);
        }
      }
      throw normalizeError(lastError);
    },
  };
}
