import type { createServiceClient } from "@/lib/supabase/server";
import { isExpired } from "./annonce-lifetime";
import { DEFAULT_MAX_ALERTS_PER_DAY, matchDemand, shouldSend, shouldSendForCheck, startOfLocalDayIso } from "@/lib/matching";
import { applyLearning, EMPTY_PROFILE, learnProfile, type LearnedProfile } from "@/lib/learning";
import { annonceVersion } from "@/lib/review";
import { subscriptionState } from "@/lib/subscription";
import type { Annonce, ClientDemand } from "@/types/database";

// Sélection immédiate pour un abonné, hors passage horaire : à l'inscription (première sélection)
// et après une modification de critères. Mêmes règles que le cron : pas de doublon, plafond
// quotidien, annonces complètes ou à une seule information manquante.

// Lecture page par page : Supabase ne renvoie pas plus de 1 000 lignes à la fois.
const PAGE_SIZE = 500;
// Garde-fou : bien au-delà du nombre d'annonces en ligne (60 heures de collecte).
const MAX_PAGES = 10;

type Client = ReturnType<typeof createServiceClient>;
type Row = Record<string, unknown>;

/**
 * Ce que les avis déjà donnés par l'abonné nous apprennent, à partir de ses envois (`sends`).
 * Une requête de plus, seulement s'il a donné des avis ; sans colonne client_feedback, profil vide.
 *
 * @example const profile = await loadLearnedProfile(supabase, sends)
 */
export async function loadLearnedProfile(supabase: Client, sends: Row[]): Promise<LearnedProfile> {
  const rated = sends.filter((s) => typeof s.client_feedback === "string" && s.client_feedback);
  if (!rated.length) return EMPTY_PROFILE;
  const { data } = await supabase.from("annonces").select("id, quartier, type_bien, prix").in("id", rated.map((s) => s.annonce_id as string));
  const byId = new Map(((data || []) as Row[]).map((a) => [a.id as string, a]));
  return learnProfile(
    rated.flatMap((s) => {
      const a = byId.get(s.annonce_id as string);
      return a ? [{ feedback: s.client_feedback as string, annonce: { quartier: a.quartier as string | null, type_bien: a.type_bien as string | null, prix: a.prix as number | null } }] : [];
    })
  );
}

/**
 * Toutes les annonces en ligne de l'agence, des plus récentes aux plus anciennes.
 * WHY: se limiter aux 200 dernières (environ 15 heures de collecte) privait l'abonné qui change de
 * critères d'annonces encore en ligne, que le passage horaire ne rattrapait jamais.
 */
async function loadOnlineAnnonces(supabase: Client, userId: string): Promise<Annonce[]> {
  const byId = new Map<string, Annonce>();
  for (let page = 0; page < MAX_PAGES; page++) {
    const { data, error } = await supabase
      .from("annonces")
      .select("*")
      .eq("user_id", userId)
      .eq("ai_is_real_estate", true)
      .neq("status", "archived")
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(page * PAGE_SIZE, (page + 1) * PAGE_SIZE - 1);
    // Une page illisible n'annule pas la sélection : on garde ce qui a déjà été lu.
    if (error) console.error("Selection: annonces page failed:", error.message);
    const rows = (data || []) as unknown as Annonce[];
    // Une annonce collectée pendant la lecture décale les pages : la même peut revenir deux fois.
    for (const row of rows) byId.set(row.id, row);
    if (rows.length < PAGE_SIZE) break;
  }
  return [...byId.values()];
}

/**
 * Annonces en ligne qui correspondent aux critères de l'abonné et qu'il n'a pas encore reçues,
 * les mieux notées d'abord. Vide si son accès est terminé.
 *
 * @example const picked = await pickForDemand(supabase, demand)
 */
export async function pickForDemand(supabase: Client, demand: ClientDemand, now: Date = new Date()): Promise<Annonce[]> {
  if (subscriptionState(demand, now).status === "expired") return [];

  const [annonces, { data: sends }] = await Promise.all([
    loadOnlineAnnonces(supabase, demand.user_id),
    supabase.from("client_demand_sends").select("*").eq("demand_id", demand.id),
  ]);

  const known = new Set(((sends || []) as Row[]).map((s) => `${s.annonce_id}:${s.annonce_version ?? 1}`));
  const dayStart = startOfLocalDayIso(now);
  const addedToday = ((sends || []) as Row[]).filter((s) => s.status !== "failed" && typeof s.sent_at === "string" && s.sent_at >= dayStart).length;
  // Même plancher que le cron : l'ancien plafond enregistré en base (30) ne s'applique plus.
  const cap = Math.max(demand.max_alerts_per_day ?? DEFAULT_MAX_ALERTS_PER_DAY, DEFAULT_MAX_ALERTS_PER_DAY);

  const profile = await loadLearnedProfile(supabase, (sends || []) as Row[]);
  const candidates: { annonce: Annonce; score: number }[] = [];
  for (const annonce of annonces) {
    // Annonce de plus de 60 heures : plus proposée.
    if (isExpired(annonce, now)) continue;
    if (known.has(`${annonce.id}:${annonceVersion(annonce)}`)) continue;
    // Le score tient compte de ce que l'abonné a déjà approuvé ou écarté.
    const match = applyLearning(matchDemand(annonce, demand), annonce, profile);
    if (shouldSend(match, demand) || shouldSendForCheck(match, demand)) candidates.push({ annonce, score: match.score });
  }
  candidates.sort((a, b) => b.score - a.score);
  return candidates.slice(0, Math.max(0, cap - addedToday)).map((c) => c.annonce);
}

/**
 * Enregistre les annonces dans l'espace de l'abonné. `messageId` : identifiant du message WhatsApp
 * qui les annonce, ou un marqueur (« criteria_refresh », « signup ») quand aucun message n'est parti.
 * Renvoie le nombre d'annonces réellement ajoutées.
 */
export async function recordSelection(supabase: Client, demand: ClientDemand, annonces: Annonce[], messageId: string): Promise<number> {
  let added = 0;
  for (const annonce of annonces) {
    const row = { demand_id: demand.id, annonce_id: annonce.id, message_id: messageId, status: "sent" };
    const version = annonceVersion(annonce);
    let { error } = version === 1 ? await supabase.from("client_demand_sends").insert(row) : await supabase.from("client_demand_sends").insert({ ...row, annonce_version: version });
    // Base sans la colonne annonce_version : on enregistre quand même.
    if (error && version !== 1) ({ error } = await supabase.from("client_demand_sends").insert(row));
    if (!error) added++;
  }
  return added;
}
