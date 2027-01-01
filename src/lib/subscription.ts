// Abonnement d'un client, payé avant de recevoir les annonces.
// Depuis le 25/12/2026, promo à prix unique : 1 semaine pour 1 000 FCFA, seule formule proposée.
// Hors promo : 1 jour, 7 jours ou 30 jours. Plus d'essai gratuit depuis le 29/11/2026 ; les essais
// déjà commencés vont à leur terme (statut « trial »).
// Règles pures (sans base ni réseau) pour être testées et partagées entre le cron,
// l'espace client et l'écran d'administration.

/**
 * Promo à prix unique : 1 semaine à 1 000 FCFA, sans autre formule.
 * Passer à false pour revenir aux formules 1 jour / 7 jours / 30 jours.
 */
export const OPENING_PROMO = true;
const PROMO_NOTE = "Promo prix unique";

export interface SubscriptionPlan {
  id: "day" | "week" | "month";
  label: string;
  price: number;
  /** Jours de réception réellement accordés (promo comprise). */
  days: number;
  note?: string;
}

const REGULAR_PLANS: readonly SubscriptionPlan[] = [
  { id: "day", label: "1 jour", price: 1000, days: 1 },
  { id: "week", label: "7 jours", price: 5000, days: 7 },
  { id: "month", label: "30 jours", price: 15000, days: 30 },
];

const PROMO_PLANS: readonly SubscriptionPlan[] = [
  { id: "week", label: "1 semaine", price: 1000, days: 7, note: PROMO_NOTE },
];

export const SUBSCRIPTION_PLANS: readonly SubscriptionPlan[] = OPENING_PROMO ? PROMO_PLANS : REGULAR_PLANS;

/** Identifiants acceptés par les API : « day » et « month » restent acceptés (anciennes pages) et retombent sur la formule d'entrée. */
export const PLAN_IDS = ["day", "week", "month"] as const;
export const DEFAULT_PLAN = SUBSCRIPTION_PLANS[0];

/** Formule d'entrée, pour les textes « à partir de ». */
export const SUBSCRIPTION_PRICE_FCFA = DEFAULT_PLAN.price;
export const SUBSCRIPTION_DAYS = DEFAULT_PLAN.days;

/**
 * Champs d'accès d'une nouvelle demande : aucun essai, l'accès s'ouvre au premier paiement.
 * WHY: la colonne trial_ends_at vaut par défaut « maintenant + 24 h » dans les bases non migrées ;
 * on la fixe explicitement à la création pour ne pas dépendre du script SQL.
 *
 * @example supabase.from("client_demands").insert({ ...fields, ...newDemandAccess() })
 */
export function newDemandAccess(now: Date = new Date(), options: { notified?: boolean } = {}): Record<string, string> {
  const iso = now.toISOString();
  // notified : un message invitant à payer vient d'être envoyé (ou l'agent s'en charge), le cron
  // n'envoie donc pas le message « accès terminé » juste après l'inscription.
  return options.notified ? { trial_ends_at: iso, expiry_notified_at: iso } : { trial_ends_at: iso };
}

/** Formule correspondant à un identifiant ; la formule d'entrée (la moins chère) par défaut. */
export function findPlan(id: string | null | undefined): SubscriptionPlan {
  return SUBSCRIPTION_PLANS.find((plan) => plan.id === id) ?? DEFAULT_PLAN;
}

/**
 * Formule en une ligne, pour les écrans et les messages WhatsApp.
 *
 * @example planOffer(findPlan("week")) // "1 semaine : 1 000 FCFA (promo prix unique)"
 */
export function planOffer(plan: SubscriptionPlan): string {
  // Espace simple comme séparateur de milliers : lisible partout, y compris sur WhatsApp.
  const price = plan.price.toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  const promo = plan.note === PROMO_NOTE ? " (promo prix unique)" : "";
  return `${plan.label} : ${price} FCFA${promo}`;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export type SubscriptionStatus = "trial" | "active" | "expired";

export interface SubscriptionFields {
  /** Fin de l'essai gratuit. Absent (undefined) si la migration SQL n'a pas été exécutée. */
  trial_ends_at?: string | null;
  /** Fin de la période payée en cours. */
  paid_until?: string | null;
  /** Dernier message « abonnement terminé » envoyé. */
  expiry_notified_at?: string | null;
  /** Numéro WhatsApp de l'abonné : sert à reconnaître les accès illimités (UNLIMITED_PHONES). */
  client_phone?: string | null;
  /** Date d'inscription : distingue un inscrit sans essai d'un essai terminé. */
  created_at?: string | null;
}

export interface SubscriptionState {
  status: SubscriptionStatus;
  /** Fin de la période en cours, ou de la dernière période si l'accès est expiré. */
  endsAt: string | null;
  /** Accès illimité (démonstration, équipe) : pas de date de fin. */
  unlimited?: boolean;
}

const digits = (v: string | null | undefined) => (v || "").replace(/\D/g, "");

/**
 * Numéros à accès illimité (démonstration, équipe), lus dans la variable UNLIMITED_PHONES
 * (séparés par des virgules ou des espaces). WHY: les numéros restent hors du code et du dépôt public.
 *
 * @example unlimitedPhones({ UNLIMITED_PHONES: "+241 07 00 00 01, +33 6 00 00 00 02" })
 */
export function unlimitedPhones(env: Record<string, string | undefined> = typeof process !== "undefined" ? process.env : {}): Set<string> {
  return new Set((env.UNLIMITED_PHONES || "").split(/[,;\n]+/).map(digits).filter((d) => d.length >= 8));
}

function toMs(value: string | null | undefined): number | null {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

/**
 * État de l'abonnement d'un client à un instant donné.
 * Une période payée prime sur l'essai. Sans les colonnes d'abonnement (base non migrée),
 * le client reste servi comme avant.
 *
 * @example subscriptionState(demand).status === "expired"
 */
export function subscriptionState(demand: SubscriptionFields, now: Date = new Date(), unlimited: Set<string> = unlimitedPhones()): SubscriptionState {
  const phone = digits(demand.client_phone);
  if (phone && unlimited.has(phone)) return { status: "active", endsAt: null, unlimited: true };
  if (demand.trial_ends_at === undefined && demand.paid_until === undefined) {
    return { status: "active", endsAt: null };
  }
  const nowMs = now.getTime();
  const paid = toMs(demand.paid_until);
  const trial = toMs(demand.trial_ends_at);

  if (paid !== null && paid > nowMs) return { status: "active", endsAt: new Date(paid).toISOString() };
  if (trial !== null && trial > nowMs) return { status: "trial", endsAt: new Date(trial).toISOString() };

  const last = Math.max(paid ?? 0, trial ?? 0);
  return { status: "expired", endsAt: last > 0 ? new Date(last).toISOString() : null };
}

const HOUR_MS = 60 * 60 * 1000;

/**
 * Inscrit qui n'a jamais eu d'accès : ni paiement, ni essai (inscription sans gratuité).
 * Sert aux textes « activez votre accès » au lieu de « votre accès est terminé ».
 *
 * @example neverActivated({ created_at: "2026-11-29T10:00:00Z", trial_ends_at: "2026-11-29T10:00:00Z", paid_until: null }) // true
 */
export function neverActivated(demand: SubscriptionFields): boolean {
  if (demand.paid_until) return false;
  const trial = toMs(demand.trial_ends_at);
  if (trial === null) return demand.trial_ends_at === null;
  const created = toMs(demand.created_at);
  // Essai de moins d'une heure : inscription sans gratuité (fin d'essai fixée à l'inscription).
  return created !== null && trial - created < HOUR_MS;
}

/**
 * Nouvelle date de fin après un paiement. Les jours payés s'ajoutent à ce qui reste
 * (essai ou abonnement en cours) : payer en avance ne fait rien perdre au client.
 *
 * @example extendPaidUntil(demand) // maintenant + 2 jours si l'accès est expiré
 */
export function extendPaidUntil(demand: SubscriptionFields, now: Date = new Date(), days: number = SUBSCRIPTION_DAYS): string {
  const base = Math.max(now.getTime(), toMs(demand.paid_until) ?? 0, toMs(demand.trial_ends_at) ?? 0);
  return new Date(base + days * DAY_MS).toISOString();
}

/**
 * Faut-il prévenir le client que son accès est terminé ? Une seule fois par période :
 * après un renouvellement puis une nouvelle expiration, il est prévenu à nouveau.
 */
export function needsExpiryNotice(demand: SubscriptionFields, now: Date = new Date()): boolean {
  const state = subscriptionState(demand, now);
  if (state.status !== "expired") return false;
  const notified = toMs(demand.expiry_notified_at);
  if (notified === null) return true;
  const end = toMs(state.endsAt);
  return end !== null && notified < end;
}

/** Au-delà, la fin d'accès n'est plus annoncée par e-mail. */
export const EXPIRY_EMAIL_MAX_AGE_MS = 7 * DAY_MS;

/**
 * La fin d'accès est-elle assez récente pour être annoncée par e-mail ?
 * WHY: avant ce secours, des fins d'accès n'ont jamais été annoncées ; « votre abonnement est
 * terminé » n'a plus de sens des semaines après, et ne doit pas partir d'un coup à tous les anciens.
 *
 * @example expiryEmailAllowed(demand) // false si l'accès est terminé depuis un mois
 */
export function expiryEmailAllowed(demand: SubscriptionFields, now: Date = new Date()): boolean {
  const end = toMs(subscriptionState(demand, now).endsAt);
  return end !== null && end <= now.getTime() && now.getTime() - end <= EXPIRY_EMAIL_MAX_AGE_MS;
}

/** Date lisible à l'heure de Libreville, pour les messages WhatsApp. */
export function formatDeadline(iso: string): string {
  return new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Africa/Libreville",
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}

