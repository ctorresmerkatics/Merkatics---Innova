/**
 * Interfaz de proveedor de embeddings, desacoplada de cualquier proveedor
 * concreto (Voyage, OpenAI, etc.) a propósito — ver docs/ARCHITECTURE.md
 * sección 9 y docs/IMPLEMENTATION_PLAN.md.
 *
 * Fase 1 define esta interfaz y prepara los chunks (src/lib/brain/chunk.ts)
 * pero NO la invoca: no se agrega la columna `embedding` (pgvector) al
 * esquema porque su dimensión depende del proveedor que se apruebe, y no se
 * pide ninguna credencial real. Cuando se autorice un proveedor concreto,
 * se implementa una clase que satisfaga esta interfaz y se conecta al
 * pipeline de ingestión sin tener que cambiar el resto del código.
 */
export interface EmbeddingProvider {
  readonly name: string;
  readonly dimensions: number;
  generateEmbeddings(texts: string[]): Promise<number[][]>;
}

export class NoEmbeddingProviderConfiguredError extends Error {
  constructor() {
    super(
      "No hay un proveedor de embeddings autorizado todavía. Esto se habilita en una fase " +
        "posterior, una vez que se apruebe un proveedor concreto y se reciban sus credenciales " +
        "explícitamente del usuario."
    );
    this.name = "NoEmbeddingProviderConfiguredError";
  }
}

/**
 * Implementación nula: no llama a ningún servicio externo. Deja explícito,
 * en tiempo de ejecución, que intentar generar embeddings en esta fase es un
 * error de programación (no debería invocarse desde ningún flujo todavía).
 */
export class NullEmbeddingProvider implements EmbeddingProvider {
  readonly name = "none";
  readonly dimensions = 0;

  async generateEmbeddings(_texts: string[]): Promise<number[][]> {
    throw new NoEmbeddingProviderConfiguredError();
  }
}

export const embeddingProvider: EmbeddingProvider = new NullEmbeddingProvider();
