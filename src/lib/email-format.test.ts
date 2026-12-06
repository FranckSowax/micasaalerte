import { describe, expect, it } from "vitest";
import { isValidEmail, maskEmail, messageToEmail, normalizeEmail } from "./email-format";

describe("adresse e-mail", () => {
  it("normalise la casse et les espaces", () => {
    expect(normalizeEmail("  Awa@Exemple.TEST ")).toBe("awa@exemple.test");
    expect(normalizeEmail(null)).toBe("");
  });

  it("accepte une adresse plausible et refuse le reste", () => {
    expect(isValidEmail("awa.ndong+casa@exemple.test")).toBe(true);
    expect(isValidEmail("awa@exemple")).toBe(false);
    expect(isValidEmail("awa exemple@exemple.test")).toBe(false);
    expect(isValidEmail("<awa@exemple.test>")).toBe(false);
    expect(isValidEmail(`${"a".repeat(250)}@exemple.test`)).toBe(false);
  });

  it("masque l'adresse pour les journaux", () => {
    expect(maskEmail("awa.ndong@exemple.test")).toBe("aw•••@exemple.test");
  });
});

describe("message converti en e-mail", () => {
  const message = ["*Mi Casa Gabon*", "", "Bonjour Awa,", "3 nouvelles annonces correspondent à votre recherche.", "", "Ouvrez votre espace :", "https://exemple.test/c/jeton"].join("\n");

  it("prend la première phrase utile comme objet", () => {
    expect(messageToEmail(message).subject).toBe("3 nouvelles annonces correspondent à votre recherche. · Mi Casa Gabon");
    expect(messageToEmail("*Mi Casa Gabon*\n\nVotre code de connexion : *042917*").subject).toBe("Votre code de connexion : 042917 · Mi Casa Gabon");
    expect(messageToEmail("https://exemple.test/c/jeton").subject).toBe("Votre espace · Mi Casa Gabon");
  });

  it("retire les marques de gras du texte brut", () => {
    expect(messageToEmail(message).text.split("\n")[0]).toBe("Mi Casa Gabon");
  });

  it("met le gras en HTML et transforme le lien seul en bouton", () => {
    const { html } = messageToEmail(message);
    expect(html).toContain("<strong>Mi Casa Gabon</strong>");
    expect(html).toContain('href="https://exemple.test/c/jeton"');
    expect(html).toContain("Ouvrir mon espace");
  });

  it("échappe le HTML venu du message (prénom saisi par l'abonné)", () => {
    const { html } = messageToEmail('Bonjour <img src=x onerror="alert(1)">,\nBienvenue.');
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img");
  });
});
