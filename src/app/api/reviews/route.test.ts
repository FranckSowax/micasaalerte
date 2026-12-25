import { beforeEach, describe, expect, it, vi } from "vitest";

const DEMAND = "11111111-1111-4111-8111-111111111111";
const ANNONCE = "22222222-2222-4222-8222-222222222222";
const state = vi.hoisted(() => ({
  demand: {} as Record<string, unknown>,
  sends: [] as Record<string, unknown>[],
  inserted: [] as Record<string, unknown>[],
  delivered: 0,
  insertError: null as { message: string } | null,
}));
const sendEmail = vi.hoisted(() => vi.fn());

vi.mock("@/lib/supabase/server", () => {
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: "agent" } } }) },
    from: (table: string) => {
      const row = table === "client_demands" ? state.demand : { id: ANNONCE, user_id: "agent" };
      const builder: Record<string, unknown> = {
        insert: (r: Record<string, unknown>) => (state.inserted.push(r), Promise.resolve({ error: state.insertError })),
        maybeSingle: async () => ({ data: row, error: null }),
        then: (resolve: (v: unknown) => void) => resolve({ data: state.sends, error: null }),
      };
      for (const m of ["select", "eq", "in", "update"]) builder[m] = () => builder;
      return builder;
    },
  };
  return { createClient: async () => client, createServiceClient: () => client };
});
vi.mock("@/lib/push", () => ({ pushConfig: () => ({}), webPushSender: () => ({}), pushToDemand: async () => ({ delivered: state.delivered }) }));
vi.mock("@/lib/email", () => ({ sendEmail }));
vi.mock("@/lib/whatsapp", async (original) => ({ ...(await original<object>()), isWahaConfigured: () => true, messagingChannel: () => "app" }));

import { POST } from "./route";

const send = async () => {
  const res = await POST(new Request("https://exemple.test/api/reviews", { method: "POST", body: JSON.stringify({ demandId: DEMAND, annonceId: ANNONCE, action: "send" }) }));
  return { status: res.status, body: await res.json() };
};

describe("envoi d'une annonce vérifiée, sans WhatsApp", () => {
  beforeEach(() => {
    state.demand = { id: DEMAND, user_id: "agent", client_name: "Awa", client_phone: "24100000000", client_email: "awa@exemple.test", access_token: "jeton" };
    state.sends = [];
    state.inserted = [];
    state.delivered = 0;
    state.insertError = null;
    sendEmail.mockReset().mockResolvedValue({ success: true, messageId: "m1" });
  });

  it("prévient par notification si l'abonné en a", async () => {
    state.delivered = 1;
    expect(await send()).toEqual({ status: 200, body: { success: true, notified: "push" } });
    expect(sendEmail).not.toHaveBeenCalled();
    expect(state.inserted[0]).toMatchObject({ annonce_id: ANNONCE, message_id: "push", status: "sent" });
  });

  it("prévient par e-mail sinon, avec un lien vers l'annonce", async () => {
    expect((await send()).body).toEqual({ success: true, notified: "email" });
    expect(sendEmail.mock.calls[0][0]).toBe("awa@exemple.test");
    expect(sendEmail.mock.calls[0][1].text).toContain(`/c/jeton?annonce=${ANNONCE}`);
    expect(state.inserted[0].message_id).toBe("email:m1");
  });

  it("ajoute l'annonce sans e-mail si le dernier est trop récent", async () => {
    state.sends = [{ annonce_id: "autre", message_id: "email:m0", sent_at: new Date().toISOString(), status: "sent" }];
    expect((await send()).body).toEqual({ success: true, notified: null });
    expect(sendEmail).not.toHaveBeenCalled();
    expect(state.inserted[0].message_id).toBeNull();
  });

  it("ajoute l'annonce même sans adresse ou si l'e-mail échoue", async () => {
    sendEmail.mockResolvedValue({ success: false, error: "Resend 500" });
    expect((await send()).body).toEqual({ success: true, notified: null });
    state.demand.client_email = null;
    expect((await send()).body).toEqual({ success: true, notified: null });
    expect(state.inserted).toHaveLength(2);
  });

  it("signale un enregistrement impossible", async () => {
    state.insertError = { message: "refus" };
    expect((await send()).status).toBe(500);
  });

  it("refuse une annonce déjà traitée", async () => {
    state.sends = [{ annonce_id: ANNONCE, annonce_version: 1 }];
    expect((await send()).status).toBe(409);
    expect(state.inserted).toHaveLength(0);
  });
});
