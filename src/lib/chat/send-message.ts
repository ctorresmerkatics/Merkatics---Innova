import { withOrgContext } from "@/lib/db/tenant-context";
import { checkMessageRateLimit, acquireConcurrencySlot } from "@/lib/ai/rate-limit";
import { embedTexts } from "@/lib/ai/embedding-gateway";
import { retrieveRelevantChunks, type RetrievedChunk } from "@/lib/ai/retrieval";
import { buildSystemPrompt } from "@/lib/ai/prompt-builder";
import { streamChatCompletion } from "@/lib/ai/llm-gateway";
import { aiConfig } from "@/lib/ai/config";
import { prepareOutgoingMessage, persistAssistantMessage } from "./queries";

const MAX_HISTORY_MESSAGES = 10;
const INSUFFICIENT_CONTEXT_MESSAGE =
  "Todavía no hay suficiente información aprobada en el cerebro de este proyecto ni fuentes relevantes para responder con confianza. Aprueba el cerebro del proyecto o carga fuentes relacionadas para obtener mejores respuestas.";

export type SendMessageParams = {
  projectId: string;
  organizationId: string;
  actorId: string;
  conversationId: string;
  content: string;
  taskType?: "primary" | "economy";
  onDelta?: (text: string) => void;
  signal?: AbortSignal;
};

/**
 * Orquesta el envío completo de un mensaje: presupuesto/límite de tasa →
 * guardar mensaje de usuario → recuperación semántica (RAG) → construir el
 * prompt → transmitir la respuesta del gateway de IA → persistir el mensaje
 * final (completo, con error, o parcial si se canceló). Cada paso de base
 * de datos usa su propia transacción corta — nunca se mantiene una
 * transacción abierta durante la llamada de red al proveedor de IA.
 *
 * Usada tanto por el route handler de streaming (con onDelta/signal reales)
 * como directamente por las pruebas automatizadas (sin onDelta/signal, con
 * el proveedor simulado) para ejercer el flujo completo sin HTTP de por medio.
 */
export async function sendMessageFull(params: SendMessageParams) {
  checkMessageRateLimit(params.actorId);
  const release = acquireConcurrencySlot(params.actorId);

  try {
    const { conversation, project, organization, brainSummary, userMessage } = await withOrgContext(
      params.actorId,
      params.organizationId,
      (tx) => prepareOutgoingMessage(tx, params)
    );

    let retrievedChunks: RetrievedChunk[] = [];
    try {
      const embedded = await embedTexts([params.content], params.signal);
      retrievedChunks = await withOrgContext(params.actorId, params.organizationId, (tx) =>
        retrieveRelevantChunks(tx, {
          projectId: params.projectId,
          organizationId: params.organizationId,
          queryEmbedding: embedded.embeddings[0]!,
        })
      );
    } catch {
      // Si falla la recuperación (p. ej. el proveedor de embeddings no
      // responde), se continúa sin fuentes en vez de bloquear todo el chat
      // — el prompt ya deja explícito que no hay fragmentos disponibles.
      retrievedChunks = [];
    }

    const brainApproved = Boolean(brainSummary.approved);
    const hasEnoughContext = brainApproved || retrievedChunks.length > 0;

    if (!hasEnoughContext) {
      // El asistente no debe fingir que responde desde el cerebro cuando no
      // hay suficiente información: se devuelve un aviso honesto SIN llamar
      // al proveedor de IA (ni gastar tokens).
      params.onDelta?.(INSUFFICIENT_CONTEXT_MESSAGE);
      const assistantMessage = await withOrgContext(params.actorId, params.organizationId, (tx) =>
        persistAssistantMessage(tx, {
          projectId: params.projectId,
          organizationId: params.organizationId,
          actorId: params.actorId,
          conversationId: params.conversationId,
          content: INSUFFICIENT_CONTEXT_MESSAGE,
          status: "COMPLETE",
          model: null,
          tokensInput: null,
          tokensOutput: null,
          costUsd: null,
          citations: null,
        })
      );
      return { userMessage, assistantMessage };
    }

    const systemPrompt = buildSystemPrompt({
      assistant: {
        name: conversation.assistant.name,
        specialty: conversation.assistant.specialty,
        objective: conversation.assistant.objective,
        baseInstructions: conversation.assistant.baseInstructions,
        capabilities: conversation.assistant.capabilities,
        restrictions: conversation.assistant.restrictions,
      },
      organizationName: organization.name,
      projectName: project.name,
      brain: { approved: brainApproved, content: brainSummary.approved?.content ?? null },
      retrievedChunks: retrievedChunks.map((c) => ({
        sourceTitle: c.sourceTitle,
        chunkIndex: c.chunkIndex,
        content: c.content,
      })),
    });

    const history = conversation.messages
      .slice(-MAX_HISTORY_MESSAGES)
      .map((m) => ({ role: (m.role === "USER" ? "user" : "assistant") as "user" | "assistant", content: m.content }));

    let finalContent = "";
    let doneResult: { model: string; tokensInput: number; tokensOutput: number; estimatedCostUsd: number } | null = null;
    let status: "COMPLETE" | "ERROR" = "COMPLETE";
    let errorMessage: string | null = null;

    try {
      for await (const event of streamChatCompletion({
        taskType: params.taskType ?? "primary",
        systemPrompt,
        messages: [...history, { role: "user", content: params.content }],
        maxOutputTokens: aiConfig.AI_MAX_OUTPUT_TOKENS,
        signal: params.signal,
      })) {
        if (event.type === "delta") {
          finalContent += event.text;
          params.onDelta?.(event.text);
        } else {
          doneResult = event.result;
        }
      }
    } catch (err) {
      status = "ERROR";
      errorMessage = params.signal?.aborted
        ? "Generación cancelada por el usuario."
        : err instanceof Error
          ? err.message
          : "Error desconocido al generar la respuesta.";
    }

    const citations =
      retrievedChunks.length > 0
        ? retrievedChunks.map((c) => ({
            sourceId: c.sourceId,
            sourceTitle: c.sourceTitle,
            chunkIndex: c.chunkIndex,
            similarity: c.similarity,
          }))
        : null;

    const assistantMessage = await withOrgContext(params.actorId, params.organizationId, (tx) =>
      persistAssistantMessage(tx, {
        projectId: params.projectId,
        organizationId: params.organizationId,
        actorId: params.actorId,
        conversationId: params.conversationId,
        content: finalContent,
        status,
        errorMessage,
        model: doneResult?.model ?? null,
        tokensInput: doneResult?.tokensInput ?? null,
        tokensOutput: doneResult?.tokensOutput ?? null,
        costUsd: doneResult?.estimatedCostUsd ?? null,
        citations,
      })
    );

    return { userMessage, assistantMessage };
  } finally {
    release();
  }
}
