"use client";

import { useRef, useState } from "react";
import { parseSSEStream } from "@/lib/chat/sse-client";
import { resolveModelLevel } from "@/lib/ai/task-policy";
import { OUTPUT_FORMAT_LABELS, type OutputFormat } from "@/lib/assistants/types";

type ContextMeta = {
  brainUsed: boolean;
  brainStatus: "approved" | "draft_only" | "none";
  brainVersionNumber: number | null;
  chunksRetrieved: number;
  modelLevel: "economy" | "primary" | null;
  modelLevelReason: string;
  outputFormat: OutputFormat;
  taskTypeName: string | null;
};

type Citation = {
  sourceId: string;
  sourceTitle: string;
  sourceType: "MANUAL" | "FILE";
  chunkIndex: number;
  similarity: number;
};

type ChatMessage = {
  id: string;
  role: string;
  content: string;
  status: string;
  createdAt: Date;
  model: string | null;
  tokensInput: number | null;
  tokensOutput: number | null;
  citations: unknown;
  contextMeta?: unknown;
};

type DoneEventData = {
  messageId?: string;
  status?: string;
  model?: string | null;
  tokensInput?: number | null;
  tokensOutput?: number | null;
  citations?: unknown;
  contextMeta?: unknown;
  errorMessage?: string | null;
};

type AssistantTaskType = { name: string; modelLevel: string; description: string };

function relevanceLabel(similarity: number): "alta" | "media" | "baja" {
  if (similarity >= 0.6) return "alta";
  if (similarity >= 0.35) return "media";
  return "baja";
}

const BRAIN_STATUS_LABELS: Record<ContextMeta["brainStatus"], string> = {
  approved: "Aprobado",
  draft_only: "Solo hay borrador (no aprobado)",
  none: "Sin cerebro todavía",
};

// Único componente cliente de todo el módulo de chat — el resto de las
// pantallas (catálogo, gestión de asistentes, listado de conversaciones)
// son server components, igual que el resto de la aplicación.
export function ChatPanel(props: {
  orgSlug: string;
  projectId: string;
  conversationId: string;
  canSend: boolean;
  canOverrideModelLevel: boolean;
  isArchived: boolean;
  initialMessages: ChatMessage[];
  assistant: {
    name: string;
    icon: string;
    taskTypes: AssistantTaskType[];
    outputFormats: string[];
    recommendedModel: string;
  };
}) {
  const [messages, setMessages] = useState<ChatMessage[]>(props.initialMessages);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isStreaming, setIsStreaming] = useState(false);
  const [streamingText, setStreamingText] = useState("");
  const [taskTypeName, setTaskTypeName] = useState<string>("");
  const [outputFormat, setOutputFormat] = useState<string>(props.assistant.outputFormats[0] ?? "free_text");
  const [modelLevelOverride, setModelLevelOverride] = useState<string>("");
  const abortControllerRef = useRef<AbortController | null>(null);

  const sourcesPath = `/o/${props.orgSlug}/projects/${props.projectId}/brain/sources`;

  // Vista previa del nivel de modelo que se usaría — la misma función pura
  // que usa el servidor (src/lib/ai/task-policy.ts), así que lo que se
  // muestra aquí siempre coincide con lo que realmente decidirá el backend
  // (que vuelve a resolverlo, nunca confía en este valor del cliente).
  let preview: { level: "economy" | "primary"; reason: string } | null = null;
  try {
    preview = resolveModelLevel({
      assistantDefaultLevel: props.assistant.recommendedModel as "economy" | "primary" | "mixed",
      assistantTaskTypes: props.assistant.taskTypes as Array<{ name: string; modelLevel: "economy" | "primary"; description: string }>,
      taskTypeName: taskTypeName || undefined,
      overrideLevel: modelLevelOverride ? (modelLevelOverride as "economy" | "primary") : undefined,
      overrideAuthorized: props.canOverrideModelLevel,
    });
  } catch {
    preview = null;
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const content = draft.trim();
    if (!content || isStreaming) return;

    setError(null);
    setDraft("");
    setMessages((prev) => [
      ...prev,
      {
        id: `local-user-${Date.now()}`,
        role: "USER",
        content,
        status: "COMPLETE",
        createdAt: new Date(),
        model: null,
        tokensInput: null,
        tokensOutput: null,
        citations: null,
      },
    ]);
    setStreamingText("");
    setIsStreaming(true);

    const controller = new AbortController();
    abortControllerRef.current = controller;

    let accumulated = "";
    let finalMeta: DoneEventData | null = null;
    let streamError: string | null = null;

    try {
      const response = await fetch(`/api/chat/${props.conversationId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orgSlug: props.orgSlug,
          projectId: props.projectId,
          content,
          taskTypeName: taskTypeName || undefined,
          outputFormat: outputFormat || undefined,
          modelLevelOverride: modelLevelOverride || undefined,
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error((await response.text()) || `Error ${response.status} del servidor.`);
      }

      for await (const evt of parseSSEStream(response)) {
        if (evt.event === "delta") {
          accumulated += (evt.data as { text: string }).text;
          setStreamingText(accumulated);
        } else if (evt.event === "done") {
          finalMeta = evt.data as DoneEventData;
        } else if (evt.event === "error") {
          streamError = (evt.data as { message: string }).message;
        }
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        streamError = "Generación cancelada.";
      } else {
        streamError = err instanceof Error ? err.message : "Error de red al contactar al asistente.";
      }
    }

    if (finalMeta) {
      setMessages((prev) => [
        ...prev,
        {
          id: finalMeta?.messageId ?? `local-assistant-${Date.now()}`,
          role: "ASSISTANT",
          content: accumulated,
          status: finalMeta?.status ?? "COMPLETE",
          createdAt: new Date(),
          model: finalMeta?.model ?? null,
          tokensInput: finalMeta?.tokensInput ?? null,
          tokensOutput: finalMeta?.tokensOutput ?? null,
          citations: finalMeta?.citations ?? null,
          contextMeta: finalMeta?.contextMeta ?? null,
        },
      ]);
      if (finalMeta.errorMessage) setError(finalMeta.errorMessage);
    } else if (accumulated) {
      // Se canceló o falló después de recibir texto parcial: se conserva lo
      // que ya se mostró en vez de descartarlo silenciosamente, aunque el
      // servidor sea la fuente de verdad (recargar la conversación mostrará
      // el mensaje parcial persistido con estado ERROR).
      setMessages((prev) => [
        ...prev,
        {
          id: `local-partial-${Date.now()}`,
          role: "ASSISTANT",
          content: accumulated,
          status: "ERROR",
          createdAt: new Date(),
          model: null,
          tokensInput: null,
          tokensOutput: null,
          citations: null,
        },
      ]);
    }

    if (streamError) setError(streamError);

    setIsStreaming(false);
    setStreamingText("");
    abortControllerRef.current = null;
  }

  function handleCancel() {
    abortControllerRef.current?.abort();
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "70vh", maxHeight: "800px" }}>
      {(props.assistant.taskTypes.length > 0 || props.assistant.outputFormats.length > 0) && (
        <div
          className="card"
          style={{ display: "flex", flexWrap: "wrap", gap: "0.75rem", alignItems: "flex-end", marginBottom: "0.5rem", fontSize: "0.8rem" }}
        >
          {props.assistant.taskTypes.length > 0 && (
            <label style={{ display: "flex", flexDirection: "column", gap: "0.2rem" }}>
              Tipo de tarea
              <select className="input" value={taskTypeName} onChange={(e) => setTaskTypeName(e.target.value)} disabled={isStreaming}>
                <option value="">Automático</option>
                {props.assistant.taskTypes.map((t) => (
                  <option key={t.name} value={t.name}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {props.assistant.outputFormats.length > 0 && (
            <label style={{ display: "flex", flexDirection: "column", gap: "0.2rem" }}>
              Formato de salida
              <select className="input" value={outputFormat} onChange={(e) => setOutputFormat(e.target.value)} disabled={isStreaming}>
                {props.assistant.outputFormats.map((f) => (
                  <option key={f} value={f}>
                    {OUTPUT_FORMAT_LABELS[f as OutputFormat] ?? f}
                  </option>
                ))}
              </select>
            </label>
          )}
          {props.canOverrideModelLevel && (
            <label style={{ display: "flex", flexDirection: "column", gap: "0.2rem" }}>
              Nivel de modelo (sobrescribir)
              <select className="input" value={modelLevelOverride} onChange={(e) => setModelLevelOverride(e.target.value)} disabled={isStreaming}>
                <option value="">Automático</option>
                <option value="economy">Forzar económico</option>
                <option value="primary">Forzar principal</option>
              </select>
            </label>
          )}
          {preview && (
            <span style={{ color: "#6b7280" }}>
              Se usará: <strong>{preview.level === "primary" ? "Principal" : "Económico"}</strong>
            </span>
          )}
        </div>
      )}

      <div style={{ flex: 1, overflowY: "auto", display: "flex", flexDirection: "column", gap: "0.75rem", padding: "0.5rem" }}>
        {messages.length === 0 && !isStreaming && (
          <p style={{ color: "#6b7280", fontSize: "0.875rem" }}>Todavía no hay mensajes. Escribe algo para empezar.</p>
        )}
        {messages.map((message) => (
          <MessageBubble key={message.id} message={message} sourcesPath={sourcesPath} />
        ))}
        {isStreaming && (
          <div className="card" style={{ alignSelf: "flex-start", maxWidth: "80%" }}>
            <div style={{ fontSize: "0.7rem", opacity: 0.7, marginBottom: "0.25rem" }}>Asistente · escribiendo…</div>
            <p style={{ whiteSpace: "pre-wrap" }}>{streamingText || "…"}</p>
          </div>
        )}
      </div>

      {error && <p className="error">{error}</p>}

      {props.isArchived ? (
        <p style={{ fontSize: "0.8rem", color: "#b45309" }}>
          Esta conversación está archivada. Reábrela desde el listado de conversaciones para seguir escribiendo.
        </p>
      ) : props.canSend ? (
        <form onSubmit={handleSubmit} style={{ display: "flex", gap: "0.5rem", marginTop: "0.5rem" }}>
          <input
            className="input"
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Escribe tu mensaje…"
            maxLength={8000}
            disabled={isStreaming}
          />
          {isStreaming ? (
            <button type="button" className="btn" style={{ background: "#b91c1c" }} onClick={handleCancel}>
              Cancelar
            </button>
          ) : (
            <button className="btn" type="submit" disabled={!draft.trim()}>
              Enviar
            </button>
          )}
        </form>
      ) : (
        <p style={{ fontSize: "0.8rem", color: "#6b7280" }}>Tu rol no permite enviar mensajes en este chat.</p>
      )}
    </div>
  );
}

function MessageBubble({ message, sourcesPath }: { message: ChatMessage; sourcesPath: string }) {
  const citationsList = Array.isArray(message.citations) ? (message.citations as Citation[]) : null;
  const meta =
    message.contextMeta && typeof message.contextMeta === "object" ? (message.contextMeta as ContextMeta) : null;

  return (
    <div
      className="card"
      style={{
        alignSelf: message.role === "USER" ? "flex-end" : "flex-start",
        background: message.role === "USER" ? "#111827" : "white",
        color: message.role === "USER" ? "white" : "inherit",
        maxWidth: "80%",
      }}
    >
      <div style={{ fontSize: "0.7rem", opacity: 0.7, marginBottom: "0.25rem" }}>
        {message.role === "USER" ? "Tú" : "Asistente"} · {new Date(message.createdAt).toLocaleTimeString("es-MX")}
      </div>
      {message.status === "ERROR" ? (
        <p className="error">{message.content || "Ocurrió un error al generar la respuesta."}</p>
      ) : (
        <p style={{ whiteSpace: "pre-wrap" }}>{message.content}</p>
      )}
      {message.role === "ASSISTANT" && (
        <div style={{ fontSize: "0.7rem", opacity: 0.75, marginTop: "0.5rem", borderTop: "1px solid rgba(0,0,0,0.08)", paddingTop: "0.4rem" }}>
          {meta && (
            <div style={{ marginBottom: "0.3rem" }}>
              Cerebro usado: <strong>{meta.brainUsed ? "Sí" : "No"}</strong> ({BRAIN_STATUS_LABELS[meta.brainStatus]}
              {meta.brainVersionNumber != null ? `, v${meta.brainVersionNumber}` : ""}) · Fragmentos recuperados:{" "}
              <strong>{meta.chunksRetrieved}</strong>
              <br />
              Nivel de modelo: <strong>{meta.modelLevel === "primary" ? "Principal" : meta.modelLevel === "economy" ? "Económico" : "N/D"}</strong>
              {meta.taskTypeName ? ` · Tarea: ${meta.taskTypeName}` : ""} · Formato: {OUTPUT_FORMAT_LABELS[meta.outputFormat] ?? meta.outputFormat}
            </div>
          )}
          {citationsList && citationsList.length > 0 ? (
            <div>
              Fuentes citadas:
              <ul style={{ margin: "0.25rem 0 0 1rem" }}>
                {citationsList.map((c, i) => (
                  <li key={i}>
                    &quot;{c.sourceTitle}&quot; ({c.sourceType === "FILE" ? "archivo" : "manual"}, fragmento {c.chunkIndex}, relevancia{" "}
                    {relevanceLabel(c.similarity)} · {(c.similarity * 100).toFixed(0)}%) —{" "}
                    <a href={sourcesPath}>ver fuente</a>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <span>Fuentes citadas: ninguna para este mensaje.</span>
          )}
          <div style={{ marginTop: "0.2rem" }}>
            {message.model ? `Modelo: ${message.model}` : "Modelo: no disponible"}
            {message.tokensInput != null && ` · Tokens: ${message.tokensInput}/${message.tokensOutput}`}
            {message.tokensInput == null && " · Tokens: no disponibles todavía"}
          </div>
        </div>
      )}
    </div>
  );
}
