export type SSEEvent = { event: string; data: unknown };

/**
 * Parser mínimo de Server-Sent Events sobre el body de un fetch(), para
 * consumir el streaming de src/app/api/chat/[conversationId]/route.ts desde
 * el navegador (no se usa EventSource porque no soporta POST).
 */
export async function* parseSSEStream(response: Response): AsyncGenerator<SSEEvent> {
  if (!response.body) return;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let separatorIndex: number;
    while ((separatorIndex = buffer.indexOf("\n\n")) !== -1) {
      const rawEvent = buffer.slice(0, separatorIndex);
      buffer = buffer.slice(separatorIndex + 2);

      let eventName = "message";
      let dataLine = "";
      for (const line of rawEvent.split("\n")) {
        if (line.startsWith("event:")) eventName = line.slice(6).trim();
        else if (line.startsWith("data:")) dataLine += line.slice(5).trim();
      }
      if (!dataLine) continue;
      try {
        yield { event: eventName, data: JSON.parse(dataLine) };
      } catch {
        // línea malformada: se ignora en vez de romper todo el stream
      }
    }
  }
}
