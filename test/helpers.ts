import { emptyState } from "../src/store.js";
import type { Message, State } from "../src/types.js";

type Turn = [role: "c" | "a", text: string];

/** Monta um State já segmentado: cada item de `sessions` vira um atendimento. */
export function stateWith(sessions: { date: string; turns: Turn[]; channel?: "whatsapp" | "email" | "slack" }[]): State {
  const state = emptyState();
  sessions.forEach((s, i) => {
    const convId = `conv_${i + 1}`;
    const messages: Message[] = s.turns.map(([r, text], k) => ({
      ts: `${s.date}T10:${String(k).padStart(2, "0")}:00`,
      role: r === "c" ? "customer" : "agent",
      text,
    }));
    state.conversations.push({ id: convId, source: `f${i}`, channel: s.channel ?? "whatsapp", messages });
    state.sessions.push({ id: `${convId}_s1`, conversationId: convId, start: messages[0].ts, end: messages.at(-1)!.ts, messages });
  });
  return state;
}
