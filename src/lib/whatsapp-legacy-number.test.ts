import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sendWhatsAppMessage } from "./whatsapp";

// Abonné resté sur l'ancien numéro WhatsApp (avant 2019) : si WhatsApp ne connaît pas
// 241 77…, le message part vers 241 07…, une seule fois.

const NOT_ON_WHATSAPP = { exception: { message: "2 UNKNOWN: recipient is not on WhatsApp: no LID found" } };

describe("ancien numéro WhatsApp gabonais", () => {
  const chats: string[] = [];
  let answers: { status: number; body: unknown }[] = [];

  beforeEach(() => {
    chats.length = 0;
    vi.stubEnv("WAHA_API_URL", "https://waha.exemple.test");
    vi.stubEnv("WAHA_API_KEY", "cle-de-test");
    vi.stubEnv("WAHA_SESSION", "default");
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      chats.push(String(JSON.parse(String(init.body)).chatId));
      const answer = answers.shift() ?? { status: 200, body: { id: "msg-1" } };
      return new Response(JSON.stringify(answer.body), { status: answer.status });
    }));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("réessaie sur 241 07 quand 241 77 n'a pas WhatsApp", async () => {
    answers = [{ status: 500, body: NOT_ON_WHATSAPP }];
    const result = await sendWhatsAppMessage("+241 077 12 34 56", "Votre code", { log: false });
    expect(result).toEqual({ success: true, messageId: "msg-1" });
    expect(chats).toEqual(["24177123456@c.us", "24107123456@c.us"]);
  });

  it("garde le refus si aucun des deux numéros n'a WhatsApp", async () => {
    answers = [{ status: 500, body: NOT_ON_WHATSAPP }, { status: 500, body: NOT_ON_WHATSAPP }];
    const result = await sendWhatsAppMessage("24166123456", "Votre code", { log: false });
    expect(result.success).toBe(false);
    expect(result.error).toContain("not on WhatsApp");
    expect(chats).toEqual(["24166123456@c.us", "24106123456@c.us"]);
  });

  it("rapporte le frein de WhatsApp si l'ancien numéro n'a pas pu être vérifié", async () => {
    const limited = { exception: { message: "2 UNKNOWN: failed to send usync query: info query returned status 429: rate-overlimit" } };
    answers = [{ status: 500, body: NOT_ON_WHATSAPP }, { status: 500, body: limited }];
    const result = await sendWhatsAppMessage("24177123456", "Votre code", { log: false });
    expect(result.success).toBe(false);
    expect(result.error).toContain("rate-overlimit");
    expect(chats).toEqual(["24177123456@c.us", "24107123456@c.us"]);
  });

  it("n'essaie pas l'ancien numéro quand WhatsApp freine", async () => {
    answers = [{ status: 500, body: { exception: { message: "info query returned status 429: rate-overlimit" } } }];
    const result = await sendWhatsAppMessage("24177123456", "Votre code", { log: false });
    expect(result.success).toBe(false);
    expect(chats).toEqual(["24177123456@c.us"]);
  });

  it("ne réessaie pas pour une autre panne", async () => {
    answers = [{ status: 500, body: { message: "session not ready" } }];
    const result = await sendWhatsAppMessage("24177123456", "Votre code", { log: false });
    expect(result.success).toBe(false);
    expect(chats).toEqual(["24177123456@c.us"]);
  });

  it("ne tente pas le texte seul après une photo refusée pour numéro inconnu", async () => {
    answers = [{ status: 500, body: NOT_ON_WHATSAPP }, { status: 200, body: { id: "msg-2" } }];
    const result = await sendWhatsAppMessage("24177123456", "Lien", { image: "https://exemple.test/a.png", log: false });
    expect(result).toEqual({ success: true, messageId: "msg-2" });
    expect(chats).toEqual(["24177123456@c.us", "24107123456@c.us"]);
  });
});
