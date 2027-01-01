import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ demand: {} as Record<string, unknown>, inserted: [] as Record<string, unknown>[], updated: [] as Record<string, unknown>[], delivered: 0, mail: { success: true, messageId: "m1" } as { success: boolean; messageId?: string; error?: string } }));
const sendEmail = vi.hoisted(() => vi.fn());

vi.mock("@/lib/supabase/server", () => ({
  createServiceClient: () => ({
    from: (table: string) => {
      const rows = table === "client_demands" ? [state.demand] : table === "annonces" ? [{ id: "a1", created_at: new Date().toISOString() }, { id: "a2", created_at: new Date().toISOString() }] : [];
      const builder: Record<string, unknown> = {
        insert: (row: Record<string, unknown>) => (state.inserted.push(row), Promise.resolve({ error: null })),
        then: (resolve: (v: unknown) => void) => resolve({ data: rows, error: null }),
      };
      for (const m of ["select", "eq", "neq", "order", "limit", "in"]) builder[m] = () => builder;
      builder.update = (row: Record<string, unknown>) => (state.updated.push(row), builder);
      return builder;
    },
  }),
}));
vi.mock("@/lib/agent-access", () => ({ fetchAllowedAgentIds: async () => new Set(["agent"]) }));
vi.mock("@/lib/cron-auth", () => ({ isAuthorizedCron: () => true }));
vi.mock("@/lib/annonce-lifetime", () => ({ isExpired: () => false }));
vi.mock("@/lib/rate-limit", () => ({ sleep: async () => undefined }));
vi.mock("@/lib/selection", () => ({ loadLearnedProfile: async () => ({ samples: 0 }) }));
vi.mock("@/lib/learning", () => ({ applyLearning: (m: unknown) => m }));
vi.mock("@/lib/push", () => ({ pushConfig: () => ({}), webPushSender: () => ({}), pushToDemand: async () => ({ delivered: state.delivered }) }));
vi.mock("@/lib/email", async (original) => ({ ...(await original<object>()), sendEmail }));
vi.mock("@/lib/matching", async (original) => ({ ...(await original<object>()), isQuietHour: () => false, matchDemand: () => ({ eligible: true, needsReview: false, score: 90 }), shouldSend: () => true }));
vi.mock("@/lib/whatsapp", async (original) => ({ ...(await original<object>()), isWahaConfigured: () => true, messagingChannel: () => "app", clientLinkImage: async () => null }));

import { POST } from "./route";

const run = async () => (await POST(new Request("https://exemple.test/api/cron/demands", { method: "POST" }))).json();

describe("tournée d'alertes sans WhatsApp", () => {
  beforeEach(() => {
    state.demand = { id: "d1", user_id: "agent", client_name: "Awa", client_phone: "24100000000", client_email: "awa@exemple.test", access_token: "jeton", paid_until: new Date(Date.now() + 864e5).toISOString() };
    state.inserted = [];
    state.updated = [];
    state.delivered = 0;
    state.mail = { success: true, messageId: "m1" };
    sendEmail.mockReset().mockImplementation(async () => state.mail);
  });

  it("prévient par e-mail quand aucune notification n'est remise", async () => {
    expect(await run()).toMatchObject({ emailSent: 1, unnotified: 0, annoncesAdded: 2 });
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendEmail.mock.calls[0][0]).toBe("awa@exemple.test");
    expect(sendEmail.mock.calls[0][1].subject).toContain("2 nouvelles annonces");
    expect(sendEmail.mock.calls[0][1].text).toContain("/c/jeton");
    expect(state.inserted.map((r) => r.message_id)).toEqual(["email:m1", "email:m1"]);
  });

  it("n'écrit pas si la notification est remise", async () => {
    state.delivered = 1;
    expect(await run()).toMatchObject({ pushSent: 1, emailSent: 0 });
    expect(sendEmail).not.toHaveBeenCalled();
    expect(state.inserted.map((r) => r.message_id)).toEqual(["push", "push"]);
  });

  it("ajoute les annonces à l'espace même sans adresse ou si l'e-mail échoue", async () => {
    state.mail = { success: false, error: "Resend 500" };
    expect(await run()).toMatchObject({ emailSent: 0, unnotified: 1, failed: 1, annoncesAdded: 2 });
    state.demand.client_email = null;
    expect(await run()).toMatchObject({ unnotified: 1, failed: 0, annoncesAdded: 2 });
    expect(state.inserted.every((r) => r.message_id === null)).toBe(true);
  });

  describe("fin d'accès", () => {
    const ended = (days: number) => new Date(Date.now() - days * 864e5).toISOString();

    beforeEach(() => {
      vi.stubEnv("RESEND_API_KEY", "cle-de-test");
      state.demand.paid_until = ended(0.1);
    });
    afterEach(() => vi.unstubAllEnvs());

    it("invite à renouveler par e-mail quand aucune notification n'est remise", async () => {
      expect(await run()).toMatchObject({ expired: 1, expiryNotices: 1, failed: 0, annoncesAdded: 0 });
      expect(sendEmail).toHaveBeenCalledTimes(1);
      expect(sendEmail.mock.calls[0][0]).toBe("awa@exemple.test");
      expect(sendEmail.mock.calls[0][1].subject).toContain("Votre abonnement est terminé");
      expect(sendEmail.mock.calls[0][1].text).toContain("/c/jeton");
      expect(state.updated).toContainEqual({ expiry_notified_at: expect.any(String) });
    });

    it("n'écrit pas d'e-mail si la notification est remise", async () => {
      state.delivered = 1;
      expect(await run()).toMatchObject({ expiryNotices: 1 });
      expect(sendEmail).not.toHaveBeenCalled();
    });

    it("n'écrit pas deux fois pour la même fin d'accès", async () => {
      state.demand.expiry_notified_at = new Date().toISOString();
      expect(await run()).toMatchObject({ expired: 1, expiryNotices: 0 });
      expect(sendEmail).not.toHaveBeenCalled();
    });

    it("n'écrit pas aux accès terminés depuis plus de 7 jours", async () => {
      state.demand.paid_until = ended(8);
      expect(await run()).toMatchObject({ expired: 1, expiryNotices: 0 });
      expect(sendEmail).not.toHaveBeenCalled();
    });

    it("réessaie au passage suivant si l'e-mail échoue", async () => {
      state.mail = { success: false, error: "Resend 500" };
      expect(await run()).toMatchObject({ expiryNotices: 0, failed: 1 });
      expect(state.updated).toEqual([]);
    });
  });
});
