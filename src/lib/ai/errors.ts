export class AIProviderError extends Error {
  readonly retryable: boolean;

  constructor(message: string, retryable: boolean, cause?: unknown) {
    super(message, { cause });
    this.name = "AIProviderError";
    this.retryable = retryable;
  }
}

export class AITimeoutError extends AIProviderError {
  constructor() {
    super("La solicitud al proveedor de IA superó el tiempo límite.", true);
    this.name = "AITimeoutError";
  }
}

export class CircuitOpenError extends AIProviderError {
  constructor() {
    super("El proveedor de IA está temporalmente deshabilitado tras fallos repetidos. Intenta de nuevo en un momento.", false);
    this.name = "CircuitOpenError";
  }
}

export class BudgetExceededError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BudgetExceededError";
  }
}

export class RateLimitExceededError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RateLimitExceededError";
  }
}

export class ModelLevelOverrideNotAuthorizedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ModelLevelOverrideNotAuthorizedError";
  }
}
