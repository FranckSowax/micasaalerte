import { describe, expect, it, vi } from "vitest";
import { pickForDemand } from "./selection";
import type { ClientDemand } from "@/types/database";

const NOW = new Date("2026-12-30T07:00:00Z");
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000).toISOString();

const demand = {
  id: "d1",
  user_id: "u1",
  is_active: true,
  paid_until: "2027-01-16T00:00:00Z",
  filter_type_offre: ["location"],
  filter_type_bien: ["studio"],
  filter_quartiers: ["Glass"],
  filter_prix_max: 120000,
  keywords_include: [],
  keywords_exclude: [],
  min_score: 50,
  geo_radius_km: 1,
  max_alerts_per_day: 100,
} as unknown as ClientDemand;

const studio = (id: string, over: Record<string, unknown> = {}) => ({
  id, user_id: "u1", ai_is_real_estate: true, status: "new", type_offre: "location", type_bien: "studio",
  prix: 90000, quartier: "Glass", ville: "Libreville", raw_text: "Studio à louer à Glass, 90 000 FCFA", telephone: "060000000",
  created_at: hoursAgo(1), fb_posted_at: hoursAgo(1), ...over,
});
const villa = (i: number) => studio(`villa-${i}`, { type_offre: "vente", type_bien: "villa", prix: 90_000_000, raw_text: "Villa à vendre" });

/** Faux client Supabase : `annonces` servies par pages, `sends` en une fois. */
function fakeSupabase(annonces: Record<string, unknown>[], sends: Record<string, unknown>[] = [], failFrom = Infinity) {
  const range = vi.fn(async (from: number, to: number) =>
    from >= failFrom ? { data: null, error: { message: "timeout" } } : { data: annonces.slice(from, to + 1), error: null });
  const from = (table: string) => {
    const query: Record<string, unknown> = { range };
    for (const m of ["select", "neq", "order"]) query[m] = () => query;
    query.eq = () => (table === "client_demand_sends" ? Promise.resolve({ data: sends, error: null }) : query);
    return query;
  };
  return { client: { from } as unknown as Parameters<typeof pickForDemand>[0], range };
}

describe("pickForDemand", () => {
  it("propose une annonce en ligne même si plus de 200 annonces sont arrivées depuis", async () => {
    const { client } = fakeSupabase([...Array.from({ length: 450 }, (_, i) => villa(i)), studio("ancien", { created_at: hoursAgo(40), fb_posted_at: hoursAgo(40) })]);
    expect((await pickForDemand(client, demand, NOW)).map((a) => a.id)).toEqual(["ancien"]);
  });

  it("lit les pages suivantes jusqu'à la dernière", async () => {
    const { client, range } = fakeSupabase([...Array.from({ length: 1100 }, (_, i) => villa(i)), studio("page-3")]);
    expect((await pickForDemand(client, demand, NOW)).map((a) => a.id)).toEqual(["page-3"]);
    expect(range).toHaveBeenCalledTimes(3);
  });

  it("ne propose pas deux fois une annonce revenue sur deux pages", async () => {
    const { client } = fakeSupabase([studio("double"), ...Array.from({ length: 499 }, (_, i) => villa(i)), studio("double")]);
    expect((await pickForDemand(client, demand, NOW)).map((a) => a.id)).toEqual(["double"]);
  });

  it("écarte les annonces expirées et celles déjà reçues", async () => {
    const { client } = fakeSupabase(
      [studio("recue"), studio("expiree", { created_at: hoursAgo(61), fb_posted_at: hoursAgo(61) }), studio("nouvelle")],
      [{ annonce_id: "recue", status: "sent", sent_at: hoursAgo(30) }]
    );
    expect((await pickForDemand(client, demand, NOW)).map((a) => a.id)).toEqual(["nouvelle"]);
  });

  it("garde les annonces déjà lues si une page échoue", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { client } = fakeSupabase([studio("lue"), ...Array.from({ length: 600 }, (_, i) => villa(i))], [], 500);
    expect((await pickForDemand(client, demand, NOW)).map((a) => a.id)).toEqual(["lue"]);
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  it("ne propose rien quand l'accès est terminé", async () => {
    const { client, range } = fakeSupabase([studio("a")]);
    expect(await pickForDemand(client, { ...demand, paid_until: hoursAgo(1) } as ClientDemand, NOW)).toEqual([]);
    expect(range).not.toHaveBeenCalled();
  });
});
