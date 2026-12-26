import { beforeEach, describe, expect, it, vi } from "vitest";

const { create } = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock("openai", () => ({
  default: class {
    chat = { completions: { create } };
  },
}));

import { analyzePost } from "./ai";

const TEXT = "Villa derrière le stade d'Akanda, 4 chambres. Loyer 2 000 000 FCFA";
const reply = (raw: unknown) => ({ choices: [{ message: { content: JSON.stringify(raw) }, finish_reason: "stop" }] });
const fiche = { est_immobilier: true, transaction: "location", type: "villa", prix: 2000000, extraits: { prix: "2 000 000 FCFA" } };

describe("analyzePost, seconde lecture", () => {
  beforeEach(() => {
    create.mockReset();
    vi.stubEnv("OPENROUTER_API_KEY", "test");
  });

  it("rattrape une vraie annonce dont le modèle avait oublié l'extrait", async () => {
    create
      .mockResolvedValueOnce(reply(fiche))
      .mockResolvedValueOnce(reply({ ...fiche, extraits: { ...fiche.extraits, immobilier: "Villa derrière le stade" } }));
    const result = await analyzePost(TEXT);
    expect(create).toHaveBeenCalledTimes(2);
    expect(result.is_real_estate).toBe(true);
    expect(result.prix).toBe(2000000);
  });

  it("retrouve la preuve dans le texte quand la seconde lecture ne la cite pas non plus", async () => {
    create.mockResolvedValue(reply({ ...fiche, extraits: { ...fiche.extraits, immobilier: "Belle maison à louer" } }));
    const result = await analyzePost(TEXT);
    expect(create).toHaveBeenCalledTimes(2);
    expect(result.is_real_estate).toBe(true);
    expect(result.details.extraits.immobilier).toBe(TEXT);
    expect(result.details.rejets).not.toContain("immobilier");
  });

  it("refuse toujours une publication dont le texte ne montre aucun bien", async () => {
    create.mockResolvedValue(reply({ ...fiche, type: "chambre", prix: 45000, extraits: { prix: "45 000 FCFA" } }));
    expect((await analyzePost("Meuble de chambre à vendre, 45 000 FCFA")).is_real_estate).toBe(false);
    expect(create).toHaveBeenCalledTimes(2);
  });

  it("suit le modèle s'il se rétracte à la seconde lecture", async () => {
    create.mockResolvedValueOnce(reply(fiche)).mockResolvedValueOnce(reply({ ...fiche, est_immobilier: false }));
    expect((await analyzePost(TEXT)).is_real_estate).toBe(false);
  });

  it("s'en tient au texte si la seconde lecture échoue", async () => {
    create.mockResolvedValueOnce(reply(fiche)).mockRejectedValueOnce(new Error("panne"));
    expect((await analyzePost(TEXT)).is_real_estate).toBe(true);
  });

  it("relit aussi une annonce au prix non reconnu, mais pas une annonce déjà prouvée ni un bien étranger", async () => {
    create.mockResolvedValue(reply({ ...fiche, extraits: {} }));
    expect((await analyzePost(TEXT)).is_real_estate).toBe(true);
    expect(create).toHaveBeenCalledTimes(2);
    create.mockResolvedValue(reply({ ...fiche, extraits: { ...fiche.extraits, immobilier: "Villa" } }));
    await analyzePost(TEXT);
    expect(create).toHaveBeenCalledTimes(3);
    create.mockResolvedValue(reply(fiche));
    expect((await analyzePost("Studio à louer à Tanghin, loyer 2 000 000 FCFA")).is_real_estate).toBe(false);
    expect(create).toHaveBeenCalledTimes(4);
  });
});
