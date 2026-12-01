/**
 * Anonimização LGPD — roda ANTES de qualquer outra etapa.
 * Nenhum dado pessoal chega ao LLM nem ao pack exportado.
 */
const RULES: { kind: string; label: string; re: RegExp }[] = [
  { kind: "email", label: "[EMAIL]", re: /[\w.+-]+@[\w-]+\.[\w.-]+/g },
  { kind: "cnpj", label: "[CNPJ]", re: /\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/g },
  { kind: "cpf", label: "[CPF]", re: /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b|\b\d{11}\b/g },
  { kind: "cartao", label: "[CARTAO]", re: /\b(?:\d{4}[ -]?){3}\d{4}\b/g },
  { kind: "telefone", label: "[TELEFONE]", re: /(?:\+?55\s?)?\(?\b\d{2}\)?\s?9?\d{4}[-\s]?\d{4}\b/g },
  { kind: "cep", label: "[CEP]", re: /\b\d{5}-\d{3}\b/g },
  { kind: "pix_chave", label: "[CHAVE_PIX]", re: /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi },
  { kind: "endereco", label: "[ENDERECO]", re: /\b(rua|r\.|avenida|av\.|alameda|travessa|estrada)\s+[^\n,]{2,40},?\s*(n[º°o.]?\s*)?\d{1,5}/gi },
];

export type RedactionCounter = Record<string, number>;

export function redactText(text: string, counter: RedactionCounter, extraNames: string[] = []): string {
  let out = text;
  for (const rule of RULES) {
    out = out.replace(rule.re, () => {
      counter[rule.kind] = (counter[rule.kind] ?? 0) + 1;
      return rule.label;
    });
  }
  // nomes conhecidos (contatos do export) que aparecem dentro do texto
  for (const name of extraNames) {
    for (const part of name.split(/\s+/).filter((p) => p.length >= 3)) {
      const re = new RegExp(`\\b${escapeRe(part)}\\b`, "gi");
      out = out.replace(re, () => {
        counter.nome = (counter.nome ?? 0) + 1;
        return "[NOME]";
      });
    }
  }
  return out;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
