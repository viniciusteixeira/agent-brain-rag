export type Role = "customer" | "agent";

export interface Message {
  ts: string; // ISO
  role: Role;
  text: string;
}

export type Channel = "whatsapp" | "email" | "slack" | "doc";

export interface Conversation {
  id: string;
  source: string; // nome do arquivo de origem (sem dados pessoais)
  channel: Channel;
  messages: Message[];
}

export interface Session {
  id: string;
  conversationId: string;
  start: string;
  end: string;
  messages: Message[];
}

/** Item bruto extraído de um atendimento (antes de consolidar). */
export interface RawItem {
  question: string;
  answer: string | null; // null = cliente perguntou e ninguém respondeu direito
  category: string;
  confidence: number;
  date: string;
  source: string; // sessionId
}

export type ItemStatus = "pending" | "approved" | "edited" | "rejected";

export interface QAItem {
  id: string;
  question: string;
  variations: string[];
  answer: string;
  category: string;
  confidence: number;
  occurrences: number;
  firstSeen: string;
  lastSeen: string;
  sources: string[];
  stale: boolean;
  status: ItemStatus;
}

export interface Conflict {
  id: string;
  itemId: string;
  question: string;
  answers: { answer: string; date: string; source: string }[];
  resolved: boolean;
  resolution?: string;
}

export interface Gap {
  id: string;
  question: string;
  variations: string[];
  occurrences: number;
  lastSeen: string;
  sources: string[];
}

export interface Stats {
  files: number;
  conversations: number;
  messages: number;
  sessions: number;
  socialDropped: number;
  redactions: Record<string, number>;
  /** Totais por fonte, preenchidos no ingest. */
  bySource?: Partial<Record<Channel, { files: number; conversations: number; messages: number }>>;
}

export interface State {
  version: 1;
  createdAt: string;
  business: string;
  agentNames: string[];
  provider: string;
  /** Respostas dadas no ingest (para reprocessar pelo painel com as mesmas escolhas). */
  ingestOptions?: { agents: string[]; domain?: string; internalChannel?: string };
  stats: Stats;
  conversations: Conversation[];
  sessions: Session[];
  items: QAItem[];
  conflicts: Conflict[];
  gaps: Gap[];
  toneExamples: { question: string; answer: string }[];
}
