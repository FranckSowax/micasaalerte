import { describe, expect, it } from "vitest";
import { splitListings, withoutTiktokNoise } from "./tiktok-text";

describe("texte ajouté par TikTok", () => {
  it("retire la musique et « Post by », en gardant l'annonce et le texte de l'image", () => {
    expect(withoutTiktokNoise("Studio 150k Okala  ♬ son original - Libreville\n\nTexte écrit sur l'image :\nOKALA")).toBe(
      "Studio 150k Okala\n\nTexte écrit sur l'image :\nOKALA"
    );
    expect(withoutTiktokNoise("Post by @agent.immo\n♬ Villa - DJ\n\nTexte écrit sur l'image :\nchambre 75000f")).toBe("Texte écrit sur l'image :\nchambre 75000f");
  });
});

describe("splitListings", () => {
  const PHONE = "077000001";

  it("sépare les biens d'une liste, prix avant ou après le quartier", () => {
    const text = `studio derrière la pédiatre 140k  maison 2 ch 180k derrière la pédiatre  studio 120k i.a.i  studio pk12 100k  chambre 50k petro owendo ${PHONE}  ♬ Chacun son étoile - X`;
    expect(splitListings(text)).toEqual(
      ["studio derrière la pédiatre 140k", "maison 2 ch 180k derrière la pédiatre", "studio 120k i.a.i", "studio pk12 100k", "chambre 50k petro owendo"].map((l) => `${l}\n+24177000001`)
    );
  });

  it("ignore la date en tête et garde « à louer »", () => {
    expect(splitListings("aujourd'hui 19/12/26 à louer studio 140.000f sni chambre dwc 75000f razel visite 3000f")).toEqual(["à louer : studio 140.000f sni", "à louer : chambre dwc 75000f razel visite 3000f"]);
  });

  it("ne prend pas une date ou un prix pour un nombre de pièces", () => {
    expect(splitListings("aujourd'hui 17 déc 2026 appartement 2 ch 200k sobraga studio 120 000 chambre 60k razel")).toEqual(["appartement 2 ch 200k sobraga", "studio 120 000", "chambre 60k razel"]);
    expect(splitListings("19/12/26 studio 140k sni studio 120k pont akebe")).toHaveLength(2);
  });

  it("lit la liste sur l'image quand la légende n'en a pas", () => {
    expect(splitListings("#location\n\nTexte écrit sur l'image :\nchambre 80.000f\npetro\nstudio 130k\nrazel")).toEqual(["chambre 80.000f petro", "studio 130k razel"]);
  });

  it.each([
    ["un seul bien", "maison 2 chambres 180000f derrière la pédiatrie"],
    ["la composition d'un bien", "STUDIO À LOUER : une chambre, salon, cuisine. Loyer 220.000 CFA"],
    ["un bien et sa caution", "studio 130k caution 260k chambre 50k petro"],
    ["un type de bien avec deux prix", "chambre américaine 100.000f et 80.000f à petro owendo visite 3000f"],
    ["une cité à plusieurs loyers", "CITÉ DE 8 VILLAS EN DUPLEX & TRIPLEX À LOUER Loyers : 1 300 000 FCFA — Triplex 1 500 000 FCFA — Duplex 1 700 000 FCFA"],
    ["des mots-dièse", "chambre avec douche 55000 #chambre #moincher #55k #studio"],
  ])("ne découpe pas %s", (_, text) => {
    expect(splitListings(text)).toEqual([]);
  });
});
