// Precios verificados el 2026-08-21 contra la documentación oficial de cada
// proveedor (ver docs/AI_PROVIDERS.md para las fuentes exactas). Si cambian,
// actualizar aquí Y allá. Un modelo sin precio conocido (p. ej. el
// proveedor simulado) cuesta $0 — no bloquea nada, simplemente no se cobra.
const CHAT_PRICING_USD_PER_MTOK: Record<string, { input: number; output: number }> = {
  "claude-sonnet-5": { input: 2, output: 10 },
  "claude-haiku-4-5-20251001": { input: 1, output: 5 },
  "claude-haiku-4-5": { input: 1, output: 5 },
};

const EMBEDDING_PRICING_USD_PER_MTOK: Record<string, number> = {
  "voyage-4": 0.06,
  "voyage-4-large": 0.12,
  "voyage-4-lite": 0.02,
};

export function estimateChatCostUsd(model: string, tokensInput: number, tokensOutput: number): number {
  const pricing = CHAT_PRICING_USD_PER_MTOK[model];
  if (!pricing) return 0;
  return (tokensInput / 1_000_000) * pricing.input + (tokensOutput / 1_000_000) * pricing.output;
}

export function estimateEmbeddingCostUsd(model: string, tokens: number): number {
  const pricePerMTok = EMBEDDING_PRICING_USD_PER_MTOK[model];
  if (!pricePerMTok) return 0;
  return (tokens / 1_000_000) * pricePerMTok;
}
