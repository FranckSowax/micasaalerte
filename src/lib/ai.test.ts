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

  it("refuse toujours une publication sans preuve après la seconde lecture", async () => {
    create.mockResolvedValue(reply({ ...fiche, extraits: { ...fiche.extraits, immobilier: "Belle maison à louer" } }));
    expect((await analyzePost(TEXT)).is_real_estate).toBe(false);
    expect(create).toHaveBeenCalledTimes(2);
  });

  it("garde le refus si la seconde lecture échoue", async () => {
    create.mockResolvedValueOnce(reply(fiche)).mockRejectedValueOnce(new Error("panne"));
    expect((await analyzePost(TEXT)).is_real_estate).toBe(false);
  });

  it("ne relit pas une publication sans prix prouvé, ni une annonce déjà prouvée", async () => {
    create.mockResolvedValueOnce(reply({ ...fiche, extraits: {} }));
    await analyzePost(TEXT);
    create.mockResolvedValueOnce(reply({ ...fiche, extraits: { ...fiche.extraits, immobilier: "Villa" } }));
    await analyzePost(TEXT);
    expect(create).toHaveBeenCalledTimes(2);
  });
});
