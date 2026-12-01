import type { State } from "./types.js";

/**
 * Nota do agente (0–100), em linguagem de dono de negócio:
 * - Cobertura (60): das dúvidas reais dos clientes, quantas têm resposta na base
 * - Consistência (20): respostas sem contradição (conflitos resolvidos)
 * - Revisão (20): quanto da base um humano já validou
 */
export function readiness(state: State) {
  const live = state.items.filter((i) => i.status !== "rejected");
  const totalDoubts = live.length + state.gaps.length;
  const coverage = totalDoubts ? live.length / totalDoubts : 0;
  const open = state.conflicts.filter((c) => !c.resolved).length;
  const consistency = live.length ? 1 - open / live.length : 0;
  const reviewed = live.length ? live.filter((i) => i.status === "approved" || i.status === "edited").length / live.length : 0;

  const score = Math.round(coverage * 60 + Math.max(0, consistency) * 20 + reviewed * 20);
  return { score, coverage, consistency, reviewed, openConflicts: open };
}
