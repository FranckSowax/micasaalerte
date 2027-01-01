import { createServiceClient } from "@/lib/supabase/server";
import { fetchAllowedAgentIds } from "@/lib/agent-access";
import { emailMessageId, planAlertEmail, PUSH_MESSAGE_ID } from "@/lib/alert-email";
import { isExpired } from "@/lib/annonce-lifetime";
import { clientLink, generateAccessToken } from "@/lib/client-access";
import { formatAccessEndedMessage, formatClientLinkMessage, sendWhatsAppMessage, isWahaConfigured, clientLinkImage, messagingChannel } from "@/lib/whatsapp";
import { expiryEmailAllowed, needsExpiryNotice, neverActivated, planOffer, subscriptionState, SUBSCRIPTION_PLANS } from "@/lib/subscription";
import {
  DEFAULT_MAX_ALERTS_PER_DAY,
  isQuietHour,
  quietWindow,
  matchDemand,
  shouldSend,
  shouldSendForCheck,
  startOfLocalDayIso,
} from "@/lib/matching";
import { sendEmail } from "@/lib/email";
import { messageToEmail } from "@/lib/email-format";
import { isAuthorizedCron } from "@/lib/cron-auth";
import { applyLearning } from "@/lib/learning";
import { pushConfig, pushToDemand, webPushSender } from "@/lib/push";
import { annonceLink } from "@/lib/client-queue";
import { planNotifications } from "@/lib/push-payload";
import { loadLearnedProfile } from "@/lib/selection";
import { normalizeText } from "@/lib/extraction";
import { sleep } from "@/lib/rate-limit";
import { NextResponse } from "next/server";
import type { Annonce, ClientDemand } from "@/types/database";

// Alertes aux abonnés, à lancer toutes les heures.
// Pour chaque abonné dont l'accès est en cours (période payée, ou essai commencé avant le 29/11/2026) : on cherche
// les annonces récentes qui correspondent à ses critères et qu'il n'a pas encore reçues, on
// les ajoute à son espace personnel, puis on le prévient : notification de l'application, sinon
// e-mail avec son lien (un toutes les 4 heures au plus, voir lib/alert-email). Pas de message s'il n'y a rien de nouveau. Un abonné dont l'accès est terminé ne
// reçoit plus d'annonces : il est prévenu une fois, avec le lien pour renouveler.
// Appelée en POST par un service cron ; GET accepté aussi pour un déclenchement manuel.
export const dynamic = "force-dynamic";
export const GET = handleCron;
export const POST = handleCron;

const RECENT_ANNONCES = 200;

type Supabase = ReturnType<typeof createServiceClient>;

function versionOf(annonce: Annonce): number {
  const details = (annonce as unknown as { details?: { version?: unknown } }).details;
  return typeof details?.version === "number" ? details.version : 1;
}

/** Lien personnel : créé au premier besoin, puis réutilisé. Null si la migration SQL manque. */
async function ensureToken(supabase: Supabase, demand: ClientDemand): Promise<string | null> {
  if (demand.access_token) return demand.access_token;
  const token = generateAccessToken();
  const { error } = await supabase.from("client_demands").update({ access_token: token }).eq("id", demand.id);
  return error ? null : token;
}

async function handleCron(request: Request) {
  if (!isAuthorizedCron(request)) {
    return NextResponse.json({ error: "Non autorisé" }, { status: 401 });
  }

  if (!isWahaConfigured()) {
    return NextResponse.json({ error: "Aucun canal d'envoi configuré (application ou WhatsApp)" }, { status: 503 });
  }

  const supabase = createServiceClient();
  const now = new Date();
  const dayStart = startOfLocalDayIso(now);
  // Test manuel : `?quiet=off` ignore la plage silencieuse pour ce passage (toujours avec le secret du cron).
  const ignoreQuiet = new URL(request.url).searchParams.get("quiet") === "off";
  const resendLink = new URL(request.url).searchParams.get("resend") === "on";

  const { data: allDemands } = await supabase.from("client_demands").select("*").eq("is_active", true);
  // SECURITY: seuls les abonnés des agents autorisés reçoivent des alertes (voir lib/agent-access).
  const allowedAgents = await fetchAllowedAgentIds();
  const demands = (allDemands || []).filter((d) => allowedAgents?.has(d.user_id as string));

  if (!demands?.length) {
    return NextResponse.json({ message: "No active demands" });
  }

  // Diagnostic : `?explain=on` n'envoie rien. Pour chaque client, il rend ses critères et, pour ses
  // dernières annonces reçues, le résultat du matching recalculé. Ni nom ni numéro dans la réponse.
  if (new URL(request.url).searchParams.get("explain") === "on") {
    const report = [];
    for (const d of demands) {
      const demand = d as unknown as ClientDemand;
      const { data: sends } = await supabase
        .from("client_demand_sends")
        .select("*")
        .eq("demand_id", demand.id)
        .order("sent_at", { ascending: false })
        .limit(40);
      const ids = (sends || []).map((s) => s.annonce_id as string);
      const { data: rows } = ids.length ? await supabase.from("annonces").select("*").in("id", ids) : { data: [] };
      const byId = new Map(((rows || []) as unknown as Annonce[]).map((a) => [a.id, a]));

      // Bilan sur les annonces récentes du compte : combien partiraient, combien sont retenues,
      // et quel critère en écarte le plus (« aUnCritere » = écartées par ce seul critère).
      const { data: recentRows } = await supabase
        .from("annonces")
        .select("*")
        .eq("user_id", demand.user_id)
        .eq("ai_is_real_estate", true)
        .neq("status", "archived")
        .order("created_at", { ascending: false })
        .limit(RECENT_ANNONCES);
      const recent = ((recentRows || []) as unknown as Annonce[]).filter((a) => !isExpired(a, now));
      const sentIds = new Set(ids);
      const bilan = { annonces: recent.length, depuis: recent[recent.length - 1]?.created_at ?? null, dejaRecues: 0, aEnvoyer: 0, aVerifier: 0, scoreInsuffisant: 0 };
      const ecartees: Record<string, number> = {};
      const aUnCritere: Record<string, number> = {};
      for (const annonce of recent) {
        if (sentIds.has(annonce.id)) {
          bilan.dejaRecues++;
          continue;
        }
        const m = matchDemand(annonce, demand);
        if (!m.eligible) {
          for (const reason of m.blockedBy) ecartees[reason] = (ecartees[reason] || 0) + 1;
          if (m.blockedBy.length === 1) aUnCritere[m.blockedBy[0]] = (aUnCritere[m.blockedBy[0]] || 0) + 1;
        } else if (m.needsReview) bilan.aVerifier++;
        else if (shouldSend(m, demand)) bilan.aEnvoyer++;
        else bilan.scoreInsuffisant++;
      }

      report.push({
        numero: `…${String(demand.client_phone).slice(-4)}`,
        acces: subscriptionState(demand, now).status,
        modeAlerte: demand.alert_mode ?? null,
        bilan,
        ecartees,
        aUnCritere,
        criteria: {
          offre: demand.filter_type_offre,
          bien: demand.filter_type_bien,
          prixMin: demand.filter_prix_min,
          prixMax: demand.filter_prix_max,
          chambresMin: demand.filter_nb_chambres_min,
          ville: demand.filter_ville,
          quartiers: (demand.filter_quartiers || []).length,
          secteur: typeof demand.geo_lat === "number" ? `${demand.geo_radius_km ?? "?"} km` : null,
          exigences: demand.exigences,
        },
        // Envois récents, compacts : repère une même annonce (ou un même texte) reçue plusieurs fois.
        sent: (sends || []).map((s) => {
          const annonce = byId.get(s.annonce_id as string);
          return {
            a: String(s.annonce_id).slice(0, 8),
            v: s.annonce_version ?? 1,
            at: String(s.sent_at || "").slice(5, 16),
            st: `${s.status}/${s.client_status ?? "?"}`,
            via: s.message_id === "review_dismissed" ? "écartée" : String(s.message_id || "").slice(0, 16),
            post: annonce ? String(annonce.fb_post_id || "").slice(-10) : "absente",
            cree: annonce ? String(annonce.created_at || "").slice(5, 16) : null,
            doutes: annonce ? matchDemand(annonce, demand).decisiveDoubts : null,
            texte: annonce ? normalizeText(annonce.raw_text || "").slice(0, 50) : null,
          };
        }),
        // Annonces récentes du compte dont le texte est identique (republications non fusionnées).
        textesRepetes: Object.entries(
          recent.reduce<Record<string, string[]>>((acc, a) => {
            const key = normalizeText(a.raw_text || "").slice(0, 80);
            if (key) (acc[key] = acc[key] || []).push(`${a.id.slice(0, 8)}@${String(a.created_at).slice(5, 16)}`);
            return acc;
          }, {})
        )
          .filter(([, list]) => list.length > 1)
          .map(([texte, list]) => ({ texte: texte.slice(0, 50), annonces: list })),
      });
    }
    return NextResponse.json({ explain: report });
  }

  // Test manuel : `?resend=on` renvoie simplement son lien au client, sans nouvelle annonce.
  // WHY: réservé à une base à un seul client actif, pour ne jamais écrire à tous les abonnés.
  if (resendLink) {
    if (demands.length > 1) return NextResponse.json({ error: "resend refusé : plusieurs clients actifs" }, { status: 409 });
    const demand = demands[0] as unknown as ClientDemand;
    const token = await ensureToken(supabase, demand);
    if (!token) return NextResponse.json({ error: "Migration SQL requise" }, { status: 500 });
    const sent = await sendWhatsAppMessage(
      demand.client_phone,
      formatClientLinkMessage({ name: demand.client_name, link: clientLink(token), resend: true }),
      { image: await clientLinkImage() }
    );
    return NextResponse.json({ success: sent.success, linksResent: sent.success ? 1 : 0 }, { status: sent.success ? 200 : 502 });
  }

  // Photo des messages WhatsApp (Paramètres), lue une fois pour toute la tournée.
  const linkImage = await clientLinkImage();
  // Notifications de l'application : actives seulement si les clés VAPID sont configurées.
  const appChannel = messagingChannel() === "app";
  const vapid = pushConfig();
  const pushSender = vapid ? webPushSender(vapid) : null;
  const byUser = new Map<string, ClientDemand[]>();
  for (const d of demands) {
    const demand = d as unknown as ClientDemand;
    byUser.set(demand.user_id, [...(byUser.get(demand.user_id) || []), demand]);
  }

  const stats = {
    clients: demands.length,
    messagesSent: 0,
    /** Abonnés prévenus par une notification de l'application, sans autre message. */
    pushSent: 0,
    /** Abonnés prévenus par e-mail, faute de notification. */
    emailSent: 0,
    /** Abonnés dont les annonces ont été ajoutées à l'espace sans aucun signal (ni notification, ni e-mail). */
    unnotified: 0,
    annoncesAdded: 0,
    heldForReview: 0,
    sentForCheck: 0,
    learningClients: 0,
    skippedQuiet: 0,
    capped: 0,
    expired: 0,
    expiryNotices: 0,
    failed: 0,
    migrationNeeded: false,
  };

  for (const [userId, userDemands] of Array.from(byUser.entries())) {
    // Préfiltrage SQL : annonces immobilières récentes et non archivées du compte. Les critères
    // de l'abonné sont ensuite appliqués par matchDemand (bloquants, distance, score).
    const { data: rows } = await supabase
      .from("annonces")
      .select("*")
      .eq("user_id", userId)
      .eq("ai_is_real_estate", true)
      .neq("status", "archived")
      .order("created_at", { ascending: false })
      .limit(RECENT_ANNONCES);

    // Annonces de plus de 60 heures : plus envoyées, même avant leur archivage par la collecte.
    const annonces = ((rows || []) as unknown as Annonce[]).filter((a) => !isExpired(a, now));

    for (const demand of userDemands) {
      if (!ignoreQuiet && isQuietHour(now, ...quietWindow(demand))) {
        stats.skippedQuiet++;
        continue;
      }

      // Accès terminé (essai ou abonnement) : plus d'annonces, un seul message pour renouveler.
      if (subscriptionState(demand, now).status === "expired") {
        stats.expired++;
        if (!needsExpiryNotice(demand, now)) continue;
        const token = await ensureToken(supabase, demand);
        if (!token) {
          stats.migrationNeeded = true;
          continue;
        }
        const notice = await sendWhatsAppMessage(
          demand.client_phone,
          formatAccessEndedMessage({
            name: demand.client_name,
            trial: !demand.paid_until,
            neverActive: neverActivated(demand),
            link: clientLink(token),
            offers: SUBSCRIPTION_PLANS.map(planOffer),
          }),
          // Sans notification remise, l'e-mail prend le relais : sinon l'abonné ne sait pas qu'il doit renouveler.
          { emailFallback: expiryEmailAllowed(demand, now) }
        );
        if (notice.success) {
          await supabase.from("client_demands").update({ expiry_notified_at: now.toISOString() }).eq("id", demand.id);
          stats.expiryNotices++;
          await sleep(1000);
        } else {
          stats.failed++;
        }
        continue;
      }

      if (!annonces.length) continue;

      const { data: sends } = await supabase.from("client_demand_sends").select("*").eq("demand_id", demand.id);

      // Clé d'unicité abonné + annonce + version : une annonce dont le prix a changé (nouvelle
      // version) peut être signalée une fois de plus, jamais deux fois la même version.
      const alreadySent = new Set((sends || []).map((s) => `${s.annonce_id}:${s.annonce_version ?? 1}`));
      const addedToday = (sends || []).filter(
        (s) => s.status !== "failed" && typeof s.sent_at === "string" && s.sent_at >= dayStart
      ).length;

      // Résumé quotidien : un seul message par jour.
      if (demand.alert_mode === "digest" && addedToday > 0) continue;

      // Apprentissage : le score tient compte des avis déjà donnés par cet abonné.
      const profile = await loadLearnedProfile(supabase, (sends || []) as Record<string, unknown>[]);
      if (profile.samples) stats.learningClients++;

      const candidates: { annonce: Annonce; score: number }[] = [];
      for (const annonce of annonces) {
        if (alreadySent.has(`${annonce.id}:${versionOf(annonce)}`)) continue;
        const match = applyLearning(matchDemand(annonce, demand), annonce, profile);
        if (!match.eligible) continue;
        if (match.needsReview) {
          // Une seule information manquante : l'annonce part chez l'abonné, qui la trouve dans son
          // mention « À vérifier ». Plus d'un manque, ou annonce presque vide : elle reste chez l'agent.
          if (shouldSendForCheck(match, demand)) {
            candidates.push({ annonce, score: match.score });
            stats.sentForCheck++;
          } else {
            stats.heldForReview++;
          }
          continue;
        }
        if (shouldSend(match, demand)) candidates.push({ annonce, score: match.score });
      }
      if (!candidates.length) continue;
      candidates.sort((a, b) => b.score - a.score);

      // Toutes les annonces en attente partent d'un coup : l'alerte est un seul message avec un lien,
      // il n'y a donc plus de rafale à éviter. Seul reste le plafond quotidien, filet de sécurité
      // contre des critères trop larges ou un emballement de la collecte.
      // WHY: Math.max — les abonnés existants ont encore l'ancien plafond (30) enregistré en base ;
      // le minimum du code s'applique tant que la base n'est pas mise à jour.
      const dailyCap = Math.max(demand.max_alerts_per_day ?? DEFAULT_MAX_ALERTS_PER_DAY, DEFAULT_MAX_ALERTS_PER_DAY);
      const remaining = Math.max(0, dailyCap - addedToday);
      const picked = candidates.slice(0, remaining).map((c) => c.annonce);
      if (candidates.length > picked.length) stats.capped += candidates.length - picked.length;
      if (!picked.length) continue;

      const token = await ensureToken(supabase, demand);
      if (!token) {
        // Colonne access_token absente : la migration SQL n'a pas été exécutée.
        stats.migrationNeeded = true;
        continue;
      }

      // WHY: on envoie d'abord, on enregistre ensuite. Si l'envoi échoue, rien n'est marqué
      // comme reçu et les mêmes annonces seront proposées au passage suivant.
      // Application installée avec les notifications : une notification par annonce.
      const pushed = pushSender ? await pushToDemand(supabase, demand.id, planNotifications(picked, clientLink(token)), pushSender) : null;
      let messageId: string | null = null;
      if (pushed?.delivered) {
        stats.pushSent++;
        messageId = PUSH_MESSAGE_ID;
      } else if (appChannel) {
        // WHY: sans WhatsApp, l'espace de l'abonné fait foi : les annonces y sont ajoutées même si
        // aucun signal ne part. Sans appareil abonné aux notifications, un e-mail le prévient.
        const plan = planAlertEmail(demand.client_email, sends || [], picked.length, now);
        const mail = plan
          ? await sendEmail(plan.to, messageToEmail(formatClientLinkMessage({ name: demand.client_name, count: plan.count, link: annonceLink(clientLink(token), picked[0].id) })))
          : null;
        if (mail?.success) {
          messageId = emailMessageId(mail.messageId);
          stats.emailSent++;
          await sleep(1000); // Espace les e-mails : Resend limite le nombre d'envois par seconde
        } else {
          if (mail) {
            stats.failed++;
            console.error(`[alertes] e-mail non envoyé : ${mail.error}`);
          }
          stats.unnotified++;
        }
      } else {
        // Ancien canal : le message WhatsApp avec le lien.
        const result = await sendWhatsAppMessage(
          demand.client_phone,
          formatClientLinkMessage({ name: demand.client_name, count: picked.length, link: clientLink(token) }),
          { image: linkImage }
        );
        if (!result.success) {
          stats.failed++;
          continue;
        }
        messageId = result.messageId || null;
        stats.messagesSent++;
        await sleep(1000); // Espace les messages : ménage le numéro WhatsApp
      }

      for (const annonce of picked) {
        const row = { demand_id: demand.id, annonce_id: annonce.id, message_id: messageId, status: "sent" };
        const version = versionOf(annonce);
        if (version === 1) {
          await supabase.from("client_demand_sends").insert(row);
        } else {
          const { error } = await supabase.from("client_demand_sends").insert({ ...row, annonce_version: version });
          // Base sans la colonne annonce_version : on enregistre quand même.
          if (error) await supabase.from("client_demand_sends").insert(row);
        }
      }
      stats.annoncesAdded += picked.length;
    }
  }

  return NextResponse.json({ success: true, ...stats });
}
