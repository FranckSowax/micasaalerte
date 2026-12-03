import { DEFAULT_PLAN, planOffer, subscriptionState } from "./subscription";

// Robot WhatsApp : abonné déjà inscrit (souvent par le site) qui écrit au robot.
// WHY: le robot ne cherchait l'inscription que sous le numéro exact de l'expéditeur et relançait
// l'inscription complète pour tous les autres, y compris quand le WhatsApp de la personne est resté
// sur l'ancienne numérotation (241 07… au lieu de 241 77…). Il créait un doublon et ne comprenait
// pas « j'ai payé ». Il reconnaît maintenant l'abonné et passe la main à l'équipe pour les paiements.

/** Délai minimal entre deux alertes à l'agent pour le même abonné. */
export const HANDOFF_ALERT_COOLDOWN_MS = 6 * 60 * 60 * 1000;

const PAYMENT_WORDS =
  /(pay[ée]|payer|paye[rz]?\b|paie|paiement|payement|airtel|moov|mobile money|code marchand|\blien\b|abonnement|activer|activation|j'?ai envoy[ée]|transf[ée]r)/i;

/**
 * Le message parle-t-il de paiement ou d'accès (lien, activation) ?
 *
 * @example isPaymentMessage("J'ai déjà payé mais je n'ai reçu aucun lien") // true
 */
export function isPaymentMessage(text: string): boolean {
  return PAYMENT_WORDS.test(text);
}

interface DemandRow {
  paid_until?: string | null;
  created_at?: string | null;
}

/**
 * Inscription retenue quand un numéro en a plusieurs (ancienne et nouvelle numérotation) :
 * celle dont l'accès court le plus loin, sinon la plus ancienne (l'inscription d'origine).
 *
 * @example pickDemand([{ created_at: "2026-12-02T21:24:00Z" }, { created_at: "2026-12-02T21:13:00Z" }]) // la seconde
 */
export function pickDemand<T extends DemandRow>(rows: T[]): T | null {
  if (!rows.length) return null;
  return [...rows].sort((a, b) => {
    const paid = (b.paid_until || "").localeCompare(a.paid_until || "");
    if (paid !== 0) return paid;
    return (a.created_at || "").localeCompare(b.created_at || "");
  })[0];
}

function formatDay(iso: string): string {
  return new Date(iso).toLocaleString("fr-FR", { timeZone: "Africa/Libreville", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
}

/** Nom affichable : le prénom donné à l'inscription, sinon rien. */
function hello(name: string | null | undefined): string {
  const clean = (name || "").trim();
  return clean ? `Bonjour ${clean} ! 👋` : "Bonjour ! 👋";
}

interface KnownClient {
  client_name?: string | null;
  client_phone?: string | null;
  trial_ends_at?: string | null;
  paid_until?: string | null;
}

/**
 * Réponse au premier message d'un abonné déjà inscrit : il est reconnu, voit l'état de son accès
 * et reçoit le lien de son espace.
 *
 * @example formatKnownClientReply({ demand, link: "https://…/c/abc" })
 */
export function formatKnownClientReply(params: { demand: KnownClient; link: string | null; now?: Date }): string {
  const state = subscriptionState(params.demand, params.now);
  const lines = [hello(params.demand.client_name), "Vous êtes déjà inscrit sur *Mi Casa Gabon*, votre recherche est enregistrée."];
  if (state.status === "active") {
    lines.push(state.endsAt ? `Votre accès est actif jusqu'au ${formatDay(state.endsAt)}.` : "Votre accès est actif.");
  } else if (state.status === "trial") {
    lines.push(state.endsAt ? `Votre essai gratuit court jusqu'au ${formatDay(state.endsAt)}.` : "Votre essai gratuit est en cours.");
  } else {
    lines.push(`Pour recevoir les annonces, activez votre accès : ${planOffer(DEFAULT_PLAN)}.`);
  }
  if (params.link) lines.push("", "Votre espace :", params.link);
  lines.push("", "Vous pouvez aussi me dire _\"Mes critères\"_ ou _\"Montre-moi des annonces\"_.");
  return lines.join("\n");
}

/**
 * Réponse à un message sur le paiement : un conseiller prend le relais.
 *
 * @example formatPaymentHandoffReply({ name: "Deborah", link: "https://…/c/abc" })
 */
export function formatPaymentHandoffReply(params: { name?: string | null; link: string | null }): string {
  const lines = [
    hello(params.name),
    "Merci pour votre message. Un conseiller Mi Casa vérifie votre paiement et vous répond ici très vite.",
  ];
  if (params.link) lines.push("", "Votre espace (pour payer ou suivre votre accès) :", params.link);
  return lines.join("\n");
}

/**
 * Alerte envoyée sur le WhatsApp de l'agent quand un abonné parle de paiement au robot.
 *
 * @example formatAgentHandoffAlert({ client: "Deborah (24177…)", text: "J'ai payé", link: "https://…/admin/messagerie" })
 */
export function formatAgentHandoffAlert(params: { client: string; text: string; link: string }): string {
  const quoted = params.text.trim().slice(0, 300);
  return [
    "*Mi Casa Gabon* : un abonné parle de paiement au robot",
    "",
    `Client : ${params.client}`,
    `Message : « ${quoted} »`,
    "",
    "Répondez-lui dans la Messagerie :",
    params.link,
  ].join("\n");
}

/**
 * Faut-il prévenir l'agent ? Pas plus d'une alerte toutes les 6 heures par abonné.
 *
 * @example shouldAlertAgent(undefined) // true
 */
export function shouldAlertAgent(lastAlertAt: unknown, now: Date = new Date()): boolean {
  if (typeof lastAlertAt !== "string") return true;
  const last = Date.parse(lastAlertAt);
  return Number.isNaN(last) || now.getTime() - last >= HANDOFF_ALERT_COOLDOWN_MS;
}
