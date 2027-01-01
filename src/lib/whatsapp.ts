import { isEmailConfigured } from "@/lib/email";
import { isNotDelivered, sendMessageByEmail, sendMessageToApp } from "@/lib/message-channel";
import type { Annonce } from "@/types/database";
import { formatPrice, getTypeBienLabel, getTypeOffreLabel } from "./utils";

interface MessageDetails {
  charges?: number | null;
  caution?: number | null;
  disponibilite?: string | null;
}

function annonceDetails(annonce: Annonce): MessageDetails {
  const d = (annonce as unknown as { details?: unknown }).details;
  return d && typeof d === "object" ? (d as MessageDetails) : {};
}

/**
 * Résumé groupé de plusieurs annonces (mode « résumé périodique »).
 * @example formatDigestMessage([annonce1, annonce2])
 */
export function formatDigestMessage(annonces: Annonce[]): string {
  const lines: string[] = [`*${annonces.length} annonce(s) correspondent à votre recherche*`, ""];
  annonces.forEach((a, i) => {
    const title = [a.type_offre ? getTypeOffreLabel(a.type_offre) : null, a.type_bien ? getTypeBienLabel(a.type_bien) : null]
      .filter(Boolean)
      .join(" - ");
    const place = [a.quartier, a.ville].filter(Boolean).join(", ");
    lines.push(`${i + 1}. ${title || "Annonce"}${a.prix ? ` — ${formatPrice(a.prix, a.devise)}` : ""}${place ? ` — ${place}` : ""}`);
    if (a.fb_post_url) lines.push(`   ${a.fb_post_url}`);
  });
  return lines.join("\n");
}

/**
 * Message d'alerte : un lien vers l'espace personnel du client, pas le détail des annonces.
 * WHY: un seul message court par heure au lieu d'une rafale d'annonces — moins intrusif pour
 * le client, et moins risqué pour un numéro relié à WAHA.
 *
 * @example formatClientLinkMessage({ name: "Awa", count: 3, link })
 */
export function formatClientLinkMessage(params: {
  name?: string | null;
  count?: number;
  link: string;
  renewed?: boolean;
  resend?: boolean;
  welcome?: boolean;
  /** Inscription sans gratuité : formules à payer pour recevoir les annonces. */
  activate?: string[];
}): string {
  const hello = params.name ? `Bonjour ${params.name},` : "Bonjour,";
  const lines = ["*Mi Casa Gabon*", "", hello];
  const n = params.count || 0;
  if (params.renewed) {
    lines.push("Voici votre nouveau lien personnel. L'ancien ne fonctionne plus.");
  } else if (params.resend) {
    lines.push("Voici le lien de votre espace personnel.");
  } else if (params.welcome && params.activate?.length) {
    // Inscription sans gratuité : on annonce ce qui correspond déjà, l'accès s'ouvre au paiement.
    lines.push("Votre alerte est créée.");
    lines.push(
      n > 1
        ? `${n} annonces correspondent déjà à votre recherche.`
        : n === 1
          ? "Une annonce correspond déjà à votre recherche."
          : "Aucune annonce ne correspond pour l'instant."
    );
    lines.push("", "Pour les recevoir, activez votre accès :", ...params.activate.map((offer) => `• ${offer}`));
    lines.push("", "Activez-le depuis votre espace :", params.link, "", "Ce lien est personnel : il ne fonctionne que sur votre appareil.");
    return lines.join("\n");
  } else if (params.welcome) {
    // Message d'inscription : il part tout de suite, avec la première sélection s'il y en a une.
    lines.push("Votre alerte est active.");
    lines.push(
      n > 1
        ? `${n} annonces correspondent déjà à votre recherche.`
        : n === 1
          ? "Une annonce correspond déjà à votre recherche."
          : "Aucune annonce ne correspond pour l'instant : vous serez prévenu dès la première."
    );
  } else {
    lines.push(n > 1 ? `${n} nouvelles annonces correspondent à votre recherche.` : "Une nouvelle annonce correspond à votre recherche.");
  }
  const intro = params.welcome && n === 0 ? "Votre espace personnel :" : "Consultez-les, contactez l'annonceur et triez-les ici :";
  lines.push("", intro, params.link, "", "Ce lien est personnel : il ne fonctionne que sur votre appareil.");
  return lines.join("\n");
}

/**
 * Message de fin d'accès (essai ou abonnement) : invite à renouveler depuis l'espace client.
 *
 * @example formatAccessEndedMessage({ name: "Awa", trial: true, link, offers: ["1 jour : 1 000 FCFA"] })
 */
export function formatAccessEndedMessage(params: { name?: string | null; trial: boolean; link: string; offers: string[]; neverActive?: boolean }): string {
  const hello = params.name ? `Bonjour ${params.name},` : "Bonjour,";
  return [
    "*Mi Casa Gabon*",
    "",
    hello,
    params.neverActive
      ? "Votre alerte est créée, mais votre accès n'est pas encore activé."
      : params.trial
        ? "Votre essai gratuit est terminé."
        : "Votre abonnement est terminé.",
    params.neverActive ? "Pour recevoir les annonces :" : "Pour continuer à recevoir les annonces :",
    ...params.offers.map((offer) => `• ${offer}`),
    "",
    params.neverActive ? "Activez-le depuis votre espace :" : "Renouvelez depuis votre espace :",
    params.link,
  ].join("\n");
}

/**
 * Confirmation d'un paiement validé, avec la nouvelle date de fin.
 *
 * @example formatSubscriptionActivatedMessage({ name: "Awa", until: "mardi 17 novembre à 13:00", link })
 */
export function formatSubscriptionActivatedMessage(params: { name?: string | null; until: string; link: string; count?: number }): string {
  const hello = params.name ? `Bonjour ${params.name},` : "Bonjour,";
  const n = params.count || 0;
  // Premier message de l'abonnement : il annonce aussi les annonces déjà ajoutées à l'espace.
  const selection =
    n > 1 ? `${n} annonces correspondent déjà à votre recherche.` : n === 1 ? "Une annonce correspond déjà à votre recherche." : null;
  return [
    "*Mi Casa Gabon*",
    "",
    hello,
    "Votre paiement est validé, merci.",
    `Vous recevez les annonces jusqu'au ${params.until}.`,
    ...(selection ? [selection] : []),
    "",
    selection ? "Consultez-les ici :" : "Votre espace :",
    params.link,
  ].join("\n");
}

/**
 * Message à l'agent : un abonné déclare avoir payé, le paiement est à vérifier dans Airtel Money.
 *
 * @example formatPaymentDeclaredMessage({ client: "Awa (24177…)", amount: 5000, days: 7, reference: "MCA123456", link })
 */
export function formatPaymentDeclaredMessage(params: { client: string; amount: number; days: number; reference: string; link: string }): string {
  return [
    "*Mi Casa Gabon — paiement à vérifier*",
    "",
    `${params.client} déclare avoir payé ${params.amount.toLocaleString("fr-FR")} FCFA (${params.days} jour${params.days > 1 ? "s" : ""}).`,
    `Référence à retrouver dans Airtel Money : *${params.reference}*`,
    "",
    "Vérifiez puis validez ici :",
    params.link,
  ].join("\n");
}

/**
 * Message à l'agent pour un paiement Mobile Money en ligne : encaissé (accès ouvert tout seul),
 * ou à contrôler (montant inférieur au prix de la formule, ou accès non ouvert).
 *
 * @example formatOnlinePaymentMessage({ kind: "paid", client: "Awa (24177…)", amount: 1000, paidAmount: 1000, days: 2, reference: "MICAS_…", link })
 */
export function formatOnlinePaymentMessage(params: {
  kind: "paid" | "review";
  client: string;
  amount: number;
  paidAmount: number | null;
  days: number;
  reference: string;
  link: string;
}): string {
  const fcfa = (n: number) => `${n.toLocaleString("fr-FR")} FCFA`;
  const duration = `${params.days} jour${params.days > 1 ? "s" : ""}`;
  if (params.kind === "paid") {
    return [
      "*Mi Casa Gabon — paiement en ligne reçu*",
      "",
      `${params.client} a payé ${fcfa(params.paidAmount ?? params.amount)} par Mobile Money (${duration}).`,
      "Son accès est ouvert, rien à valider.",
      `Référence : *${params.reference}*`,
    ].join("\n");
  }
  return [
    "*Mi Casa Gabon — paiement en ligne à contrôler*",
    "",
    params.paidAmount !== null && params.paidAmount < params.amount
      ? `${params.client} a payé ${fcfa(params.paidAmount)} au lieu de ${fcfa(params.amount)} (${duration}).`
      : `${params.client} a payé ${fcfa(params.paidAmount ?? params.amount)} (${duration}), mais son accès n'a pas pu être ouvert.`,
    "Rien n'a été activé. Contrôlez le paiement dans futursowax.com/gestion.",
    `Référence : *${params.reference}*`,
    "",
    "Puis revérifiez ou activez ici :",
    params.link,
  ].join("\n");
}

export function formatAnnonceMessage(annonce: Annonce): string {
  const lines: string[] = [];

  lines.push("*Nouvelle annonce immobiliere*");
  lines.push("");

  if (annonce.type_offre || annonce.type_bien) {
    const parts: string[] = [];
    if (annonce.type_offre) parts.push(`*${getTypeOffreLabel(annonce.type_offre)}*`);
    if (annonce.type_bien) parts.push(getTypeBienLabel(annonce.type_bien));
    lines.push(parts.join(" - "));
  }

  if (annonce.prix) {
    lines.push(`Prix : ${formatPrice(annonce.prix, annonce.devise)}`);
  }

  if (annonce.quartier || annonce.ville) {
    lines.push(`Lieu : ${[annonce.quartier, annonce.ville].filter(Boolean).join(", ")}`);
  }

  const details: string[] = [];
  if (annonce.nb_chambres) details.push(`${annonce.nb_chambres} chambre(s)`);
  if (annonce.nb_pieces) details.push(`${annonce.nb_pieces} piece(s)`);
  if (annonce.superficie) details.push(`${annonce.superficie} m2`);
  if (details.length) lines.push(details.join(" | "));

  if (annonce.meuble) lines.push("Meuble");

  lines.push("");

  if (annonce.ai_summary) {
    lines.push(annonce.ai_summary);
    lines.push("");
  }

  const extra = annonceDetails(annonce);
  if (extra.charges) lines.push(`Charges : ${formatPrice(extra.charges, annonce.devise)}`);
  if (extra.caution) lines.push(`Caution : ${formatPrice(extra.caution, annonce.devise)}`);
  if (extra.disponibilite) lines.push(`Disponibilité : ${extra.disponibilite}`);

  if (annonce.telephone) lines.push(`Contact : ${annonce.telephone}`);
  // Aucun contact publié : on renvoie vers l'annonce, sans chercher à en deviner un.
  if (!annonce.telephone && !annonce.whatsapp && annonce.fb_post_url) lines.push("Contact : via l'annonce (lien ci-dessous)");
  if (annonce.whatsapp) lines.push(`WhatsApp : ${annonce.whatsapp}`);

  if (annonce.fb_post_url) {
    lines.push("");
    lines.push(`Voir l'annonce : ${annonce.fb_post_url}`);
  }

  if (annonce.ai_tags?.length) {
    lines.push("");
    lines.push(`Tags : ${annonce.ai_tags.join(", ")}`);
  }

  return lines.join("\n");
}

// ============================================================
// Envoi via WAHA (WhatsApp HTTP API auto-hébergée) — https://waha.devlike.pro
// Un seul serveur WAHA et une seule session pour toute l'application,
// configurés par variables d'environnement.
// ============================================================

const WAHA_TIMEOUT_MS = 30_000;

interface WahaConfig {
  baseUrl: string;
  apiKey: string;
  session: string;
}

function getWahaConfig(): WahaConfig | null {
  const baseUrl = process.env.WAHA_API_URL?.replace(/\/+$/, "");
  const apiKey = process.env.WAHA_API_KEY;
  if (!baseUrl || !apiKey) return null;
  return { baseUrl, apiKey, session: process.env.WAHA_SESSION || "default" };
}

/** Canal par lequel partent les messages aux abonnés et aux agents. */
export type MessagingChannel = "app" | "whatsapp";

/**
 * Canal d'envoi en service : l'application (« app ») dès que la connexion par e-mail est
 * configurée (RESEND_API_KEY), sinon WhatsApp (WAHA_API_URL et WAHA_API_KEY), sinon aucun.
 * En mode « app », les messages sont des notifications de l'application installée. Partent par e-mail :
 * le code de connexion, la bienvenue, et la fin d'accès ou le paiement validé sans notification remise.
 * WHY: WhatsApp est retiré ; tant que le code WAHA existe encore, l'application est prioritaire
 * pour qu'aucun message ne reparte par WhatsApp.
 */
export function messagingChannel(): MessagingChannel | null {
  if (isEmailConfigured()) return "app";
  return getWahaConfig() ? "whatsapp" : null;
}

/** Un canal d'envoi (application ou WhatsApp) est-il configuré ? Nom historique, gardé pour les appelants. */
export function isWahaConfigured(): boolean {
  return messagingChannel() !== null;
}

/** Nom de la session WAHA utilisée par l'application. */
export function getWahaSession(): string {
  return process.env.WAHA_SESSION || "default";
}

/**
 * Convertit un destinataire en identifiant de conversation WAHA.
 * - déjà un identifiant (`...@c.us`, `...@g.us`, `...@newsletter`, `...@lid`) : inchangé
 * - numéro de téléphone : chiffres seuls + `@c.us` (ou `@g.us` pour un groupe)
 *
 * Le 0 national gardé après l'indicatif gabonais (« +241 077… ») est retiré : WhatsApp ne
 * connaît pas ce numéro sous cette forme.
 *
 * @example toChatId("+241 77 12 34 56") // "24177123456@c.us"
 * @example toChatId("241077123456") // "24177123456@c.us"
 */
export function toChatId(recipient: string, options: { group?: boolean } = {}): string {
  const value = recipient.trim();
  if (value.includes("@")) return value;
  if (options.group) return `${value.replace(/\D/g, "")}@g.us`;
  // WHY: pas d'import de login-otp ici (il dépend de « crypto ») ; même règle, une ligne.
  return `${value.replace(/\D/g, "").replace(/^00/, "").replace(/^2410(\d{8})$/, "241$1")}@c.us`;
}

/** Appel authentifié à l'API WAHA. Lève une erreur si WAHA n'est pas configuré. */
export async function wahaFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const config = getWahaConfig();
  if (!config) throw new Error("WAHA non configuré (WAHA_API_URL / WAHA_API_KEY)");

  return fetch(`${config.baseUrl}${path}`, {
    ...init,
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      "X-Api-Key": config.apiKey,
      ...init.headers,
    },
    signal: AbortSignal.timeout(WAHA_TIMEOUT_MS),
  });
}

// WHY: la forme de l'identifiant renvoyé dépend du moteur WAHA (WEBJS, NOWEB, GOWS).
export function extractMessageId(data: unknown): string | undefined {
  if (!data || typeof data !== "object") return undefined;
  const d = data as Record<string, unknown>;
  if (typeof d.id === "string") return d.id;
  const nestedId = d.id as Record<string, unknown> | undefined;
  if (nestedId && typeof nestedId._serialized === "string") return nestedId._serialized;
  if (nestedId && typeof nestedId.id === "string") return nestedId.id;
  const key = d.key as Record<string, unknown> | undefined;
  if (key && typeof key.id === "string") return key.id;
  return undefined;
}

/**
 * Envoie un message texte WhatsApp via WAHA. Ne lève jamais d'erreur :
 * l'échec est renvoyé dans le résultat pour être journalisé par l'appelant.
 *
 * @example
 * await sendWhatsAppMessage("+24177123456", "Bonjour");
 * await sendWhatsAppMessage("120363012345678901", "Annonce", { group: true });
 */
export async function sendWhatsAppMessage(
  recipient: string,
  message: string,
  options: {
    group?: boolean;
    /** false si l'appelant enregistre lui-même l'envoi dans whatsapp_logs. */
    log?: boolean;
    /** Photo publique (https) jointe au message, qui devient sa légende. */
    image?: string | null;
    /** Personne de l'équipe qui envoie depuis la messagerie ; absent pour un message automatique. */
    author?: { id: string; name: string } | null;
    /** Mode « app » : ce message part par e-mail et non en notification (bienvenue de l'inscription). */
    email?: boolean;
    /**
     * Mode « app » : notification d'abord, puis e-mail si aucun appareil ne l'a reçue.
     * WHY: peu d'abonnés activent les notifications ; un message qui compte (fin d'accès, paiement
     * validé) ne doit pas se perdre pour autant.
     */
    emailFallback?: boolean;
    /**
     * Réponse écrite depuis la messagerie : elle part toujours par WhatsApp, là où le client a écrit.
     * WHY: réservé aux réponses individuelles ; les envois automatiques et groupés restent dans l'application.
     */
    inboxReply?: boolean;
  } = {}
): Promise<{ success: boolean; messageId?: string; error?: string; /** Photo refusée : le texte est parti seul. */ imageError?: string }> {
  // Application en service : le message devient une notification pour l'abonné qui porte ce
  // numéro (ou un e-mail, pour le seul message de bienvenue).
  if (!options.inboxReply && messagingChannel() === "app") {
    let delivered = options.email ? await sendMessageByEmail(recipient, message) : await sendMessageToApp(recipient, message);
    if (options.emailFallback && !options.email && !delivered.success) delivered = await sendMessageByEmail(recipient, message);
    // Destinataire sans appareil abonné ni adresse : rien à inscrire dans le journal des envois.
    if (options.log !== false && !isNotDelivered(delivered.error)) await logSend(delivered);
    return delivered;
  }

  const config = getWahaConfig();
  if (!config) return { success: false, error: "WAHA non configuré" };

  const chatId = toChatId(recipient, options);
  if (chatId.startsWith("@")) return { success: false, error: "Destinataire invalide" };

  let target = chatId;
  let sent = await deliver(config.session, chatId, message, options.image);
  // WHY: depuis le passage à 9 chiffres (2019), certains abonnés ont gardé WhatsApp sur l'ancien
  // numéro (241 07…, 241 06…). Si WhatsApp ne connaît pas l'un, on essaie l'autre, une seule fois.
  const alternate = !options.group && !sent.result.success && isNotOnWhatsApp(sent.result.error) ? alternateGabonChatId(chatId) : null;
  if (alternate) {
    const retry = await deliver(config.session, alternate, message, options.image);
    if (retry.result.success || !isNotOnWhatsApp(retry.result.error)) {
      sent = retry;
      target = alternate;
    }
  }

  const { result, imageError, withImage } = sent;
  if (options.log !== false) await logSend(result);
  if (result.success) {
    await recordInThread(target, message, result, options.author, withImage ? { url: options.image!, kind: "image" } : undefined);
  }
  return imageError ? { ...result, imageError } : result;
}

// Correspondance ancienne / nouvelle numérotation gabonaise (préfixes à 2 chiffres après 241).
const GABON_PREFIX_SWAP: Record<string, string> = {
  "77": "07", "07": "77",
  "66": "06", "06": "66",
  "62": "02", "02": "62",
  "65": "05", "05": "65",
  "74": "04", "04": "74",
  "11": "01", "01": "11",
};

/**
 * Le même numéro gabonais dans l'autre numérotation (avant / après 2019), ou null.
 *
 * @example alternateGabonChatId("24177123456@c.us") // "24107123456@c.us"
 * @example alternateGabonChatId("24106123456@c.us") // "24166123456@c.us"
 */
export function alternateGabonChatId(chatId: string): string | null {
  const match = /^241(\d{2})(\d{6})@c\.us$/.exec(chatId);
  const swapped = match ? GABON_PREFIX_SWAP[match[1]] : undefined;
  return match && swapped ? `241${swapped}${match[2]}@c.us` : null;
}

type SendResult = { success: boolean; messageId?: string; error?: string };

/** Un envoi vers un identifiant : photo avec légende si possible, sinon texte seul. Ne journalise rien. */
async function deliver(
  session: string,
  chatId: string,
  message: string,
  image?: string | null
): Promise<{ result: SendResult; imageError?: string; withImage: boolean }> {
  const withImage = image ? await sendImage(session, chatId, image, message) : null;
  if (withImage?.success) return { result: withImage, withImage: true };
  // Numéro inconnu de WhatsApp : le texte seul échouerait de la même façon.
  if (withImage && isNotOnWhatsApp(withImage.error)) return { result: withImage, withImage: false };
  // WHY: une photo refusée (lien mort, moteur WAHA sans envoi de média) ne doit jamais priver
  // l'abonné de son lien : on renvoie alors le texte seul.
  if (withImage) console.error("WhatsApp image send failed, falling back to text:", withImage.error);
  const result = await sendText(session, chatId, message);
  return withImage ? { result, imageError: withImage.error || "photo refusée", withImage: false } : { result, withImage: false };
}

/**
 * Inscrit un message envoyé dans le fil de la messagerie (conversations privées seulement).
 * WHY: sans cela, la personne suivante n'y verrait pas ce que le client a déjà reçu. Jamais bloquant.
 */
async function recordInThread(
  chatId: string,
  text: string,
  sent: { messageId?: string },
  author?: { id: string; name: string } | null,
  media?: { url: string; kind: "image" | "video" | "document" }
): Promise<void> {
  try {
    const { recordOutbound } = await import("./inbox-store");
    await recordOutbound(chatId, text, sent, { author: author ?? null, media: media ?? null });
  } catch {
    // Suivi indicatif : on n'empêche pas l'envoi pour lui.
  }
}

/**
 * Envoie une vidéo (mp4) depuis la messagerie, avec sa légende. Les photos passent par
 * `sendWhatsAppMessage(..., { image })`. Ne lève jamais.
 *
 * @example await sendWhatsAppVideo(chatId, "https://…/visite.mp4", "La visite en vidéo", author)
 */
export async function sendWhatsAppVideo(
  recipient: string,
  url: string,
  caption: string,
  author?: { id: string; name: string } | null
): Promise<{ success: boolean; messageId?: string; error?: string }> {
  const config = getWahaConfig();
  if (!config) return { success: false, error: "WAHA non configuré" };
  const chatId = toChatId(recipient);
  if (chatId.startsWith("@")) return { success: false, error: "Destinataire invalide" };
  const result = await wahaSend("/api/sendVideo", { session: config.session, chatId, caption, file: { url, mimetype: "video/mp4", filename: "video.mp4" } });
  await logSend(result);
  if (result.success) await recordInThread(chatId, caption, result, author, { url, kind: "video" });
  return result;
}

/** Clé de wa_settings où l'admin range la photo jointe aux messages « lien de l'espace ». */
export const CLIENT_LINK_IMAGE_KEY = "client_link_image";

/**
 * Photo jointe aux messages qui envoient le lien de l'espace client, choisie dans Paramètres.
 * Renvoie null si aucune photo n'est réglée ou si la lecture échoue (le message part alors en texte).
 *
 * @example await sendWhatsAppMessage(phone, text, { image: await clientLinkImage() });
 */
export async function clientLinkImage(): Promise<string | null> {
  try {
    const { createServiceClient } = await import("./supabase/server");
    const { data } = await createServiceClient().from("wa_settings").select("value").eq("key", CLIENT_LINK_IMAGE_KEY).maybeSingle();
    const url = (data?.value as { url?: unknown } | null)?.url;
    return typeof url === "string" && url.startsWith("https://") ? url : null;
  } catch {
    return null;
  }
}

/**
 * Mémorise l'envoi pour le compteur quotidien du tableau de bord (sans le numéro du destinataire).
 * Un échec d'écriture ne fait jamais échouer l'envoi.
 */
export async function logSend(result: { success: boolean; messageId?: string; error?: string }): Promise<void> {
  try {
    const { createServiceClient } = await import("./supabase/server");
    await createServiceClient()
      .from("whatsapp_logs")
      .insert({ status: result.success ? "sent" : "failed", message_id: result.messageId ?? null, error_message: result.error?.slice(0, 300) ?? null });
  } catch {
    // Compteur indicatif : on n'empêche pas l'envoi pour lui.
  }
}

function sendText(session: string, chatId: string, message: string): Promise<{ success: boolean; messageId?: string; error?: string }> {
  return wahaSend("/api/sendText", { session, chatId, text: message });
}

function sendImage(session: string, chatId: string, url: string, caption: string): Promise<{ success: boolean; messageId?: string; error?: string }> {
  const mimetype = /\.png(\?|$)/i.test(url) ? "image/png" : /\.webp(\?|$)/i.test(url) ? "image/webp" : "image/jpeg";
  return wahaSend("/api/sendImage", { session, chatId, caption, file: { url, mimetype } });
}

/**
 * L'échec d'envoi vient-il d'un numéro qui n'a pas de compte WhatsApp ?
 * WHY: ce n'est pas une panne — réessayer ne servira à rien ; la personne doit corriger son numéro.
 *
 * @example isNotOnWhatsApp("WAHA 500 : 2 UNKNOWN: recipient is not on WhatsApp: no LID found") // true
 */
export function isNotOnWhatsApp(error: string | null | undefined): boolean {
  return /not on whatsapp/i.test(error || "");
}

/**
 * WhatsApp freine-t-il les vérifications de numéros (trop de numéros inconnus d'un coup) ?
 * WHY: insister à ce moment-là expose le numéro de Mi Casa à une suspension ; il faut s'arrêter
 * et réessayer plus tard. La réponse ne dit rien sur l'existence du numéro.
 *
 * @example isWhatsAppRateLimited("WAHA 500 : … info query returned status 429: rate-overlimit") // true
 */
export function isWhatsAppRateLimited(error: string | null | undefined): boolean {
  return /rate-overlimit|returned status 429/i.test(error || "");
}

async function wahaSend(path: string, body: Record<string, unknown>): Promise<{ success: boolean; messageId?: string; error?: string }> {
  try {
    const response = await wahaFetch(path, {
      method: "POST",
      body: JSON.stringify(body),
    });

    const data: unknown = await response.json().catch(() => null);

    if (!response.ok) {
      const d = (data ?? {}) as Record<string, unknown>;
      const exception = (d.exception ?? {}) as Record<string, unknown>;
      const detail =
        typeof d.message === "string"
          ? d.message
          : typeof exception.message === "string"
            ? exception.message
            : typeof d.error === "string"
              ? d.error
              : "";
      return { success: false, error: `WAHA ${response.status}${detail ? ` : ${detail}` : ""}` };
    }

    return { success: true, messageId: extractMessageId(data) };
  } catch (error) {
    const reason = error instanceof Error ? error.message : "erreur inconnue";
    return { success: false, error: `WAHA injoignable : ${reason}` };
  }
}

export function annonceMatchesFilter(
  annonce: Annonce,
  filter: {
    filter_type_offre: string[];
    filter_type_bien: string[];
    filter_prix_min: number | null;
    filter_prix_max: number | null;
    filter_quartiers: string[];
    filter_ville: string | null;
  }
): boolean {
  if (filter.filter_type_offre?.length && annonce.type_offre) {
    if (!filter.filter_type_offre.includes(annonce.type_offre)) return false;
  }
  if (filter.filter_type_bien?.length && annonce.type_bien) {
    if (!filter.filter_type_bien.includes(annonce.type_bien)) return false;
  }
  if (filter.filter_prix_min && annonce.prix) {
    if (annonce.prix < filter.filter_prix_min) return false;
  }
  if (filter.filter_prix_max && annonce.prix) {
    if (annonce.prix > filter.filter_prix_max) return false;
  }
  if (filter.filter_quartiers?.length && annonce.quartier) {
    if (!filter.filter_quartiers.some((q) => annonce.quartier?.toLowerCase().includes(q.toLowerCase()))) return false;
  }
  if (filter.filter_ville && annonce.ville) {
    if (annonce.ville.toLowerCase() !== filter.filter_ville.toLowerCase()) return false;
  }
  return true;
}
