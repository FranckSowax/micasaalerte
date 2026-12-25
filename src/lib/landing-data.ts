import { cardPlace, cardTitle } from "@/lib/client-card";
import { ownerUserId } from "@/lib/owner";
import { createServiceClient } from "@/lib/supabase/server";

// Chiffres et exemples réels de la page d'accueil. Aucun contact, texte ni lien d'annonce n'en sort.

export interface LandingSample {
  title: string;
  place: string;
  price: number;
}

export interface LandingData {
  /** Annonces retenues sur les 7 derniers jours. */
  week: number;
  samples: LandingSample[];
}

interface Row {
  type_bien: string | null;
  nb_chambres: number | null;
  quartier: string | null;
  ville: string | null;
  prix: number | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;
export const MAX_SAMPLES = 4;

/** Exemples variés : un par type de bien d'abord, puis les plus récents. */
export function pickSamples(rows: Row[]): LandingSample[] {
  const usable = rows.filter((r) => r.type_bien && r.type_bien !== "autre" && r.quartier && r.prix);
  const seen = new Set<string>();
  const first = usable.filter((r) => !seen.has(r.type_bien as string) && seen.add(r.type_bien as string));
  const rest = usable.filter((r) => !first.includes(r));
  return [...first, ...rest].slice(0, MAX_SAMPLES).map((r) => ({
    title: cardTitle({ typeBien: r.type_bien, chambres: r.nb_chambres }),
    place: cardPlace({ quartier: r.quartier, ville: r.ville, chambres: null }),
    price: r.prix as number,
  }));
}

/** Null si la base ne répond pas : la page s'affiche alors sans ces chiffres. */
export async function landingData(now: Date = new Date()): Promise<LandingData | null> {
  try {
    const owner = await ownerUserId();
    if (!owner) return null;
    const db = createServiceClient();
    const since = (days: number) => new Date(now.getTime() - days * DAY_MS).toISOString();
    const [total, recent] = await Promise.all([
      db.from("annonces").select("id", { count: "exact", head: true }).eq("user_id", owner).gte("created_at", since(7)),
      db
        .from("annonces")
        .select("type_bien, nb_chambres, quartier, ville, prix")
        .eq("user_id", owner)
        .eq("ai_is_real_estate", true)
        .eq("type_offre", "location")
        .neq("status", "archived")
        .gte("prix", 30_000)
        .lte("prix", 2_000_000)
        .gte("created_at", since(2))
        .order("created_at", { ascending: false })
        .limit(40),
    ]);
    if (total.error || recent.error || !total.count) return null;
    return { week: total.count, samples: pickSamples((recent.data || []) as Row[]) };
  } catch {
    return null;
  }
}
