# Proveedores de IA — modelos verificados

Este documento registra los identificadores de modelo, dimensiones y precios exactos verificados contra la documentación **oficial** de cada proveedor, con fecha de verificación. Se actualiza cada vez que se cambia de modelo/proveedor o cuando se re-verifica antes de un cambio importante (los proveedores actualizan precios y catálogos de modelos con frecuencia).

**Regla del código:** ningún nombre de modelo se escribe directamente en la lógica de negocio — todos se leen de variables de entorno (`AI_MODEL_PRIMARY`, `AI_MODEL_ECONOMY`, `EMBEDDING_MODEL`) a través de `src/lib/ai/config.ts`. Esta tabla es la referencia humana; el valor que realmente usa el código en runtime es el que esté configurado en `.env`.

## Modelo de conversación principal

- **Proveedor:** Anthropic
- **Modelo:** Claude Sonnet 5
- **Identificador de API:** `claude-sonnet-5`
- **Precio:** $2 / MTok de entrada, $10 / MTok de salida
- **Ventana de contexto:** 1,000,000 tokens
- **Salida máxima:** 128,000 tokens
- **Verificado el:** 2026-08-21
- **Fuente:** [platform.claude.com/docs/en/about-claude/models/overview](https://platform.claude.com/docs/en/about-claude/models/overview)

## Modelo de conversación económico

- **Proveedor:** Anthropic
- **Modelo:** Claude Haiku 4.5
- **Identificador de API:** `claude-haiku-4-5-20251001` (alias vigente: `claude-haiku-4-5`)
- **Precio:** $1 / MTok de entrada, $5 / MTok de salida
- **Ventana de contexto:** 200,000 tokens
- **Salida máxima:** 64,000 tokens
- **Verificado el:** 2026-08-21
- **Fuente:** [platform.claude.com/docs/en/about-claude/models/overview](https://platform.claude.com/docs/en/about-claude/models/overview)

## Modelo de embeddings

- **Proveedor:** Voyage AI
- **Modelo:** `voyage-4`
- **Precio:** $0.06 / MTok (200 millones de tokens gratis por cuenta antes de cobrar)
- **Dimensión del vector:** 1024 (valor por defecto del modelo; también admite 256/512/2048, pero se fija 1024 para esta implementación — ver nota de reprocesamiento abajo)
- **Longitud máxima de contexto por fragmento:** 32,000 tokens (muy por encima del tamaño de chunk usado, ~800 caracteres)
- **Verificado el:** 2026-08-21
- **Fuentes:** [docs.voyageai.com/docs/embeddings](https://docs.voyageai.com/docs/embeddings), [docs.voyageai.com/docs/pricing](https://docs.voyageai.com/docs/pricing)
- **Nota:** el modelo anterior `voyage-3` fue reemplazado por la serie `voyage-4` (confirmado en la documentación oficial); no usar `voyage-3` en configuraciones nuevas.
- **Nota sobre SDK:** Voyage AI no publica un SDK oficial de Node.js/TypeScript — se llama a `https://api.voyageai.com/v1/embeddings` directamente vía `fetch` (ver `src/lib/ai/providers/voyage.ts`).

## Base vectorial

- **PostgreSQL + pgvector.** Esta instalación local (PostgreSQL 16 vía winget) no incluye pgvector y no existe un binario oficial para Windows — se compiló desde el código fuente oficial (`pgvector/pgvector`, instrucciones de Windows del propio repo, `nmake` con Visual Studio Build Tools). Ver `docs/IMPLEMENTATION_PLAN.md` (Fase 2.3) para el detalle de esta decisión, confirmada contigo antes de instalar Build Tools.
- Columna `brain_source_chunks.embedding` de tipo `vector(1024)`, con índice HNSW (`vector_cosine_ops`) para búsqueda por similitud de coseno.

## Cambiar de proveedor o de modelo

1. Implementar (o ya existe) una clase que satisfaga la interfaz `LLMProvider` / `EmbeddingProvider` en `src/lib/ai/providers/`.
2. Cambiar `AI_PROVIDER` / `EMBEDDING_PROVIDER` y los identificadores de modelo en `.env` — no requiere cambios de código de negocio.
3. **Excepción importante:** cambiar de proveedor/modelo de **embeddings** con una dimensión de vector distinta a 1024 no es solo config — requiere una migración de la columna `embedding` y **reprocesar** (regenerar) los embeddings de todos los `brain_source_chunks` existentes, porque vectores de proveedores/dimensiones distintas no son comparables entre sí. Hay una acción explícita de "Reprocesar con modelo actual" para esto (ver Fase 2.3 en `docs/IMPLEMENTATION_PLAN.md`) — nunca ocurre automáticamente.
