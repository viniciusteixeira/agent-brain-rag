import type { RawItem, Session } from "../types.js";

export interface Provider {
  name: string;
  /** Extrai perguntas e respostas de um atendimento. */
  extract(session: Session): Promise<RawItem[]>;
  /** Vetores para agrupar perguntas parecidas. null = usar similaridade por palavras. */
  embed(texts: string[]): Promise<number[][] | null>;
}

export const CATEGORIES = ["preco", "entrega", "pagamento", "troca_devolucao", "produto", "horario", "agendamento", "documentos", "suporte", "outros"];

export const EXTRACT_PROMPT = `Você analisa um atendimento real (já anonimizado) entre CLIENTE e ATENDENTE de uma empresa.
Extraia o conhecimento reutilizável para treinar um agente de IA.

Regras:
- Cada item = uma dúvida do cliente que provavelmente outros clientes também terão.
- "question": reescreva a dúvida de forma genérica e clara (sem dados pessoais).
- "answer": a resposta que o ATENDENTE deu, reescrita de forma genérica e completa. Use SOMENTE o que o atendente disse. Nunca invente.
- Se o atendente não respondeu, respondeu "vou verificar" ou desviou: "answer": null.
- Ignore assuntos estritamente pessoais/únicos do cliente (ex: "cadê meu pedido 123").
- "category": uma de ${CATEGORIES.join(", ")}.
- "confidence": 0 a 1, o quanto a resposta é clara e reutilizável.

Responda APENAS com JSON: {"items":[{"question":"","answer":"","category":"","confidence":0.0}]}`;

export function transcript(session: Session): string {
  return session.messages.map((m) => `${m.role === "agent" ? "ATENDENTE" : "CLIENTE"}: ${m.text}`).join("\n");
}

/** LLM local via Ollama (padrão). */
export function ollamaProvider(opts: { model: string; embedModel: string; host: string }): Provider {
  return {
    name: `ollama:${opts.model}`,
    async extract(session) {
      const res = await fetch(`${opts.host}/api/chat`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model: opts.model,
          stream: false,
          format: "json",
          options: { temperature: 0 },
          messages: [
            { role: "system", content: EXTRACT_PROMPT },
            { role: "user", content: transcript(session) },
          ],
        }),
      });
      if (!res.ok) throw new Error(`Ollama respondeu ${res.status}: ${await res.text()}`);
      const data = (await res.json()) as { message: { content: string } };
      return parseItems(data.message.content, session);
    },
    async embed(texts) {
      const res = await fetch(`${opts.host}/api/embed`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model: opts.embedModel, input: texts }),
      });
      if (!res.ok) return null;
      return ((await res.json()) as { embeddings: number[][] }).embeddings;
    },
  };
}

export function parseItems(raw: string, session: Session): RawItem[] {
  try {
    const json = JSON.parse(raw) as { items?: Partial<RawItem>[] };
    return (json.items ?? [])
      .filter((i) => i.question)
      .map((i) => ({
        question: String(i.question).trim(),
        answer: i.answer ? String(i.answer).trim() : null,
        category: CATEGORIES.includes(String(i.category)) ? String(i.category) : "outros",
        confidence: Math.max(0, Math.min(1, Number(i.confidence ?? 0.5))),
        date: session.end,
        source: session.id,
      }));
  } catch {
    return [];
  }
}

/**
 * Sem LLM: pareia cada pergunta do cliente com a resposta seguinte do atendente.
 * Serve para demo, teste e máquinas sem GPU. Qualidade menor que o Ollama.
 */
export function heuristicProvider(): Provider {
  const DEFLECT = /\b(vou verificar|vou ver|j[aá] te (falo|retorno)|um momento|aguarde|n[aã]o sei|vou confirmar|verifico)\b/i;
  return {
    name: "heuristic",
    async extract(session) {
      const items: RawItem[] = [];
      const msgs = session.messages;
      for (let i = 0; i < msgs.length; i++) {
        const m = msgs[i];
        if (m.role !== "customer" || !/\?|\b(qual|quanto|como|quando|onde|tem|aceita|posso|vocês|voces)\b/i.test(m.text)) continue;
        const replies: string[] = [];
        for (let j = i + 1; j < msgs.length && msgs[j].role === "agent"; j++) replies.push(msgs[j].text);
        const answer = clean(replies.join(" ").trim());
        const question = clean(m.text.trim());
        if (question.replace(/[^\p{L}]/gu, "").length < 4) continue;
        const deflected = !answer || (DEFLECT.test(answer) && answer.length < 80);
        items.push({
          question,
          answer: deflected ? null : answer,
          category: guessCategory(m.text),
          confidence: deflected ? 0 : Math.min(0.9, 0.5 + answer.length / 400),
          date: session.end,
          source: session.id,
        });
      }
      return items;
    },
    async embed() {
      return null;
    },
  };
}

const GREETING = /^(oi+|ol[aá]|opa|bom dia|boa tarde|boa noite|tudo bem\??)[\s,!.]*(\[NOME\])?[\s,!.]*/i;
export function clean(t: string): string {
  const out = t.replace(GREETING, "").replace(/^(desculpe a demora[.!]?\s*)/i, "").trim();
  return out.charAt(0).toUpperCase() + out.slice(1);
}

export function guessCategory(text: string): string {
  const t = text.toLowerCase();
  if (/pre[cç]o|valor|quanto (custa|fica|é|e)|r\$/.test(t)) return "preco";
  if (/pix|cart[aã]o|parcel|boleto|pagamento|pagar/.test(t)) return "pagamento";
  if (/troca|devolu|devolver|reembolso/.test(t)) return "troca_devolucao";
  if (/entrega|frete|prazo|chega|envio|correio/.test(t)) return "entrega";
  if (/hor[aá]rio|abre|fecha|funciona/.test(t)) return "horario";
  if (/agendar|agenda|marcar|consulta|visita/.test(t)) return "agendamento";
  if (/document|contrato|procura[cç][aã]o|certid/.test(t)) return "documentos";
  if (/tamanho|cor|estoque|modelo|tecido|dispon/.test(t)) return "produto";
  return "outros";
}
