import { aiConfig } from "./config";
import { RateLimitExceededError } from "./errors";

// En memoria de proceso: suficiente para un único servidor de desarrollo.
// Se reinicia con cada reinicio del servidor — limitación conocida,
// documentada para cuando esto se despliegue a más de una instancia
// (necesitaría un almacén compartido, p. ej. Redis, en una fase posterior).
const MAX_CONCURRENT_PER_USER = 1;
const MAX_CONCURRENT_GLOBAL = 10;
const WINDOW_MS = 60_000;

const requestTimestamps = new Map<string, number[]>();
const activePerUser = new Map<string, number>();
let activeGlobal = 0;

export function checkMessageRateLimit(userId: string): void {
  const now = Date.now();
  const timestamps = (requestTimestamps.get(userId) ?? []).filter((t) => now - t < WINDOW_MS);
  if (timestamps.length >= aiConfig.AI_RATE_LIMIT_PER_MINUTE) {
    throw new RateLimitExceededError(
      `Enviaste demasiados mensajes en poco tiempo (límite: ${aiConfig.AI_RATE_LIMIT_PER_MINUTE} por minuto). Espera un momento antes de volver a intentar.`
    );
  }
  timestamps.push(now);
  requestTimestamps.set(userId, timestamps);
}

/** Devuelve una función de liberación que debe llamarse cuando termine la solicitud (éxito, error o cancelación). */
export function acquireConcurrencySlot(userId: string): () => void {
  if (activeGlobal >= MAX_CONCURRENT_GLOBAL) {
    throw new RateLimitExceededError("El servidor tiene demasiadas solicitudes de IA en curso. Intenta de nuevo en unos segundos.");
  }
  const current = activePerUser.get(userId) ?? 0;
  if (current >= MAX_CONCURRENT_PER_USER) {
    throw new RateLimitExceededError("Ya tienes una solicitud en curso en otra conversación. Espera a que termine.");
  }

  activePerUser.set(userId, current + 1);
  activeGlobal += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const n = (activePerUser.get(userId) ?? 1) - 1;
    if (n <= 0) activePerUser.delete(userId);
    else activePerUser.set(userId, n);
    activeGlobal = Math.max(0, activeGlobal - 1);
  };
}
