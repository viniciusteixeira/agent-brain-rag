import { looksLikeWhatsApp, parseWhatsApp } from "../parsers/whatsapp.js";
import type { SourceAdapter } from "./types.js";

export const whatsappAdapter: SourceAdapter = {
  channel: "whatsapp",
  label: "WhatsApp",
  detect: (file) => file.name.toLowerCase().endsWith(".txt") && looksLikeWhatsApp(file.content),
  parse: (files) =>
    files.map((file) => ({
      channel: "whatsapp",
      // o nome do contato sai do nome do arquivo
      source: file.name.replace(/conversa do whatsapp com .*?\.txt/i, "chat.txt"),
      messages: parseWhatsApp(file.content),
    })),
};
