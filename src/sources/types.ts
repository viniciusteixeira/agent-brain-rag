import type { Channel } from "../types.js";

/** Um arquivo de texto encontrado na entrada (pasta, arquivo solto ou dentro de um .zip). */
export interface SourceFile {
  /** Caminho relativo à entrada, com "/" (ex.: "slack/geral/2026-01-02.json" ou "export.zip/users.json"). */
  name: string;
  content: string;
}

/** Mensagem como veio da fonte, ainda SEM anonimização. */
export interface RawMessage {
  ts: string; // ISO local, sem fuso (mesmo formato do WhatsApp)
  author: string;
  text: string;
  /** true/false quando a própria fonte sabe quem é atendente (domínio do e-mail, canal interno do Slack). */
  isAgent?: boolean;
}

/** Conversa bruta. O ingest comum anonimiza, define o papel e numera. */
export interface RawConversation {
  channel: Channel;
  /** Nome de origem para exibir. Passa pela anonimização no ingest. */
  source: string;
  messages: RawMessage[];
  /** Nomes de pessoas a remover do texto. Padrão: autores que não são atendentes. */
  people?: string[];
}

export interface AdapterOptions {
  /** Nomes (ou IDs/e-mails) do lado da empresa, vindos de --agent. */
  agents: string[];
  /** Domínio da empresa no e-mail (--domain empresa.com.br). */
  domain?: string;
  /** Canal do Slack cujos membros são atendentes (--internal-channel). */
  internalChannel?: string;
  /** Avisos para o usuário (ex.: canal interno não encontrado). */
  warn: (msg: string) => void;
}

export interface SourceAdapter {
  channel: Channel;
  label: string;
  /** Este arquivo pertence a esta fonte? */
  detect(file: SourceFile): boolean;
  /** Recebe TODOS os arquivos que esta fonte reconheceu (permite juntar threads entre arquivos). */
  parse(files: SourceFile[], opts: AdapterOptions): RawConversation[];
}
