import { describe, it, expect } from "vitest";
import { withResilience } from "../src/lib/ai/resilience";
import { getLLMProvider } from "../src/lib/ai/llm-gateway";
import { estimateChatCostUsd, estimateEmbeddingCostUsd } from "../src/lib/ai/cost";
import { aiConfig, assertNotSimulatedInProduction } from "../src/lib/ai/config";
import { checkMessageRateLimit, acquireConcurrencySlot } from "../src/lib/ai/rate-limit";
import { RateLimitExceededError, CircuitOpenError, AIProviderError } from "../src/lib/ai/errors";
import type { LLMProvider, ChatCompletionParams, ChatStreamEvent } from "../src/lib/ai/types";

function fakeResult(requestId: string) {
  return {
    content: "ok",
    model: "fake-model",
    tokensInput: 10,
    tokensOutput: 5,
    estimatedCostUsd: 0,
    latencyMs: 1,
    requestId,
  };
}

async function collect(gen: AsyncGenerator<ChatStreamEvent>): Promise<ChatStreamEvent[]> {
  const events: ChatStreamEvent[] = [];
  for await (const e of gen) events.push(e);
  return events;
}

describe("selección de proveedor (AI_PROVIDER)", () => {
  it("usa el proveedor simulado por defecto en pruebas (tests/setup.ts fuerza AI_PROVIDER=simulated)", () => {
    expect(aiConfig.AI_PROVIDER).toBe("simulated");
    expect(getLLMProvider().name).toBe("simulated");
  });
});

describe("producción no puede arrancar en modo simulado sin que falle explícitamente", () => {
  it("lanza un error claro si AI_PROVIDER=simulated con NODE_ENV=production", () => {
    expect(() =>
      assertNotSimulatedInProduction({ AI_PROVIDER: "simulated", EMBEDDING_PROVIDER: "voyage" }, "production")
    ).toThrow(/AI_PROVIDER/);
  });

  it("lanza un error claro si EMBEDDING_PROVIDER=simulated con NODE_ENV=production", () => {
    expect(() =>
      assertNotSimulatedInProduction({ AI_PROVIDER: "anthropic", EMBEDDING_PROVIDER: "simulated" }, "production")
    ).toThrow(/EMBEDDING_PROVIDER/);
  });

  it("no lanza error en producción cuando ambos proveedores son reales", () => {
    expect(() =>
      assertNotSimulatedInProduction({ AI_PROVIDER: "anthropic", EMBEDDING_PROVIDER: "voyage" }, "production")
    ).not.toThrow();
  });

  it("no lanza error fuera de producción aunque los proveedores sean simulados (desarrollo/pruebas)", () => {
    expect(() =>
      assertNotSimulatedInProduction({ AI_PROVIDER: "simulated", EMBEDDING_PROVIDER: "simulated" }, "test")
    ).not.toThrow();
    expect(() =>
      assertNotSimulatedInProduction({ AI_PROVIDER: "simulated", EMBEDDING_PROVIDER: "simulated" }, undefined)
    ).not.toThrow();
  });

  it("no lanza error durante `next build` (PHASE_PRODUCTION_BUILD) aunque NODE_ENV=production, porque compilar no es desplegar", () => {
    expect(() =>
      assertNotSimulatedInProduction(
        { AI_PROVIDER: "simulated", EMBEDDING_PROVIDER: "simulated" },
        "production",
        "phase-production-build"
      )
    ).not.toThrow();
  });

  it("sí lanza error en el arranque real del servidor en producción (fuera de PHASE_PRODUCTION_BUILD)", () => {
    expect(() =>
      assertNotSimulatedInProduction(
        { AI_PROVIDER: "simulated", EMBEDDING_PROVIDER: "voyage" },
        "production",
        "phase-production-server"
      )
    ).toThrow(/AI_PROVIDER/);
  });
});

describe("resiliencia: reintentos", () => {
  it("reintenta un fallo transitorio ANTES de emitir contenido, y termina en éxito", async () => {
    let attempts = 0;
    const flaky: LLMProvider = {
      name: "flaky",
      async *streamChatCompletion(params: ChatCompletionParams): AsyncGenerator<ChatStreamEvent> {
        attempts += 1;
        if (attempts < 2) throw new AIProviderError("fallo transitorio", true);
        yield { type: "delta", text: "hola" };
        yield { type: "done", result: fakeResult(params.requestId) };
      },
    };

    const events = await collect(
      withResilience(flaky).streamChatCompletion({
        requestId: "r1",
        taskType: "primary",
        systemPrompt: "s",
        messages: [{ role: "user", content: "hola" }],
        maxOutputTokens: 100,
      })
    );

    expect(attempts).toBe(2);
    expect(events.find((e) => e.type === "done")).toBeTruthy();
  });

  it("NO reintenta un fallo no transitorio (retryable=false)", async () => {
    let attempts = 0;
    const broken: LLMProvider = {
      name: "broken",
      async *streamChatCompletion(): AsyncGenerator<ChatStreamEvent> {
        attempts += 1;
        throw new AIProviderError("credenciales inválidas", false);
      },
    };

    await expect(
      collect(
        withResilience(broken).streamChatCompletion({
          requestId: "r2",
          taskType: "primary",
          systemPrompt: "s",
          messages: [],
          maxOutputTokens: 100,
        })
      )
    ).rejects.toThrow();
    expect(attempts).toBe(1);
  });

  it("NO reintenta si ya se emitió contenido en el intento (evita duplicar texto)", async () => {
    let attempts = 0;
    const partial: LLMProvider = {
      name: "partial",
      async *streamChatCompletion(): AsyncGenerator<ChatStreamEvent> {
        attempts += 1;
        yield { type: "delta", text: "hola parcial" };
        throw new AIProviderError("se cortó a mitad de la respuesta", true);
      },
    };

    await expect(
      collect(
        withResilience(partial).streamChatCompletion({
          requestId: "r3",
          taskType: "primary",
          systemPrompt: "s",
          messages: [],
          maxOutputTokens: 100,
        })
      )
    ).rejects.toThrow();
    expect(attempts).toBe(1);
  });

  it("respeta la cancelación (AbortSignal) sin reintentar", async () => {
    const controller = new AbortController();
    controller.abort();

    let attempts = 0;
    const provider: LLMProvider = {
      name: "cancellable",
      async *streamChatCompletion(params: ChatCompletionParams): AsyncGenerator<ChatStreamEvent> {
        attempts += 1;
        // La señal ya llega abortada (withTimeout la propaga sincrónicamente
        // cuando la externa ya estaba abortada) — un proveedor real
        // reaccionaría igual de inmediato en vez de colgarse.
        if (params.signal?.aborted) throw new Error("Aborted");
        await new Promise(() => {});
        yield { type: "delta", text: "no debería llegar aquí" };
      },
    };

    await expect(
      collect(
        withResilience(provider).streamChatCompletion({
          requestId: "r4",
          taskType: "primary",
          systemPrompt: "s",
          messages: [],
          maxOutputTokens: 100,
          signal: controller.signal,
        })
      )
    ).rejects.toThrow();
    expect(attempts).toBeLessThanOrEqual(1);
  });

  it("abre el circuito tras fallos consecutivos y bloquea intentos posteriores sin llamar al proveedor", async () => {
    let calls = 0;
    const alwaysFails: LLMProvider = {
      name: "always-fails",
      async *streamChatCompletion(): AsyncGenerator<ChatStreamEvent> {
        calls += 1;
        throw new AIProviderError("fallo persistente", false);
      },
    };

    const resilient = withResilience(alwaysFails);
    for (let i = 0; i < 3; i++) {
      await expect(collect(resilient.streamChatCompletion({
        requestId: `c${i}`,
        taskType: "primary",
        systemPrompt: "s",
        messages: [],
        maxOutputTokens: 100,
      }))).rejects.toThrow();
    }

    const callsBeforeOpen = calls;
    await expect(
      collect(
        resilient.streamChatCompletion({
          requestId: "c-open",
          taskType: "primary",
          systemPrompt: "s",
          messages: [],
          maxOutputTokens: 100,
        })
      )
    ).rejects.toThrow(CircuitOpenError);
    // El circuito abierto no debe haber llamado de nuevo al proveedor.
    expect(calls).toBe(callsBeforeOpen);
  });
});

describe("costo estimado y selección de modelo principal/económico", () => {
  it("el modelo principal y el económico están configurados y son distintos", () => {
    expect(aiConfig.AI_MODEL_PRIMARY).not.toBe(aiConfig.AI_MODEL_ECONOMY);
  });

  it("calcula costos distintos para el modelo principal y el económico con los mismos tokens", () => {
    const primaryCost = estimateChatCostUsd(aiConfig.AI_MODEL_PRIMARY, 1_000_000, 1_000_000);
    const economyCost = estimateChatCostUsd(aiConfig.AI_MODEL_ECONOMY, 1_000_000, 1_000_000);
    expect(primaryCost).toBeGreaterThan(0);
    expect(economyCost).toBeGreaterThan(0);
    expect(primaryCost).toBeGreaterThan(economyCost);
  });

  it("un modelo desconocido (p. ej. el simulado) cuesta $0, no bloquea nada", () => {
    expect(estimateChatCostUsd("simulated-primary", 1000, 1000)).toBe(0);
    expect(estimateEmbeddingCostUsd("simulated-embedding", 1000)).toBe(0);
  });
});

describe("límite de mensajes por minuto y concurrencia", () => {
  it("bloquea tras superar AI_RATE_LIMIT_PER_MINUTE mensajes en la ventana", () => {
    const userId = `rate-test-${Date.now()}`;
    for (let i = 0; i < aiConfig.AI_RATE_LIMIT_PER_MINUTE; i++) {
      expect(() => checkMessageRateLimit(userId)).not.toThrow();
    }
    expect(() => checkMessageRateLimit(userId)).toThrow(RateLimitExceededError);
  });

  it("bloquea una segunda solicitud concurrente del mismo usuario hasta liberar la primera", () => {
    const userId = `concurrency-test-${Date.now()}`;
    const release = acquireConcurrencySlot(userId);
    expect(() => acquireConcurrencySlot(userId)).toThrow(RateLimitExceededError);
    release();
    expect(() => acquireConcurrencySlot(userId)).not.toThrow();
  });
});
