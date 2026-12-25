import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn(), createServiceClient: vi.fn() }));

import { pickSamples } from "./landing-data";

const row = (type_bien: string | null, quartier: string | null, prix: number | null) => ({ type_bien, nb_chambres: null, quartier, ville: null, prix });

describe("exemples de la page d'accueil", () => {
  it("varie les types et écarte les annonces incomplètes", () => {
    const samples = pickSamples([row("studio", "Okala", 150000), row("studio", "Louis", 120000), row("villa", null, 900000), row("maison", "Angondjé", 220000), row("chambre", "Bel-Air", null), row("autre", "Louis", 50000)]);
    expect(samples.map((s) => s.place)).toEqual(["Okala", "Angondjé", "Louis"]);
  });
});
