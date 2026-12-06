import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn(), createServiceClient: vi.fn() }));
vi.mock("web-push", () => ({ default: { sendNotification: vi.fn() } }));

import { pushConfig, pushToDemand, type PushSender, type StoredSubscription } from "./push";
import type { PushPayload } from "./push-payload";

type Row = StoredSubscription & { demand_id: string; last_success_at?: string };
let rows: Row[] = [];
let tableMissing = false;

/** Base simulée limitée à push_subscriptions : lecture par abonné, mise à jour et suppression par id. */
function fakeService() {
  return {
    from: () => {
      let mode: "select" | "update" | "delete" = "select";
      let patch: Partial<Row> = {};
      const builder = {
        select: () => builder,
        update: (values: Partial<Row>) => ((mode = "update"), (patch = values), builder),
        delete: () => ((mode = "delete"), builder),
        eq: (column: keyof Row, value: unknown) => {
          if (mode === "select") {
            return Promise.resolve(tableMissing ? { data: null, error: { message: "relation manquante" } } : { data: rows.filter((r) => r[column] === value), error: null });
          }
          if (mode === "update") rows.filter((r) => r[column] === value).forEach((r) => Object.assign(r, patch));
          else rows = rows.filter((r) => r[column] !== value);
          return Promise.resolve({ error: null });
        },
      };
      return builder;
    },
  } as unknown as Parameters<typeof pushToDemand>[0];
}

const PAYLOADS: PushPayload[] = [
  { title: "Annonce 1", body: "Lieu", url: "https://exemple.test/c/jeton", tag: "annonce-1" },
  { title: "Annonce 2", body: "Lieu", url: "https://exemple.test/c/jeton", tag: "annonce-2" },
];

const answering = (statuses: Record<string, number>): PushSender => async (subscription) => statuses[subscription.id] ?? 201;

beforeEach(() => {
  tableMissing = false;
  rows = [
    { id: "s1", demand_id: "d1", endpoint: "https://fcm.googleapis.com/fcm/send/1", p256dh: "k", auth: "a", failures: 2 },
    { id: "s2", demand_id: "d1", endpoint: "https://fcm.googleapis.com/fcm/send/2", p256dh: "k", auth: "a", failures: 0 },
    { id: "s3", demand_id: "d2", endpoint: "https://fcm.googleapis.com/fcm/send/3", p256dh: "k", auth: "a", failures: 0 },
  ];
});

describe("envoi des notifications à un abonné", () => {
  it("envoie chaque notification à chaque appareil de l'abonné, et à lui seul", async () => {
    const sent: string[] = [];
    const result = await pushToDemand(fakeService(), "d1", PAYLOADS, async (s, p) => (sent.push(`${s.id}:${p.tag}`), 201));
    expect(result).toEqual({ devices: 2, delivered: true });
    expect(sent).toEqual(["s1:annonce-1", "s1:annonce-2", "s2:annonce-1", "s2:annonce-2"]);
    expect(rows[0].failures).toBe(0);
    expect(rows[0].last_success_at).toBeTruthy();
  });

  it("supprime un abonnement disparu et se rabat sur l'autre appareil", async () => {
    const result = await pushToDemand(fakeService(), "d1", PAYLOADS, answering({ s1: 410 }));
    expect(result.delivered).toBe(true);
    expect(rows.map((r) => r.id)).toEqual(["s2", "s3"]);
  });

  it("n'annonce rien de livré quand tous les appareils échouent : l'appelant passera par WhatsApp", async () => {
    const result = await pushToDemand(fakeService(), "d1", PAYLOADS, answering({ s1: 0, s2: 404 }));
    expect(result).toEqual({ devices: 2, delivered: false });
    expect(rows.find((r) => r.id === "s1")?.failures).toBe(3);
    expect(rows.find((r) => r.id === "s2")).toBeUndefined();
  });

  it("rien de livré sans appareil abonné, sans notification, ou sans la table", async () => {
    const send = vi.fn(async () => 201);
    expect((await pushToDemand(fakeService(), "inconnu", PAYLOADS, send)).delivered).toBe(false);
    expect((await pushToDemand(fakeService(), "d1", [], send)).delivered).toBe(false);
    tableMissing = true;
    expect((await pushToDemand(fakeService(), "d1", PAYLOADS, send)).delivered).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });
});

describe("configuration", () => {
  it("désactivée tant qu'une des deux clés manque", () => {
    expect(pushConfig({})).toBeNull();
    expect(pushConfig({ VAPID_PUBLIC_KEY: "pub" })).toBeNull();
    expect(pushConfig({ VAPID_PUBLIC_KEY: "pub", VAPID_PRIVATE_KEY: "priv", VAPID_SUBJECT: "mailto:contact@exemple.test" })).toEqual({
      publicKey: "pub",
      privateKey: "priv",
      subject: "mailto:contact@exemple.test",
    });
  });
});
