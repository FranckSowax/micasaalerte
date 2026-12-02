import { createServiceClient } from "@/lib/supabase/server";
import { fetchAllowedAgentIds } from "@/lib/agent-access";
import { isAIConfigured } from "@/lib/ai";
import { archiveExpired, isExpired } from "@/lib/annonce-lifetime";
import { isAuthorizedCron } from "@/lib/cron-auth";
import { DedupeIndex, ingestPost, mergeExistingDuplicates, reprocessPending, rereadTiktokImages } from "@/lib/ingest";
import { persistPhotos } from "@/lib/photos";
import { autoVerify } from "@/lib/annonce-verify";
import { purgeProcessedRawPosts } from "@/lib/raw-posts-purge";

/** Photos copiées dans le stockage par passage : borne la durée du cron. */
const MAX_PHOTOS_PER_RUN = 40;

// Allègement de la base (machine Supabase Nano) :
// WHY: la lecture des flux reste toutes les 5 min (le flux le plus actif ne couvre que 15 à 40 min),
// mais ~100 des ~145 publications lues sont déjà connues et coûtaient chacune une requête.
// Elles sont mémorisées ici entre deux passages ; seules les tâches de fond lourdes
// (fusion des doublons, archivage, vérification RapidAPI, copie des photos) sont espacées.
const HOUSEKEEPING_EVERY_MS = 30 * 60 * 1000;
const KNOWN_CACHE_MAX = 20_000;
let lastHousekeeping = 0;
/** Publications déjà connues : « compte:publication » → plus long texte vu pour elle. */
const knownPosts = new Map<string, number>();

/**
 * Vidéos TikTok écartées comme non immobilières, déjà réanalysées depuis le démarrage du serveur.
 * WHY: les comptes TikTok suivis ne publient que de l'immobilier ; celles rejetées avant cette règle
 * sont réanalysées une fois, pas à chaque passage.
 */
const retriedRejected = new Set<string>();

function rememberKnown(key: string, textLength: number) {
  if (knownPosts.size >= KNOWN_CACHE_MAX) knownPosts.clear();
  knownPosts.set(key, Math.max(textLength, knownPosts.get(key) ?? 0));
}
import { sweepOnlinePayments } from "@/lib/payment-confirm";
import { configuredFeedUrls, feedShape, parseFeed, tiktokHandle, type FeedPost } from "@/lib/rss-feed";
import { NextResponse } from "next/server";

// Collecte des groupes Facebook, des profils d'agents et des comptes TikTok par flux rss.app (RSS_FEED_URLS).
// Appelée en POST par le service cron Railway ; GET accepté pour un déclenchement manuel.
export const dynamic = "force-dynamic";
export const GET = handleCron;
export const POST = handleCron;

const FEED_TIMEOUT_MS = 30_000;
// Borne la durée d'un passage : au-delà, le reste est traité au passage suivant.
const MAX_ANALYSES_PER_RUN = 120;

/** Source enregistrée dans l'application : un groupe ou un profil d'agent d'un compte. */
interface SourceRow {
  id: string;
  userId: string;
  name: string;
  aiKey: string | null;
}

type OwnerProfile = { kimi_api_key: string | null } | null;

async function handleCron(request: Request) {
  if (!isAuthorizedCron(request)) {
    return NextResponse.json({ error: "Non autorisé" }, { status: 401 });
  }

  const feedUrls = configuredFeedUrls();
  if (!feedUrls.length) {
    return NextResponse.json({ error: "RSS_FEED_URLS non configuré" }, { status: 503 });
  }

  const client = createServiceClient();
  const reread = new URL(request.url).searchParams.get("reread") === "on";

  // Paiements Mobile Money en ligne : revérifiés ici, toutes les 5 minutes.
  // WHY: sans clé E-Billing le site ne reçoit aucune notification ; cette tâche ouvre l'accès de
  // ceux qui ont payé après avoir fermé la page et clôt les tentatives abandonnées. Elle est
  // accrochée à la collecte, seule tâche planifiée assez fréquente. Jamais bloquante.
  let onlinePayments: Record<string, number | boolean> = {};
  try {
    onlinePayments = await sweepOnlinePayments(client);
    if (onlinePayments.checked || onlinePayments.portalDown) console.log(`[paiement] ${JSON.stringify(onlinePayments)}`);
  } catch (error) {
    console.error("Online payment sweep failed:", error instanceof Error ? error.message : error);
  }
  // Tâches de fond : toutes les 30 min, ou à la demande (?housekeeping=on).
  const housekeeping = new URL(request.url).searchParams.get("housekeeping") === "on" || Date.now() - lastHousekeeping >= HOUSEKEEPING_EVERY_MS;
  if (housekeeping) lastHousekeeping = Date.now();
  const rereadStats: Record<string, number> = {};

  const { data: groupRows } = await client
    .from("facebook_groups")
    .select("id, user_id, group_id, group_name, profiles!inner(kimi_api_key)")
    .eq("is_active", true);

  const { data: agentRows } = await client
    .from("agent_profiles")
    .select("id, user_id, profile_id, profile_name, profiles!inner(kimi_api_key)")
    .eq("is_active", true);

  // Tous les comptes TikTok, y compris désactivés : un compte désactivé à la main n'est pas réinscrit.
  const { data: allTiktokRows } = await client
    .from("tiktok_accounts")
    .select("id, user_id, tiktok_handle, is_active, profiles!inner(kimi_api_key)");
  const tiktokRows = (allTiktokRows || []).filter((t) => t.is_active);

  // Une même source peut être suivie par plusieurs comptes.
  // Clé : « group:<id> », « profile:<id ou nom d'utilisateur> » ou « tiktok:<nom du compte> », en minuscules.
  const sources = new Map<string, SourceRow[]>();
  const addSource = (key: string, row: SourceRow) => sources.set(key, [...(sources.get(key) || []), row]);

  // SECURITY: seules les sources des agents autorisés sont collectées (voir lib/agent-access).
  const allowedAgents = (await fetchAllowedAgentIds()) ?? new Set<string>();
  const isAllowed = (row: { user_id: string }) => allowedAgents.has(row.user_id);

  for (const g of ((groupRows || []) as unknown as { user_id: string }[]).filter(isAllowed) as unknown as { id: string; user_id: string; group_id: string; group_name: string; profiles: OwnerProfile }[]) {
    addSource(`group:${g.group_id}`, { id: g.id, userId: g.user_id, name: g.group_name, aiKey: g.profiles?.kimi_api_key ?? null });
  }
  for (const a of ((agentRows || []) as unknown as { user_id: string }[]).filter(isAllowed) as unknown as { id: string; user_id: string; profile_id: string; profile_name: string; profiles: OwnerProfile }[]) {
    addSource(`profile:${a.profile_id.toLowerCase()}`, { id: a.id, userId: a.user_id, name: a.profile_name, aiKey: a.profiles?.kimi_api_key ?? null });
  }

  const stats = { posts: 0, newAnnonces: 0, duplicates: 0, priceUpdates: 0, mergedExisting: 0, located: 0, unlocated: 0, notRealEstate: 0, outOfArea: 0, known: 0, enriched: 0, imageText: 0, imageNoText: 0, aiErrors: 0, empty: 0, tooOld: 0, expired: 0, rawPostsPurged: 0, deferred: 0 };
  // Diagnostic TikTok : comptes enregistrés, et vidéos présentes dans les flux par compte.
  const tiktokRegistered = new Set<string>();
  const tiktokInFeeds: Record<string, number> = {};
  // Devenir de chaque vidéo TikTok lue (non enregistrée, trop vieille, doublon, nouvelle annonce…).
  const tiktokOutcomes: Record<string, number> = {};
  const unknownTiktok: Record<string, number> = {};
  const countTiktok = (post: FeedPost, outcome: string) => {
    if (post.kind === "tiktok") tiktokOutcomes[outcome] = (tiktokOutcomes[outcome] || 0) + 1;
  };
  for (const t of ((tiktokRows || []) as unknown as { user_id: string }[]).filter(isAllowed) as unknown as { id: string; user_id: string; tiktok_handle: string; profiles: OwnerProfile }[]) {
    const handle = tiktokHandle(t.tiktok_handle);
    if (!handle) continue;
    tiktokRegistered.add(handle);
    addSource(`tiktok:${handle}`, { id: t.id, userId: t.user_id, name: `@${handle}`, aiKey: t.profiles?.kimi_api_key ?? null });
  }

  // Inscription automatique des comptes TikTok présents dans les flux mais absents de l'application.
  // WHY: le bundle rss.app est composé à la main, uniquement de comptes d'agents ; un compte ajouté au
  // bundle sans être saisi dans l'application voyait toutes ses vidéos ignorées. Il est inscrit pour
  // l'agent qui suit déjà les autres comptes TikTok — seulement s'il n'y en a qu'un, sinon on ne sait
  // pas à qui le rattacher. Un compte désactivé à la main n'est jamais réinscrit.
  const disabledTiktok = new Set<string>();
  for (const t of (allTiktokRows || []) as unknown as { tiktok_handle: string; is_active: boolean }[]) {
    if (!t.is_active) disabledTiktok.add(tiktokHandle(t.tiktok_handle));
  }
  const tiktokOwners = new Map<string, string | null>();
  for (const [key, rows] of Array.from(sources.entries())) {
    if (key.startsWith("tiktok:")) for (const row of rows) tiktokOwners.set(row.userId, row.aiKey);
  }
  const autoOwner = tiktokOwners.size === 1 ? Array.from(tiktokOwners.entries())[0] : null;
  const autoRegistered: string[] = [];
  const registerTiktok = async (rawHandle: string): Promise<SourceRow[] | undefined> => {
    const handle = tiktokHandle(rawHandle);
    if (!autoOwner || !handle || disabledTiktok.has(handle)) return undefined;
    const [userId, aiKey] = autoOwner;
    const { data, error } = await client
      .from("tiktok_accounts")
      .insert({ user_id: userId, tiktok_handle: handle, tiktok_url: `https://www.tiktok.com/@${handle}` })
      .select("id")
      .single();
    if (error || !data) {
      // Échec : on n'y revient pas à chaque vidéo du passage.
      disabledTiktok.add(handle);
      console.error(`[rss] tiktok inscription de @${handle} impossible : ${error?.message ?? "erreur"}`);
      return undefined;
    }
    const row: SourceRow = { id: data.id as string, userId, name: `@${handle}`, aiKey };
    addSource(`tiktok:${handle}`, row);
    tiktokRegistered.add(handle);
    autoRegistered.push(handle);
    console.log(`[rss] tiktok compte @${handle} inscrit automatiquement`);
    return [row];
  };

  const unknownSources: Record<string, number> = {};
  const touchedAgents = new Set<string>();
  const touchedTiktok = new Set<string>();
  const feeds: { items: number; spanMinutes: number | null; possibleGap: boolean; error?: string }[] = [];
  const shapes: ReturnType<typeof feedShape>[] = [];
  const touchedGroups = new Set<string>();
  // Messages d'erreur distincts de l'IA, avec leur nombre : sans eux un échec en série est illisible.
  const aiErrorMessages: Record<string, number> = {};
  let analyses = 0;

  // Dédoublonnage : on commence par fusionner les doublons déjà en base, puis chaque
  // nouvelle publication est comparée aux annonces récentes de son compte.
  const dedupe = new DedupeIndex();
  const accountIds = new Set<string>();
  for (const list of Array.from(sources.values())) for (const row of list) accountIds.add(row.userId);
  if (housekeeping) {
    for (const userId of Array.from(accountIds)) stats.mergedExisting += await mergeExistingDuplicates(client, dedupe, userId);
  }

  for (const feedUrl of feedUrls) {
    let posts: FeedPost[];
    try {
      const response = await fetch(feedUrl, {
        headers: { Accept: "application/json" },
        cache: "no-store",
        signal: AbortSignal.timeout(FEED_TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const json = await response.json();
      // Forme du flux (champs présents, longueurs), sans contenu : repère un flux qui tronque les textes.
      shapes.push(feedShape(json));
      posts = parseFeed(json);
    } catch (error) {
      // L'adresse du flux n'est pas journalisée : elle donne accès au flux à qui la connaît.
      feeds.push({ items: 0, spanMinutes: null, possibleGap: false, error: error instanceof Error ? error.message : "erreur" });
      continue;
    }

    const times = posts.map((p) => (p.publishedAt ? Date.parse(p.publishedAt) : NaN)).filter((t) => !Number.isNaN(t));
    const spanMinutes = times.length > 1 ? Math.round((Math.max(...times) - Math.min(...times)) / 60_000) : null;
    // Si la plus ancienne publication du flux n'avait jamais été vue, des publications
    // encore plus anciennes ont pu sortir du flux avant d'être lues. Une publication déjà
    // vue mais retentée après une erreur IA ne compte pas : elle donnait de fausses alertes.
    let oldestChecked = false;
    let oldestWasNew = false;
    // Même texte publié plusieurs fois de suite par le même auteur : analysé une seule fois.
    const seenTexts = new Set<string>();

    for (const post of posts) {
      stats.posts++;
      const sourceKey = `${post.kind}:${post.sourceId.toLowerCase()}`;
      if (post.kind === "tiktok") {
        const handle = post.sourceId.toLowerCase();
        tiktokInFeeds[handle] = (tiktokInFeeds[handle] || 0) + 1;
      }
      let owners = sources.get(sourceKey);
      if (!owners?.length && post.kind === "tiktok") owners = await registerTiktok(post.sourceId);
      if (!owners?.length) {
        // Pour un profil, on ajoute le nom de l'auteur : c'est lui qu'il faut enregistrer comme agent.
        const label = post.kind === "profile" ? `${sourceKey} (${post.author || "?"})` : sourceKey;
        unknownSources[label] = (unknownSources[label] || 0) + 1;
        if (post.kind === "tiktok") unknownTiktok[post.sourceId.toLowerCase()] = (unknownTiktok[post.sourceId.toLowerCase()] || 0) + 1;
        countTiktok(post, "compte_non_enregistre");
        continue;
      }
      // Un post TikTok sans légende reste analysable : son annonce est écrite sur l'image.
      if (!post.text && !(post.kind === "tiktok" && post.images.length)) {
        stats.empty++;
        countTiktok(post, "vide");
        continue;
      }
      // Publication de plus de 60 heures (durée de vie d'une annonce) : ni analysée ni enregistrée.
      if (isExpired({ fb_posted_at: post.publishedAt })) {
        stats.tooOld++;
        countTiktok(post, "trop_ancienne");
        continue;
      }

      // TikTok : la légende (mots-dièse) se répète d'une vidéo à l'autre sans décrire le même bien,
      // chaque vidéo est donc traitée.
      const textKey = post.kind === "tiktok" ? `${sourceKey}:${post.postId}` : `${sourceKey}:${post.author}:${post.text}`;
      const repeated = seenTexts.has(textKey);
      seenTexts.add(textKey);

      for (const source of owners) {
        (post.kind === "group" ? touchedGroups : post.kind === "profile" ? touchedAgents : touchedTiktok).add(source.id);
        if (repeated) {
          stats.known++;
          countTiktok(post, "deja_vue");
          continue;
        }
        if (!isAIConfigured(source.aiKey)) {
          stats.aiErrors++;
          countTiktok(post, "ia_non_configuree");
          continue;
        }
        // Déjà connue et texte pas plus long qu'au dernier passage : résultat identique, sans requête.
        const knownKey = `${source.userId}:${post.postId}`;
        if (!reread && (knownPosts.get(knownKey) ?? -1) >= post.text.length) {
          stats.known++;
          countTiktok(post, "deja_vue");
          oldestChecked = true;
          continue;
        }
        if (analyses >= MAX_ANALYSES_PER_RUN) {
          stats.deferred++;
          countTiktok(post, "reportee");
          continue;
        }

        let tiktokDetail = "";
        const input: Parameters<typeof ingestPost>[1] = {
          userId: source.userId,
          sourceType: post.kind,
          sourceRowId: post.kind === "tiktok" ? null : source.id,
          authorId: post.kind === "profile" ? post.sourceId : null,
          postId: post.postId,
          url: post.url,
          // Convention de l'application pour TikTok : l'auteur est le nom du compte précédé de « @ ».
          author: post.kind === "tiktok" ? source.name : post.author,
          text: post.text,
          images: post.images,
          publishedAt: post.publishedAt,
          legacyAiKey: source.aiKey,
          // Vidéo TikTok écartée autrefois comme non immobilière : réanalysée une fois.
          retryRejected: post.kind === "tiktok" && !retriedRejected.has(knownKey),
          onDetail: (detail) => {
            if (post.kind === "tiktok") tiktokDetail = detail;
          },
          onFirstSeen: () => {
            if (!oldestChecked) oldestWasNew = true;
          },
          onImageText: ({ found }) => {
            if (found) stats.imageText++;
            else stats.imageNoText++;
          },
          onNewAnnonce: ({ located }) => {
            if (located) stats.located++;
            else stats.unlocated++;
          },
          onAiError: (message) => {
            const key = message.slice(0, 220);
            aiErrorMessages[key] = (aiErrorMessages[key] || 0) + 1;
          },
        };
        const status = await ingestPost(client, input, dedupe);
        countTiktok(post, status);
        if (post.kind === "tiktok") {
          if (retriedRejected.size >= KNOWN_CACHE_MAX) retriedRejected.clear();
          retriedRejected.add(knownKey);
          // Une ligne par vidéo traitée (hors « déjà connue ») : dit ce qu'elle est devenue et pourquoi.
          if (status !== "known") console.log(`[rss] tiktok video ${source.name} ${post.postId} → ${status}${tiktokDetail ? ` (${tiktokDetail})` : ""}`);
        }

        // Relecture ponctuelle (?reread=on) des images TikTok vues avant la lecture des images.
        if (reread && status === "known" && post.kind === "tiktok") {
          const result = await rereadTiktokImages(client, input, dedupe);
          rereadStats[result] = (rereadStats[result] || 0) + 1;
          if (result !== "skipped") analyses++;
        }

        oldestChecked = true;
        if (status === "known" || status === "enriched" || status === "duplicate") rememberKnown(knownKey, post.text.length);
        if (status === "known") stats.known++;
        else if (status === "enriched") {
          analyses++;
          stats.enriched++;
        }
        // Doublon : le plus souvent repéré par le texte, sans analyse IA.
        else if (status === "duplicate") stats.duplicates++;
        else {
          analyses++;
          if (status === "new_annonce") stats.newAnnonces++;
          else if (status === "not_real_estate") stats.notRealEstate++;
          else if (status === "out_of_area") stats.outOfArea++;
          else if (status === "price_update") stats.priceUpdates++;
          else stats.aiErrors++;
        }
      }
    }

    feeds.push({ items: posts.length, spanMinutes, possibleGap: oldestWasNew });
  }

  // Rattrapage : publications mémorisées restées en attente ou en erreur, même sorties du flux.
  const recordAiError = (message: string) => {
    const key = message.slice(0, 220);
    aiErrorMessages[key] = (aiErrorMessages[key] || 0) + 1;
  };
  const reprocessed = await reprocessPending(client, MAX_ANALYSES_PER_RUN - analyses, recordAiError, dedupe);

  if (touchedGroups.size) {
    await client
      .from("facebook_groups")
      .update({ last_scraped_at: new Date().toISOString() })
      .in("id", Array.from(touchedGroups));
  }
  if (touchedAgents.size) {
    await client
      .from("agent_profiles")
      .update({ last_scraped_at: new Date().toISOString() })
      .in("id", Array.from(touchedAgents));
  }
  if (touchedTiktok.size) {
    await client
      .from("tiktok_accounts")
      .update({ last_scraped_at: new Date().toISOString() })
      .in("id", Array.from(touchedTiktok));
  }

  let verify: Record<string, unknown> = { skipped: "prochain passage de fond" };
  let photos = { stored: 0, dead: 0, failed: 0 };
  if (housekeeping) {
    // Annonces de plus de 60 heures : archivées (les favoris sont laissés).
    try {
      stats.expired = await archiveExpired(client);
    } catch (error) {
      console.error("Expiry archive failed:", error instanceof Error ? error.message : error);
    }

    // Publications brutes traitées de plus de 7 jours : supprimées (la base est une petite machine).
    try {
      stats.rawPostsPurged = await purgeProcessedRawPosts(client);
      if (stats.rawPostsPurged) console.log(`[rss] purge raw_posts ${stats.rawPostsPurged}`);
    } catch (error) {
      console.error("Raw posts purge failed:", error instanceof Error ? error.message : error);
    }

    // Relecture RapidAPI de l'annonce la plus douteuse, plafonnée par jour (RAPIDAPI_AUTO_PER_DAY).
    // Avant la copie des photos, pour que l'album récupéré soit copié dans le même passage.
    try {
      verify = await autoVerify(client, allowedAgents);
    } catch (error) {
      verify = { error: error instanceof Error ? error.message : "erreur" };
    }

    // Copie permanente des photos : les liens Facebook et TikTok expirent en quelques jours.
    try {
      photos = await persistPhotos(client, MAX_PHOTOS_PER_RUN);
    } catch (error) {
      console.error("Photo copy failed:", error instanceof Error ? error.message : error);
    }
  }

  // WHY: la réponse complète dépasse la taille d'une ligne de journal Railway et n'apparaît pas ;
  // ce résumé court permet de suivre la collecte TikTok dans les journaux du service web.
  console.log(`[rss] tiktok ${JSON.stringify({ comptes: tiktokRegistered.size, videosParCompte: tiktokInFeeds, comptesNonEnregistres: unknownTiktok, devenir: tiktokOutcomes })}`);

  return NextResponse.json({ success: true, housekeeping, onlinePayments, cachedKnown: knownPosts.size, ...stats, reprocessed, photos, verify, feeds, shapes, unknownSources, aiErrorMessages,
    tiktok: { registered: Array.from(tiktokRegistered).sort(), autoRegistered, inFeeds: tiktokInFeeds, unknown: unknownTiktok, outcomes: tiktokOutcomes },
    ...(reread ? { reread: rereadStats } : {}),
  });
}
