import { describe, expect, it } from "vitest";
import { messageToEmail } from "./email-format";
import { cleanUnpaidTemplate, DEFAULT_UNPAID_MESSAGE, fillUnpaidMessage, firstName, selectUnpaid, type UnpaidRow } from "./relance-unpaid";

const NOW = new Date("2026-12-03T10:00:00Z");

/** Inscription sans gratuité : fin d'essai fixée à l'inscription. */
function signup(id: string, phone: string, createdAt: string, extra: Partial<UnpaidRow> = {}): UnpaidRow {
  return { id, client_name: "Client", client_phone: phone, access_token: `tok-${id}`, created_at: createdAt, trial_ends_at: createdAt, paid_until: null, is_active: true, ...extra };
}

describe("inscrits à relancer", () => {
  it("garde les inscrits jamais activés, les plus récents d'abord", () => {
    const entries = selectUnpaid(
      [signup("a", "24177000026", "2026-12-02T21:47:00Z", { client_name: "Andress" }), signup("b", "24162000002", "2026-12-03T05:13:00Z", { client_name: "Trayvis" })],
      NOW
    );
    expect(entries.map((e) => [e.id, e.name])).toEqual([["b", "Trayvis"], ["a", "Andress"]]);
  });

  it("écarte les accès payés, les essais en cours, les envois arrêtés, les numéros invalides et ceux sans lien", () => {
    const entries = selectUnpaid(
      [
        signup("paid", "24177000001", "2026-12-01T10:00:00Z", { paid_until: "2026-12-05T00:00:00Z" }),
        signup("trial", "24177000002", "2026-12-02T10:00:00Z", { trial_ends_at: "2026-12-04T10:00:00Z" }),
        signup("stopped", "24177000003", "2026-12-02T10:00:00Z", { is_active: false }),
        signup("invalid", "123", "2026-12-02T10:00:00Z"),
        signup("nolink", "24177000004", "2026-12-02T10:00:00Z", { access_token: null }),
        signup("ok", "24177000005", "2026-12-02T10:00:00Z"),
      ],
      NOW
    );
    expect(entries.map((e) => e.id)).toEqual(["ok"]);
  });

  it("ne garde qu'une fois une personne inscrite sous l'ancienne et la nouvelle numérotation", () => {
    const entries = selectUnpaid(
      [
        signup("form", "24177000092", "2026-12-02T21:13:00Z", { client_name: "Deborah", attempted: true }),
        signup("bot", "24107000092", "2026-12-02T21:24:00Z", { client_name: "Deborah je viens de m'inscrire" }),
      ],
      NOW
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ id: "form", name: "Deborah", attempted: true });
  });

  it("signale une tentative de paiement faite sur le doublon", () => {
    const entries = selectUnpaid(
      [signup("form", "24177000092", "2026-12-02T21:13:00Z"), signup("bot", "24107000092", "2026-12-02T21:24:00Z", { attempted: true })],
      NOW
    );
    expect(entries[0].attempted).toBe(true);
  });
});

describe("message de relance", () => {
  it("prend le premier mot du nom comme prénom", () => {
    expect(firstName("Deborah je viens de m'inscrire")).toBe("Deborah");
    expect(firstName("  ")).toBe("");
    expect(firstName(null)).toBe("");
  });

  it("insère le prénom et le lien", () => {
    const text = fillUnpaidMessage(DEFAULT_UNPAID_MESSAGE, { name: "Andress", link: "https://exemple.test/c/tok" });
    expect(text.startsWith("Bonjour Andress,\n")).toBe(true);
    expect(text).toContain("activez-le ici :\nhttps://exemple.test/c/tok\n");
    expect(text).not.toMatch(/\{(prénom|lien)\}/);
  });

  it("donne un e-mail avec un objet clair et un bouton vers l'espace", () => {
    const mail = messageToEmail(fillUnpaidMessage(DEFAULT_UNPAID_MESSAGE, { name: "Andress", link: "https://exemple.test/c/tok" }));
    expect(mail.subject).toBe("Votre alerte logement est prête, mais votre accès n'est pas encore activé. · Mi Casa Gabon");
    expect(mail.html).toContain('<a href="https://exemple.test/c/tok" style="display:inline-block');
  });

  it("dit simplement « Bonjour, » sans prénom", () => {
    expect(fillUnpaidMessage("Bonjour {prénom}, voici : {lien}", { name: "", link: "L" })).toBe("Bonjour, voici : L");
  });

  it("refuse un modèle vide, trop long ou sans {lien}", () => {
    expect(cleanUnpaidTemplate("  Bonjour {prénom} : {lien}  ")).toBe("Bonjour {prénom} : {lien}");
    expect(cleanUnpaidTemplate("Bonjour sans lien")).toBeNull();
    expect(cleanUnpaidTemplate("")).toBeNull();
    expect(cleanUnpaidTemplate(42)).toBeNull();
    expect(cleanUnpaidTemplate(`${"x".repeat(900)}{lien}`)).toBeNull();
  });
});
