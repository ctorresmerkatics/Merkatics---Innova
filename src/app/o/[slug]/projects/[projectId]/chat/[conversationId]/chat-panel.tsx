"use client";

import { useState, useTransition } from "react";
import { sendMessageAction } from "./actions";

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
};

// Único componente cliente de todo el módulo de chat — el resto de las
// pantallas (catálogo, gestión de asistentes, listado de conversaciones)
// son server components, igual que el resto de la aplicación.
export function ChatPanel(props: {
  orgSlug: string;
  projectId: string;
  conversationId: string;
  canSend: boolean;
  isArchived: boolean;
  initialMessages: ChatMessage[];
}) {
  const [messages, setMessages] = useState<ChatMessage[]>(props.initialMessages);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const content = draft.trim();
    if (!content) return;

    setError(null);
    startTransition(async () => {
      const result = await sendMessageAction(props.orgSlug, props.projectId, props.conversationId, content);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setMessages((prev) => [...prev, result.userMessage as ChatMessage, result.assistantMessage as ChatMessage]);
      setDraft("");
    });
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "60vh", maxHeight: "700px" }}>
      <div style={{ flex: 1, overflowY: "auto", display: "flex", flexDirection: "column", gap: "0.75rem", padding: "0.5rem" }}>
        {messages.length === 0 && (
          <p style={{ color: "#6b7280", fontSize: "0.875rem" }}>
            Todavía no hay mensajes. Escribe algo para empezar.
          </p>
        )}
        {messages.map((message) => (
          <div
            key={message.id}
            className="card"
            style={{
              alignSelf: message.role === "USER" ? "flex-end" : "flex-start",
              background: message.role === "USER" ? "#111827" : "white",
              color: message.role === "USER" ? "white" : "inherit",
              maxWidth: "80%",
            }}
          >
            <div style={{ fontSize: "0.7rem", opacity: 0.7, marginBottom: "0.25rem" }}>
              {message.role === "USER" ? "Tú" : message.role === "ASSISTANT" ? "Asistente" : "Sistema"} · {new Date(message.createdAt).toLocaleTimeString("es-MX")}
            </div>
            {message.status === "ERROR" ? (
              <p className="error">{message.content || "Ocurrió un error al generar la respuesta."}</p>
            ) : (
              <p style={{ whiteSpace: "pre-wrap" }}>{message.content}</p>
            )}
            {message.role === "ASSISTANT" && (
              <div style={{ fontSize: "0.7rem", opacity: 0.6, marginTop: "0.4rem", display: "flex", gap: "0.75rem" }}>
                <span>Fuentes citadas: {message.citations ? "disponibles" : "aún no disponibles (sin proveedor de IA conectado)"}</span>
                <span>Tokens: {message.tokensInput != null ? `${message.tokensInput}/${message.tokensOutput}` : "no disponibles todavía"}</span>
              </div>
            )}
          </div>
        ))}
        {isPending && <p style={{ fontSize: "0.8rem", color: "#6b7280" }}>El asistente está respondiendo…</p>}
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
            disabled={isPending}
          />
          <button className="btn" type="submit" disabled={isPending || !draft.trim()}>
            Enviar
          </button>
        </form>
      ) : (
        <p style={{ fontSize: "0.8rem", color: "#6b7280" }}>Tu rol no permite enviar mensajes en este chat.</p>
      )}
    </div>
  );
}
