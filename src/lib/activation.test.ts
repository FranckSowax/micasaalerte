import { beforeEach, describe, expect, it, vi } from "vitest";

const send = vi.hoisted(() => vi.fn());
vi.mock("@/lib/whatsapp", async (original) => ({ ...(await original<object>()), sendWhatsAppMessage: send }));
vi.mock("@/lib/selection", () => ({ pickForDemand: async () => [], recordSelection: async () => 0 }));
vi.mock("@/lib/supabase/server", () => ({ createServiceClient: () => ({}) }));

import { activateDemand } from "./activation";

describe("activateDemand", () => {
  beforeEach(() => send.mockReset().mockResolvedValue({ success: true, messageId: "m1" }));

  it("confirme le paiement, avec l'e-mail en secours de la notification", async () => {
    const service = { from: () => ({ update: () => ({ eq: async () => ({ error: null }) }) }) } as unknown as Parameters<typeof activateDemand>[0];
    const result = await activateDemand(service, { id: "d1", client_phone: "24100000000", access_token: "jeton" }, 7);
    expect(result).toMatchObject({ ok: true, notified: true });
    expect(send.mock.calls[0][1]).toContain("Votre paiement est validé");
    expect(send.mock.calls[0][2]).toEqual({ emailFallback: true });
  });
});
