import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sendWhatsAppMessage } from "./whatsapp";

// Application en service (RESEND_API_KEY) : seules les réponses de la messagerie partent encore
// par WhatsApp. Les autres messages, relances comprises, ne doivent jamais appeler WAHA.

describe("réponse de la messagerie quand l'application est en service", () => {
  const calls: string[] = [];

  beforeEach(() => {
    calls.length = 0;
    vi.stubEnv("RESEND_API_KEY", "cle-de-test");
    vi.stubEnv("WAHA_API_URL", "https://waha.exemple.test");
    vi.stubEnv("WAHA_API_KEY", "cle-de-test");
    vi.stubEnv("VAPID_PUBLIC_KEY", "");
    vi.stubEnv("VAPID_PRIVATE_KEY", "");
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      calls.push(String(url));
      return new Response(JSON.stringify({ id: "msg-1" }), { status: 200 });
    }));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("part par WhatsApp", async () => {
    const result = await sendWhatsAppMessage("24177123456@c.us", "Bonjour", { log: false, inboxReply: true });
    expect(result).toEqual({ success: true, messageId: "msg-1" });
    expect(calls).toEqual(["https://waha.exemple.test/api/sendText"]);
  });

  it("ne fait pas repartir une relance par WhatsApp, même signée par l'équipe", async () => {
    const result = await sendWhatsAppMessage("24177123456", "Bonjour", { log: false, author: { id: "1", name: "Équipe" } });
    expect(result.success).toBe(false);
    expect(calls).toEqual([]);
  });
});
