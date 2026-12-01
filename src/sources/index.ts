import type { SourceAdapter } from "./types.js";
import { whatsappAdapter } from "./whatsapp.js";
import { emailAdapter } from "./email.js";
import { slackAdapter } from "./slack.js";

/** Ordem importa: cada arquivo vai para a primeira fonte cujo detect() aceita. */
export const ADAPTERS: SourceAdapter[] = [whatsappAdapter, emailAdapter, slackAdapter];
