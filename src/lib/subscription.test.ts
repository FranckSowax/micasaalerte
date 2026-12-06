import { describe, expect, it } from "vitest";
import { extendPaidUntil, findPlan, needsExpiryNotice, neverActivated, newDemandAccess, planOffer, subscriptionState, SUBSCRIPTION_PLANS, unlimitedPhones } from "./subscription";

const NOW = new Date("2026-11-15T12:00:00Z");
const hours = (h: number) => new Date(NOW.getTime() + h * 3_600_000).toISOString();

describe("subscriptionState", () => {
  it("sert le client comme avant quand la base n'a pas les colonnes d'abonnement", () => {
    expect(subscriptionState({}, NOW)).toEqual({ status: "active", endsAt: null });
  });

  it("est en essai tant que les 24 h ne sont pas écoulées", () => {
    expect(subscriptionState({ trial_ends_at: hours(5), paid_until: null }, NOW)).toEqual({ status: "trial", endsAt: hours(5) });
  });

  it("expire à la fin de l'essai sans paiement", () => {
    expect(subscriptionState({ trial_ends_at: hours(-1), paid_until: null }, NOW)).toEqual({ status: "expired", endsAt: hours(-1) });
  });

  it("donne la priorité à la période payée", () => {
    expect(subscriptionState({ trial_ends_at: hours(5), paid_until: hours(40) }, NOW)).toEqual({ status: "active", endsAt: hours(40) });
  });

  it("expire après la période payée, et retient la dernière fin", () => {
    expect(subscriptionState({ trial_ends_at: hours(-80), paid_until: hours(-2) }, NOW)).toEqual({ status: "expired", endsAt: hours(-2) });
  });

  it("est expiré sans essai ni paiement", () => {
    expect(subscriptionState({ trial_ends_at: null, paid_until: null }, NOW)).toEqual({ status: "expired", endsAt: null });
  });
});

describe("extendPaidUntil", () => {
  it("part de maintenant quand l'accès est expiré", () => {
    expect(extendPaidUntil({ trial_ends_at: hours(-10), paid_until: null }, NOW)).toBe(hours(7 * 24));
  });

  it("ajoute les 7 jours à la fin de l'essai en cours", () => {
    expect(extendPaidUntil({ trial_ends_at: hours(6), paid_until: null }, NOW)).toBe(hours(6 + 7 * 24));
  });

  it("ajoute les 7 jours à l'abonnement en cours", () => {
    expect(extendPaidUntil({ trial_ends_at: hours(-30), paid_until: hours(12) }, NOW)).toBe(hours(12 + 7 * 24));
  });
});

describe("needsExpiryNotice", () => {
  it("ne prévient pas un client encore servi", () => {
    expect(needsExpiryNotice({ trial_ends_at: hours(2), paid_until: null }, NOW)).toBe(false);
  });

  it("prévient une fois à l'expiration", () => {
    expect(needsExpiryNotice({ trial_ends_at: hours(-1), paid_until: null, expiry_notified_at: null }, NOW)).toBe(true);
    expect(needsExpiryNotice({ trial_ends_at: hours(-3), paid_until: null, expiry_notified_at: hours(-2) }, NOW)).toBe(false);
  });

  it("prévient à nouveau après un renouvellement lui aussi expiré", () => {
    expect(needsExpiryNotice({ trial_ends_at: hours(-100), paid_until: hours(-1), expiry_notified_at: hours(-70) }, NOW)).toBe(true);
  });
});

describe("formules d'abonnement", () => {
  it("propose la super promo d'ouverture : 1 semaine à 1 000 FCFA, 1 mois à 3 000 FCFA", () => {
    expect(SUBSCRIPTION_PLANS.map((p) => [p.id, p.price, p.days])).toEqual([
      ["week", 1000, 7],
      ["month", 3000, 30],
    ]);
    expect(planOffer(findPlan("week"))).toBe("1 semaine : 1 000 FCFA (super promo d'ouverture)");
    expect(planOffer(findPlan("month"))).toBe("1 mois : 3 000 FCFA (super promo d'ouverture)");
  });

  it("retombe sur la formule d'entrée pour « day » (anciens liens) ou un identifiant inconnu", () => {
    expect(findPlan("day").id).toBe("week");
    expect(findPlan("inconnu").id).toBe("week");
    expect(findPlan(null).price).toBe(1000);
  });

  it("ajoute les jours de la formule choisie", () => {
    expect(extendPaidUntil({ trial_ends_at: hours(-10), paid_until: null }, NOW, findPlan("week").days)).toBe(hours(7 * 24));
  });
});

describe("accès illimités (UNLIMITED_PHONES)", () => {
  const NOW = new Date("2026-11-16T12:00:00Z");
  const list = unlimitedPhones({ UNLIMITED_PHONES: "+241 07 00 00 01, +33 6 00 00 00 02" });

  it("reconnaît les numéros listés, quel que soit le format", () => {
    expect(list).toEqual(new Set(["24107000001", "33600000002"]));
    expect(unlimitedPhones({})).toEqual(new Set());
  });

  it("donne un accès actif sans date de fin, même essai expiré", () => {
    const expired = { trial_ends_at: "2026-11-01T00:00:00Z", paid_until: null };
    expect(subscriptionState({ ...expired, client_phone: "24107000001" }, NOW, list)).toEqual({ status: "active", endsAt: null, unlimited: true });
    expect(subscriptionState({ ...expired, client_phone: "+33600000002" }, NOW, list).unlimited).toBe(true);
    expect(subscriptionState({ ...expired, client_phone: "24177000000" }, NOW, list).status).toBe("expired");
  });
});

describe("inscription sans essai gratuit", () => {
  it("crée une demande déjà sans accès, à activer par un paiement", () => {
    const fields = newDemandAccess(NOW);
    expect(fields).toEqual({ trial_ends_at: NOW.toISOString() });
    expect(subscriptionState({ ...fields, paid_until: null }, NOW).status).toBe("expired");
    expect(newDemandAccess(NOW, { notified: true })).toEqual({ trial_ends_at: NOW.toISOString(), expiry_notified_at: NOW.toISOString() });
  });

  it("garde la promo d'ouverture : 1 000 FCFA donnent 1 semaine", () => {
    expect(findPlan("day")).toMatchObject({ price: 1000, days: 7 });
    expect(extendPaidUntil({ ...newDemandAccess(NOW), paid_until: null }, NOW, findPlan("day").days)).toBe(hours(7 * 24));
  });

  it("reconnaît un inscrit qui n'a jamais eu d'accès", () => {
    expect(neverActivated({ created_at: NOW.toISOString(), ...newDemandAccess(NOW), paid_until: null })).toBe(true);
    expect(neverActivated({ trial_ends_at: null, paid_until: null })).toBe(true);
  });

  it("distingue un ancien essai terminé et un client qui a déjà payé", () => {
    expect(neverActivated({ created_at: hours(-30), trial_ends_at: hours(-6), paid_until: null })).toBe(false);
    expect(neverActivated({ created_at: NOW.toISOString(), trial_ends_at: NOW.toISOString(), paid_until: hours(-1) })).toBe(false);
  });
});
