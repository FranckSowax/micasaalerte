import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ sendEmail: vi.fn(), sendWhatsApp: vi.fn(), channel: "app" as "app" | "whatsapp" | null }));
vi.mock("@/lib/email", async (original) => ({ ...(await original<object>()), sendEmail: mocks.sendEmail }));
vi.mock("@/lib/supabase/server", () => ({ createServiceClient: () => ({}) }));
vi.mock("@/lib/whatsapp", async (original) => ({ ...(await original<object>()), sendWhatsAppMessage: mocks.sendWhatsApp, messagingChannel: () => mocks.channel }));

import { notifyAgentMessage } from "./agent-notice";
import { formatOnlinePaymentMessage, formatPaymentDeclaredMessage } from "./whatsapp";

const serviceWith = (profile: Record<string, unknown> | null) => {
  const builder: Record<string, unknown> = { maybeSingle: async () => ({ data: profile, error: null }) };
  builder.select = builder.eq = () => builder;
  return { from: () => builder } as unknown as Parameters<typeof notifyAgentMessage>[0];
};
const agent = { email: "agent@exemple.test", whatsapp_phone: "+24100000000" };
const paid = formatOnlinePaymentMessage({ kind: "paid", client: "Awa", amount: 1000, paidAmount: 1000, days: 7, reference: "MICAS_1", link: "https://exemple.test/admin/paiements" });

describe("notifyAgentMessage", () => {
  beforeEach(() => {
    mocks.channel = "app";
    mocks.sendEmail.mockReset().mockResolvedValue({ success: true });
    mocks.sendWhatsApp.mockReset().mockResolvedValue({ success: true });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => vi.restoreAllMocks());

  it("écrit à l'adresse du compte de l'agent quand l'application est en service", async () => {
    expect(await notifyAgentMessage(serviceWith(agent), "agent", paid)).toBe(true);
    const [to, content] = mocks.sendEmail.mock.calls[0];
    expect(to).toBe("agent@exemple.test");
    expect(content.subject).toBe("Paiement en ligne reçu · Mi Casa Gabon");
    expect(content.text).toContain("MICAS_1");
    expect(mocks.sendWhatsApp).not.toHaveBeenCalled();
  });

  it("donne un bouton vers les paiements pour un paiement à vérifier", async () => {
    await notifyAgentMessage(serviceWith(agent), "agent", formatPaymentDeclaredMessage({ client: "Awa", amount: 1000, days: 7, reference: "MCA1", link: "https://exemple.test/admin/paiements" }));
    expect(mocks.sendEmail.mock.calls[0][1].html).toContain(">Ouvrir les paiements</a>");
  });

  it("garde WhatsApp quand c'est le canal en service", async () => {
    mocks.channel = "whatsapp";
    await notifyAgentMessage(serviceWith(agent), "agent", paid);
    expect(mocks.sendWhatsApp).toHaveBeenCalledWith("+24100000000", paid);
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it("ne lève jamais : sans adresse, sans canal, ou si l'envoi échoue", async () => {
    expect(await notifyAgentMessage(serviceWith(null), "agent", paid)).toBe(false);
    mocks.sendEmail.mockRejectedValue(new Error("panne"));
    expect(await notifyAgentMessage(serviceWith(agent), "agent", paid)).toBe(false);
    mocks.channel = null;
    expect(await notifyAgentMessage(serviceWith(agent), "agent", paid)).toBe(false);
  });
});
