import type { createServiceClient } from "./supabase/server";

// Purge des publications brutes déjà traitées.
// WHY: la base tourne sur une petite machine (Supabase Nano) et raw_posts grossit d'environ
// 3 500 lignes par jour. Une annonce vit 60 heures et les flux ignorent toute publication plus
// ancienne avant même de consulter raw_posts : au-delà de quelques jours, ces lignes ne servent plus.
// Les publications en attente ou en erreur sont gardées (elles peuvent encore être retentées).

type Client = ReturnType<typeof createServiceClient>;

/** Âge, en jours, au-delà duquel une publication traitée est supprimée. */
export const RAW_POSTS_KEEP_DAYS = 7;
/** Statuts d'une publication dont le traitement est terminé. */
export const PURGEABLE_STATUSES = ["duplicate", "not_real_estate", "real_estate"] as const;

/** Lignes supprimées par requête : la liste d'identifiants tient dans l'adresse de la requête. */
const BATCH_SIZE = 200;
/** Lots au plus par passage : borne la durée et la charge de la base. */
const MAX_BATCHES = 10;

/**
 * Date limite : les publications traitées créées avant sont supprimées.
 *
 * @example purgeCutoff(new Date("2026-12-10T00:00:00Z")) // "2026-12-03T00:00:00.000Z"
 */
export function purgeCutoff(now: Date = new Date()): string {
  return new Date(now.getTime() - RAW_POSTS_KEEP_DAYS * 86_400_000).toISOString();
}

/**
 * Supprime les publications brutes traitées de plus de RAW_POSTS_KEEP_DAYS jours, par lots, les
 * plus anciennes d'abord. Au plus BATCH_SIZE × MAX_BATCHES lignes par appel.
 *
 * @returns nombre de lignes supprimées
 * @example const purged = await purgeProcessedRawPosts(client);
 */
export async function purgeProcessedRawPosts(client: Client, now: Date = new Date()): Promise<number> {
  const cutoff = purgeCutoff(now);
  let purged = 0;

  for (let batch = 0; batch < MAX_BATCHES; batch++) {
    const { data, error } = await client
      .from("raw_posts")
      .select("id")
      .in("ai_status", [...PURGEABLE_STATUSES])
      .lt("created_at", cutoff)
      .order("created_at", { ascending: true })
      .limit(BATCH_SIZE);
    if (error) throw new Error(error.message);

    const ids = (data ?? []).map((row) => row.id as string);
    if (!ids.length) break;

    const { error: deleteError } = await client.from("raw_posts").delete().in("id", ids);
    if (deleteError) throw new Error(deleteError.message);

    purged += ids.length;
    if (ids.length < BATCH_SIZE) break;
  }

  return purged;
}
