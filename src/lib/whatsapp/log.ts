import type { WhatsappDriver } from "./types";

/**
 * Development driver: prints instead of sending. env() refuses it in production,
 * so a misconfigured server can never silently drop customer messages.
 */
export const logDriver: WhatsappDriver = {
  name: "log",
  async sendText(jid, text) {
    console.log(`[whatsapp:log] text to ${jid}\n${text}\n`);
    return { outcome: "sent", providerMessageId: null };
  },
  async sendFile(jid, file) {
    console.log(`[whatsapp:log] file to ${jid}: ${file.path}${file.filename ? ` as ${file.filename}` : ""}\n${file.caption}\n`);
    return { outcome: "sent", providerMessageId: null };
  },
  async authStatus() {
    return { authed: true, detail: "log driver (development)" };
  },
};
