import type { Message, State } from "../types.js";

const GAP_HOURS = 8;

/** Mensagens que não carregam conhecimento: cumprimentos, agradecimentos, emojis. */
const SOCIAL =
  /^(oi+|ol[aá]|opa|e a[ií]|bom dia|boa tarde|boa noite|tudo bem\??|tudo [oó]timo|obrigad[oa]|muito obrigad[oa]|valeu|vlw|ok+|okay|blz|beleza|show|perfeito|certo|entendi|t[aá] bom|tmj|de nada|disponha|imagina|kk+|haha+|rs+|[\p{Extended_Pictographic}\s]+)[!.,\s]*$/iu;

export function isSocial(text: string): boolean {
  return SOCIAL.test(text.trim());
}

/** Quebra cada conversa em atendimentos (pausa > 8h = novo atendimento) e remove o papo social. */
export function segment(state: State): void {
  state.sessions = [];
  let dropped = 0;

  for (const conv of state.conversations) {
    let current: Message[] = [];
    const flush = () => {
      const useful = current.filter((m) => {
        const social = isSocial(m.text);
        if (social) dropped++;
        return !social;
      });
      if (useful.some((m) => m.role === "customer")) {
        state.sessions.push({
          id: `${conv.id}_s${state.sessions.filter((s) => s.conversationId === conv.id).length + 1}`,
          conversationId: conv.id,
          start: useful[0].ts,
          end: useful[useful.length - 1].ts,
          messages: useful,
        });
      }
      current = [];
    };

    for (const msg of conv.messages) {
      const last = current[current.length - 1];
      if (last && (Date.parse(msg.ts) - Date.parse(last.ts)) / 36e5 > GAP_HOURS) flush();
      current.push(msg);
    }
    flush();
  }

  state.stats.sessions = state.sessions.length;
  state.stats.socialDropped = dropped;
}
