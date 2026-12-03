import { describe, expect, it } from "vitest";
import {
  formatAgentHandoffAlert,
  formatKnownClientReply,
  formatPaymentHandoffReply,
  HANDOFF_ALERT_COOLDOWN_MS,
  isPaymentMessage,
  pickDemand,
  shouldAlertAgent,
} from "./chatbot-known-client";

describe("message de paiement", () => {
  it("reconnaît les questions de paiement et de lien", () => {
    for (const text of ["J'ai déjà payé", "J'ai déjà payé mais je n'ai reçu aucun lien", "comment payer ?", "paiement Airtel", "Je veux activer mon accès", "j'ai envoyé l'argent par moov"]) {
      expect(isPaymentMessage(text), text).toBe(true);
    }
  });

  it("laisse passer les autres messages", () => {
    for (const text of ["Bonjour", "Montre moi des annonces", "Change mon budget à 200000", "Je cherche à Angondjé", "Mes critères"]) {
      expect(isPaymentMessage(text), text).toBe(false);
    }
  });
});

describe("choix de l'inscription", () => {
  it("préfère l'accès qui court le plus loin, sinon l'inscription d'origine", () => {
    const form = { id: "form", created_at: "2026-12-02T21:13:00Z", paid_until: null };
    const bot = { id: "bot", created_at: "2026-12-02T21:24:00Z", paid_until: null };
    expect(pickDemand([bot, form])?.id).toBe("form");
    const paid = { id: "paid", created_at: "2026-12-02T22:00:00Z", paid_until: "2026-12-05T00:00:00Z" };
    expect(pickDemand([form, bot, paid])?.id).toBe("paid");
    expect(pickDemand([])).toBeNull();
  });
});

describe("réponses", () => {
  const now = new Date("2026-12-02T22:00:00Z");

  it("accueille un inscrit sans accès avec l'offre et son lien", () => {
    const text = formatKnownClientReply({
      demand: { client_name: "Deborah", client_phone: "24100000000", trial_ends_at: "2026-12-02T21:13:00Z", paid_until: null },
      link: "https://exemple.test/c/abc",
      now,
    });
    expect(text).toContain("Bonjour Deborah");
    expect(text).toContain("déjà inscrit");
    expect(text).toContain("activez votre accès");
    expect(text).toContain("https://exemple.test/c/abc");
    expect(text).not.toContain("Comment vous appelez-vous");
  });

  it("indique la fin d'un accès actif", () => {
    const text = formatKnownClientReply({
      demand: { client_name: "J", client_phone: "24100000000", trial_ends_at: null, paid_until: "2026-12-03T19:52:00Z" },
      link: null,
      now,
    });
    expect(text).toContain("actif jusqu'au 3 décembre");
    expect(text).not.toContain("Votre espace");
  });

  it("promet une réponse de l'équipe sur un paiement", () => {
    const text = formatPaymentHandoffReply({ name: "Deborah", link: "https://exemple.test/c/abc" });
    expect(text).toContain("conseiller");
    expect(text).toContain("https://exemple.test/c/abc");
  });

  it("cite le message du client à l'agent", () => {
    const text = formatAgentHandoffAlert({ client: "Deborah (24100000000)", text: "  J'ai payé  ", link: "https://exemple.test/admin/messagerie" });
    expect(text).toContain("« J'ai payé »");
    expect(text).toContain("/admin/messagerie");
  });
});

describe("cadence des alertes", () => {
  const now = new Date("2026-12-02T22:00:00Z");
  it("prévient l'agent une fois toutes les 6 heures au plus", () => {
    expect(shouldAlertAgent(undefined, now)).toBe(true);
    expect(shouldAlertAgent("pas une date", now)).toBe(true);
    expect(shouldAlertAgent(new Date(now.getTime() - 60_000).toISOString(), now)).toBe(false);
    expect(shouldAlertAgent(new Date(now.getTime() - HANDOFF_ALERT_COOLDOWN_MS).toISOString(), now)).toBe(true);
  });
});
