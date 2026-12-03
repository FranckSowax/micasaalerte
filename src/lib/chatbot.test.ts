import { beforeEach, describe, expect, it, vi } from "vitest";

// Base simulée : quelques tables en mémoire, et les envois WhatsApp notés au lieu d'être envoyés.
type Row = Record<string, unknown>;
const db: Record<string, Row[]> = {};
const sent: { to: string; text: string }[] = [];

function query(table: string) {
  const filters: ((row: Row) => boolean)[] = [];
  let patch: Row | null = null;
  let inserted: Row | null = null;
  const rows = () => (db[table] ||= []).filter((row) => filters.every((f) => f(row)));
  const run = () => {
    if (inserted) return { data: inserted, error: null };
    if (patch) {
      rows().forEach((row) => Object.assign(row, patch));
      return { data: null, error: null };
    }
    return { data: rows(), error: null };
  };
  const builder = {
    select: () => builder,
    eq: (column: string, value: unknown) => (filters.push((row) => row[column] === value), builder),
    in: (column: string, values: unknown[]) => (filters.push((row) => values.includes(row[column])), builder),
    order: () => builder,
    limit: () => builder,
    insert: (row: Row) => {
      inserted = { id: `${table}-${(db[table] ||= []).length + 1}`, ...row };
      db[table].push(inserted);
      return builder;
    },
    upsert: (row: Row) => {
      inserted = { id: `${table}-${(db[table] ||= []).length + 1}`, ...row };
      db[table].push(inserted);
      return builder;
    },
    update: (values: Row) => ((patch = values), builder),
    maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
    single: async () => {
      const result = run();
      return { data: Array.isArray(result.data) ? result.data[0] : result.data, error: null };
    },
    then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) => Promise.resolve(run()).then(resolve, reject),
  };
  return builder;
}

vi.mock("@/lib/supabase/server", () => ({ createServiceClient: () => ({ from: (table: string) => query(table) }) }));
vi.mock("@/lib/whatsapp", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/whatsapp")>()),
  sendWhatsAppMessage: async (to: string, text: string) => {
    sent.push({ to, text });
    return { success: true, messageId: "m" };
  },
}));

import { handleIncomingMessage } from "./chatbot";

const OWNER = "owner";
// Inscrite par le site sous la nouvelle numérotation ; son WhatsApp est resté sur l'ancienne.
const NEW_NUMBER = "24177000092";
const OLD_NUMBER = "24107000092";

beforeEach(() => {
  for (const key of Object.keys(db)) delete db[key];
  sent.length = 0;
  process.env.NEXT_PUBLIC_APP_URL = "https://exemple.test";
  db.profiles = [{ id: OWNER, whatsapp_phone: "24100000001" }];
  db.client_demands = [
    { id: "form", user_id: OWNER, client_phone: NEW_NUMBER, client_name: "Deborah", source: "form", access_token: "tok", trial_ends_at: "2026-12-02T21:13:00Z", paid_until: null, created_at: "2026-12-02T21:13:00Z" },
  ];
});

describe("robot WhatsApp et abonné déjà inscrit", () => {
  it("reconnaît l'inscrite sous l'ancienne numérotation, sans relancer l'inscription", async () => {
    await handleIncomingMessage(OWNER, OLD_NUMBER, "Bonjour", `${OLD_NUMBER}@c.us`);
    expect(sent).toHaveLength(1);
    expect(sent[0].text).toContain("Bonjour Deborah");
    expect(sent[0].text).toContain("https://exemple.test/c/tok");
    expect(sent[0].text).not.toContain("Comment vous appelez-vous");
    expect(db.chatbot_conversations[0].conversation_state).toBe("active");
    expect(db.client_demands).toHaveLength(1);
  });

  it("passe la main à l'agent quand l'abonnée dit avoir payé, une seule alerte", async () => {
    await handleIncomingMessage(OWNER, OLD_NUMBER, "J'ai déjà payé mais je n'ai reçu aucun lien", `${OLD_NUMBER}@c.us`);
    await handleIncomingMessage(OWNER, OLD_NUMBER, "J'ai payé", `${OLD_NUMBER}@c.us`);

    const toClient = sent.filter((m) => m.to === `${OLD_NUMBER}@c.us`);
    const toAgent = sent.filter((m) => m.to === "24100000001");
    expect(toClient).toHaveLength(2);
    expect(toClient[0].text).toContain("conseiller");
    expect(toClient[0].text).toContain("https://exemple.test/c/tok");
    expect(toAgent).toHaveLength(1);
    expect(toAgent[0].text).toContain("Deborah");
    expect(toAgent[0].text).toContain("« J'ai déjà payé mais je n'ai reçu aucun lien »");
  });

  it("arrête une inscription par le robot en cours quand la personne est déjà inscrite", async () => {
    db.chatbot_conversations = [{ id: "c1", user_id: OWNER, client_phone: OLD_NUMBER, conversation_state: "onboarding_budget", context: { client_name: "Deborah" } }];
    await handleIncomingMessage(OWNER, OLD_NUMBER, "J'ai payé", `${OLD_NUMBER}@c.us`);
    expect(db.chatbot_conversations[0].conversation_state).toBe("active");
    expect(sent[0].text).toContain("conseiller");
    expect(db.client_demands).toHaveLength(1);
  });

  it("accueille toujours un inconnu par l'inscription", async () => {
    await handleIncomingMessage(OWNER, "24166000000", "Bonjour", "24166000000@c.us");
    expect(sent).toHaveLength(1);
    expect(sent[0].text).toContain("Comment vous appelez-vous");
    expect(db.chatbot_conversations[0].conversation_state).toBe("onboarding_name");
  });
});
