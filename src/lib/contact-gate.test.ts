import { describe, expect, it } from "vitest";
import { contactKind, gateContact, hideContacts } from "./contact-gate";

const FULL = { whatsapp: "24177000000", telephone: "24166000000", postUrl: "https://facebook.com/x" };

describe("contact d'une annonce", () => {
  it("n'est envoyé qu'une fois l'annonce gardée", () => {
    expect(gateContact("kept", FULL)).toEqual({ ...FULL, contactKind: "whatsapp" });
    for (const status of ["new", "removed"]) {
      expect(gateContact(status, FULL)).toEqual({ whatsapp: null, telephone: null, postUrl: null, contactKind: "whatsapp" });
    }
  });

  it("sans numéro, passe par l'annonce d'origine", () => {
    expect(contactKind({ ...FULL, whatsapp: null })).toBe("call");
    const link = { whatsapp: null, telephone: null, postUrl: FULL.postUrl };
    expect(gateContact("new", link)).toMatchObject({ contactKind: "source", postUrl: null });
    expect(gateContact("kept", link).postUrl).toBe(FULL.postUrl);
    expect(contactKind({ whatsapp: null, telephone: null, postUrl: null })).toBe("none");
  });
});

describe("numéros écrits dans la description", () => {
  it.each(["077 12 34 56", "077123456", "+241 77 12 34 56", "0024177123456", "66.12.34.56", "0 74 12 34 56"])("masque %s", (n) => {
    expect(hideContacts(`Studio, tél ${n}.`)).toBe("Studio, tél (numéro masqué).");
  });
  it("masque les liens", () => expect(hideContacts("Voir https://wa.me/24177123456 vite")).toBe("Voir (lien masqué) vite"));
  it.each(["250 000 FCFA", "25 000 000 FCFA", "150000 F", "3 chambres, 120 m2", "loyer 65 000 000"])("laisse %s", (t) => {
    expect(hideContacts(t)).toBe(t);
  });
});
