import { describe, expect, it } from "vitest";
import { findPropertyProof, isListing, sanitizeExtraction, toTags } from "./extraction";

const SOURCE =
  "Studio meublé à louer à Okala, 150k par mois, caution 2 mois soit 300 000. Climatisé, parking. Appelez le 077 12 34 56";

const good = {
  est_immobilier: true,
  transaction: "location_meublee",
  type: "studio",
  prix: 150000,
  devise: "FCFA",
  periodicite: "mois",
  caution: 300000,
  quartier: "Okala",
  nb_chambres: 1,
  meuble: true,
  climatise: true,
  parking: true,
  description: "Studio meublé à louer à Okala.",
  caracteristiques: ["gardien"],
  confiance: { transaction: 0.95, type: 0.9, prix: 0.9, quartier: 0.8 },
  extraits: { prix: "150k", caution: "300 000", quartier: "Okala", immobilier: "Studio meublé à louer" },
};

describe("sanitizeExtraction", () => {
  it("conserve les champs justifiés par la source", () => {
    const e = sanitizeExtraction(good, SOURCE);
    expect(e.prix).toBe(150000);
    expect(e.caution).toBe(300000);
    expect(e.quartier).toBe("Okala");
    expect(e.devise).toBe("XAF");
    expect(e.meuble).toBe(true);
    expect(e.rejets).toEqual([]);
    expect(e.extraits.prix).toBe("150k");
  });

  it("remet à null un quartier inventé (extrait absent de la source)", () => {
    const e = sanitizeExtraction({ ...good, quartier: "Angondjé", extraits: { ...good.extraits, quartier: "Angondjé" } }, SOURCE);
    expect(e.quartier).toBeNull();
    expect(e.rejets).toContain("quartier");
    expect(e.confiance.quartier).toBe(0);
  });

  it("lit « 120mill » comme 120 000 F pour un loyer, pas comme 120 millions", () => {
    const loyer = (texte: string, extrait: string, prix: number, transaction = "location") =>
      sanitizeExtraction({ ...good, transaction, prix, extraits: { ...good.extraits, prix: extrait } }, texte).prix;

    expect(loyer("Local à louer, 120mill/mois", "120mill/mois", 120_000_000)).toBe(120_000);
    expect(loyer("Studio à louer, 90 mille avec charges", "90 mille", 90_000_000)).toBe(90_000);
    // Déjà bien lu, vente, ou « millions » écrit en entier : rien ne change.
    expect(loyer("Local à louer, 120mill/mois", "120mill/mois", 120_000)).toBe(120_000);
    expect(loyer("Maison à vendre, 45 mill", "45 mill", 45_000_000, "vente")).toBe(45_000_000);
    expect(loyer("Villa, 900 millions", "900 millions", 900_000_000)).toBe(900_000_000);
    expect(loyer("Immeuble à louer, loyer 15 000 000 F", "15 000 000 F", 15_000_000)).toBe(15_000_000);
  });

  it("remet à null un prix sans extrait", () => {
    const e = sanitizeExtraction({ ...good, extraits: { quartier: "Okala" } }, SOURCE);
    expect(e.prix).toBeNull();
    expect(e.devise).toBeNull();
    expect(e.rejets).toContain("prix");
    expect(e.a_verifier).toContain("prix");
  });

  it("n'attribue pas de ville par défaut", () => {
    const e = sanitizeExtraction({ ...good, ville: "Libreville", extraits: { ...good.extraits, ville: "Libreville" } }, SOURCE);
    expect(e.ville).toBeNull();
    expect(e.rejets).toContain("ville");
  });

  it("refuse une publication classée immobilière sans passage du texte qui le montre", () => {
    // Cas réel : publicité pour une prépa, postée dans un groupe « Maison à louer angondje ».
    const pub = "Chers élèves, venez vous inscrire à la Prépa pour le BACCALAUREAT et le BEPC depuis le 9 novembre";
    const raw = { est_immobilier: true, transaction: "location", type: "maison", quartier: "Angondjé",
      description: "Maison à louer à Angondjé.", extraits: { immobilier: "Maison à louer angondje", quartier: "angondje" } };
    const e = sanitizeExtraction(raw, pub);
    expect(e.est_immobilier).toBe(false);
    expect(e.quartier).toBeNull();
    expect(e.rejets).toEqual(expect.arrayContaining(["immobilier", "quartier"]));
  });

  it("refuse est_immobilier quand l'extrait manque", () => {
    const { immobilier: _unused, ...sansPreuve } = good.extraits;
    expect(sanitizeExtraction({ ...good, extraits: sansPreuve }, SOURCE).est_immobilier).toBe(false);
  });

  it("marque hors Gabon un bien situé à Abidjan, même si le modèle ne le signale pas", () => {
    const e = sanitizeExtraction({ ...good, extraits: { immobilier: "Résidence meublé" } },
      "Résidence meublé, deux chambre salon à cédé à Abidjan Oui précisément au quartier abbata");
    expect(e.est_immobilier).toBe(true);
    expect(e.hors_gabon).toBe(true);
  });

  it("marque hors Gabon sur signalement justifié du modèle", () => {
    const src = "Villa à louer à Dakar au Sénégal, 3 chambres";
    const e = sanitizeExtraction({ ...good, hors_gabon: true, extraits: { immobilier: "Villa à louer", hors_gabon: "Dakar au Sénégal" } }, src);
    expect(e.hors_gabon).toBe(true);
  });

  it("ne prend pas un quartier de Libreville pour une ville étrangère", () => {
    for (const src of ["Chambre à louer à Lalala à Dakar, 60k", "Studio à Petit Paris", "Maison à Plaine Niger", "Appartement à London"]) {
      expect(sanitizeExtraction({ ...good, extraits: { immobilier: src.split(",")[0] } }, src).hors_gabon).toBe(false);
    }
    // Likouala, centre-ville de Libreville, porte aussi le nom d'un département du Congo.
    const likouala = { ...good, hors_gabon: true, extraits: { immobilier: "Appartement à louer", hors_gabon: "en ville Likouala" } };
    expect(sanitizeExtraction(likouala, "Appartement à louer en ville Likouala, 600 mille").hors_gabon).toBe(false);
    expect(sanitizeExtraction(likouala, "Appartement à louer en ville Likouala, Congo").hors_gabon).toBe(true);
    // L'immeuble Cocody est un repère de Libreville ; Cocody seul est une commune d'Abidjan.
    const cocody = {
      ...good, hors_gabon: true, pays: "Côte d'Ivoire", ville: "Abidjan",
      extraits: { immobilier: "Appartement à louer", ville: "Cocody", hors_gabon: "immeuble Cocody" },
    };
    const libreville = sanitizeExtraction(cocody, "Appartement à louer derrière l'immeuble Cocody, 250 000 F");
    expect([libreville.hors_gabon, libreville.ville, libreville.pays]).toEqual([false, null, null]);
    const abidjan = { ...cocody, extraits: { ...cocody.extraits, hors_gabon: "Cocody" } };
    expect(sanitizeExtraction(abidjan, "Appartement à louer à Cocody, 250 000 F").hors_gabon).toBe(true);
    expect(sanitizeExtraction(abidjan, "Appartement à louer, immeuble Cocody, commune de Cocody").hors_gabon).toBe(true);
    // Quartiers étrangers que l'annonce cite sans nommer la ville ni le pays.
    for (const lieu of ["Riviera Faya", "Angré", "Ndogpassi 2", "Somgandé", "Fidjrossè"]) {
      expect(sanitizeExtraction(good, `Appartement à louer à ${lieu}`).hors_gabon).toBe(true);
    }
    // Signalement du modèle sans extrait présent dans le texte : ignoré.
    expect(sanitizeExtraction({ ...good, hors_gabon: true, extraits: { ...good.extraits, hors_gabon: "Abidjan" } }, SOURCE).hors_gabon).toBe(false);
  });

  it("ignore les contacts fournis par l'IA et ne garde que ceux de la source", () => {
    const e = sanitizeExtraction({ ...good, telephone: "066 99 99 99", whatsapp: "+24166999999" }, SOURCE);
    expect(e.telephones).toEqual(["+24177123456"]);
    expect(e.whatsapp).toBeNull();
  });

  it("compare sans tenir compte des accents ni de la casse", () => {
    const e = sanitizeExtraction(
      { ...good, quartier: "Nzeng-Ayong", extraits: { quartier: "nzeng ayong", immobilier: "Chambre" } },
      "Chambre à NZENG-AYONG, prix à débattre"
    );
    expect(e.quartier).toBe("Nzeng-Ayong");
  });

  it("refuse un extrait qui n'est qu'un fragment de mot", () => {
    const e = sanitizeExtraction({ ...good, prix: 15, extraits: { ...good.extraits, prix: "15" } }, SOURCE);
    expect(e.prix).toBeNull();
  });

  it("signale les champs décisifs manquants", () => {
    const e = sanitizeExtraction({ est_immobilier: true, extraits: { immobilier: "Maison disponible" } }, "Maison disponible, me contacter");
    expect(e.transaction).toBe("inconnu");
    expect(e.a_verifier).toEqual(["transaction", "prix", "localisation", "type"]);
  });

  it("tolère une réponse mal formée sans lever d'erreur", () => {
    const e = sanitizeExtraction(
      { est_immobilier: "oui", transaction: "bail", type: 12, prix: "150 000", nb_chambres: "deux", meuble: "yes", caracteristiques: "x", confiance: [], extraits: null },
      SOURCE
    );
    expect(e.est_immobilier).toBe(false);
    expect(e.type).toBeNull();
    expect(e.nb_chambres).toBeNull();
    expect(e.meuble).toBeNull();
    expect(e.prix).toBeNull(); // 150 000 lu, mais sans extrait : rejeté
    expect(sanitizeExtraction(null, SOURCE).est_immobilier).toBe(false);
  });

  it("efface la périodicité pour une vente", () => {
    const e = sanitizeExtraction({ ...good, transaction: "vente", meuble: null }, SOURCE);
    expect(e.periodicite).toBeNull();
  });
});

describe("numéro de mobile étranger", () => {
  const raw = { est_immobilier: true, transaction: "location", extraits: { immobilier: "à louer" } };
  it.each([
    ["Studio moderne à louer, 40mil*8 mois. Téléphone : 6 99 00 00 03", true],
    ["Studio à louer ☎️653000059/657000039", true],
    ["Appartement à louer 𝟔𝟗𝟑.𝟎𝟎.𝟗𝟎.𝟑𝟏", true],
    ["Chambre à louer 699-000-003", true],
    ["Terrain à louer WhatsApp ( +237)693000815", true],
    // Numéros gabonais, avec ou sans le 0, ou mal coupés.
    ["Studio à louer, 066 00 27 06", false],
    ["Studio à louer, 66 00 27 06", false],
    ["Studio à louer, 66 00 27 06 5000 la visite", false],
    ["Studio à louer, 077 66 00 20 066 87 00 64", false],
    ["Studio à louer, +241 66 00 27 06", false],
    // Un numéro gabonais l'emporte : l'agent peut aussi donner un numéro étranger.
    ["Studio à louer, 077 00 20 66, WhatsApp +237 693000815", false],
    // Un prix n'est pas un numéro.
    ["Villa à louer ou à vendre 650 000 000 FCFA", false],
  ])("%s", (texte, attendu) => {
    expect(sanitizeExtraction(raw, texte).hors_gabon).toBe(attendu);
  });
});

describe("isListing", () => {
  it("retient une offre immobilière au Gabon", () => {
    expect(isListing(sanitizeExtraction(good, SOURCE))).toBe(true);
  });

  it("exclut une recherche de bien", () => {
    const src = "Bonjour, je cherche un studio ou un appartement à louer vers Okala, budget 150k. 077 12 34 56";
    const e = sanitizeExtraction({ ...good, transaction: "recherche", extraits: { immobilier: "je cherche un studio ou un appartement à louer" } }, src);
    expect(e.est_immobilier).toBe(true);
    expect(isListing(e)).toBe(false);
  });

  it("exclut un bien hors Gabon et une publication non immobilière", () => {
    expect(isListing({ est_immobilier: true, hors_gabon: true, transaction: "location" })).toBe(false);
    expect(isListing({ est_immobilier: false, hors_gabon: false, transaction: "inconnu" })).toBe(false);
  });
});

describe("toTags", () => {
  it("produit des étiquettes normalisées sans doublon", () => {
    const e = sanitizeExtraction({ ...good, caracteristiques: ["Parking", "gardien"] }, SOURCE);
    expect(toTags(e)).toEqual(["meublé", "climatisé", "parking", "gardien"]);
  });
});

describe("annonces écrites en lettres stylées et sources de confiance", () => {
  const STYLED = "🇬🇦 𝗔̀ 𝗟𝗢𝗨𝗘𝗥 — 𝗩𝗜𝗟𝗟𝗔 𝗗𝗨𝗣𝗟𝗘𝗫 𝗗𝗘 𝟰 𝗖𝗛𝗔𝗠𝗕𝗥𝗘𝗦 𝗢𝗞𝗔𝗟𝗔 — 𝗖𝗜𝗧𝗘́ 𝗕𝗚𝗗\nLoyer : 1 300 000 F";

  it("retrouve dans un titre en capitales stylées l'extrait recopié en lettres simples", () => {
    const e = sanitizeExtraction(
      { est_immobilier: true, transaction: "location", type: "villa", quartier: "Okala", extraits: { immobilier: "À LOUER — VILLA DUPLEX DE 4 CHAMBRES", quartier: "OKALA" } },
      STYLED
    );
    expect(e.est_immobilier).toBe(true);
    expect(e.quartier).toBe("Okala");
    expect(e.rejets).toEqual([]);
  });

  it("retrouve aussi l'extrait recopié tel quel, en lettres stylées", () => {
    const e = sanitizeExtraction({ est_immobilier: true, transaction: "location", extraits: { immobilier: "𝗩𝗜𝗟𝗟𝗔 𝗗𝗨𝗣𝗟𝗘𝗫 𝗗𝗘 𝟰 𝗖𝗛𝗔𝗠𝗕𝗥𝗘𝗦" } }, STYLED);
    expect(e.est_immobilier).toBe(true);
  });

  it("accepte d'un compte d'agent un bien précis, même sans preuve par extrait", () => {
    const text = "#maison #pourtoi ♬ son original";
    const raw = { est_immobilier: false, type: "maison" };
    expect(sanitizeExtraction(raw, text).est_immobilier).toBe(false);
    const trusted = sanitizeExtraction(raw, text, { trustedSource: true });
    expect(isListing(trusted)).toBe(true);
  });

  it.each([
    ["un nombre de chambres", "3 chambres 2dwc la sni 300 000", { nb_chambres: 3 }],
    ["un prix de location sans type", "A LOUER 1ERE MAIN 280.000F EAU ET GARDIEN", { transaction: "location", prix: 280000, extraits: { prix: "280.000F" } }],
    ["un prix et un mot qui nomme le bien", "#maison #terrain #avendre #13M bonne opportunité", { transaction: "vente", prix: 13000000, extraits: { prix: "13M" } }],
  ])("garde d'un compte d'agent : %s", (_, text, raw) => {
    expect(isListing(sanitizeExtraction({ est_immobilier: false, ...raw }, text, { trustedSource: true }))).toBe(true);
  });

  it.each([
    ["une voiture à vendre", "🚘 MITSUBISHI 2025 À VENDRE Kilométrage : 800 km Prix : 30 000 000 FCFA #terrainavendre #immobiliergabon", { transaction: "vente", prix: 30000000, extraits: { prix: "30 000 000 FCFA" } }],
    ["une voiture sans le mot voiture", "À vendre Jetour déjà sur Libreville Prix : 12 500 000 FRS #ImmobilierGabon", { est_immobilier: true, transaction: "vente", prix: 12500000, extraits: { prix: "12 500 000 FRS", immobilier: "ImmobilierGabon" } }],
    ["une voiture à louer", "Véhicule à louer 50 000 FCFA par jour", { transaction: "location", prix: 50000, extraits: { prix: "50 000 FCFA" } }],
    ["des vœux", "M.L.C SERVICES IMMOBILIERS vous souhaite un Joyeux Noël", {}],
    ["une publicité d'agence", "Maison, appartement, villa ou terrain ? Découvrez nos offres immobilières", { est_immobilier: true, extraits: { immobilier: "nos offres immobilières" } }],
  ])("écarte d'un compte d'agent : %s", (_, text, raw) => {
    expect(isListing(sanitizeExtraction({ est_immobilier: false, ...raw }, text, { trustedSource: true }))).toBe(false);
  });

  it("écarte toujours un bien hors du Gabon, même d'une source de confiance", () => {
    const e = sanitizeExtraction({ est_immobilier: true, transaction: "vente" }, "Villa à vendre à Abidjan", { trustedSource: true });
    expect(isListing(e)).toBe(false);
  });
});

describe("findPropertyProof", () => {
  it("cite la ligne qui montre le bien proposé", () => {
    expect(findPropertyProof("À LOUER PORT-GENTIL\nOffre 1:\nAppartement de 2 chambres\n600.000F")).toBe("Appartement de 2 chambres");
  });

  it("ne voit pas de bien dans un meuble, une voiture ou une publicité", () => {
    for (const text of ["Meuble de chambre à vendre, 45 000 F", "Toyota RAV4 à louer, 50 000 F par jour", "Portes disponibles sur Port-Gentil, 20k"]) {
      expect(findPropertyProof(text)).toBeNull();
    }
  });
});
