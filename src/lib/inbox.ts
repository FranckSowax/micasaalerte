import { normalizePhone } from "@/lib/contacts";
import { neverActivated, subscriptionState, type SubscriptionFields } from "@/lib/subscription";
import { formatPrice, getTypeBienLabel, getTypeOffreLabel } from "@/lib/utils";

// Messagerie WhatsApp de l'administration : règles pures (sans base ni réseau), partagées par le
// webhook, les routes et l'écran. Tout ce qui décide de l'état d'une conversation est ici, testé.

export type ConversationStatus = "open" | "replied" | "closed";
export type MessageStatus = "pending" | "sent" | "delivered" | "read" | "played" | "failed";
export type MediaKind = "image" | "video" | "audio" | "document" | "sticker";

/** Durée pendant laquelle le robot d'accueil se tait après la réponse d'une personne de l'équipe. */
export const BOT_PAUSE_HOURS = 12;

// ---------------------------------------------------------------------------
// Politesse : « Merci » n'est pas une demande.
// ---------------------------------------------------------------------------

const COURTESY_MAX_LENGTH = 80;
const COURTESY_WORDS = new Set(
  "merci beaucoup bcp infiniment ok okay oki dac daccord d accord cest c est bon bien tres top super parfait note recu compris entendu bonne journee soiree nuit fin de a vous toi aussi bientot plus tard thanks thank you bye au revoir cool nickel grand mille fois pour tout monsieur madame mr mme et la le".split(" ")
);
const COURTESY_TRIGGERS = ["merci", "thanks", "thank", "journee", "soiree", "bientot"];
const THANKS_EMOJI = /(?:🙏|👍|👌|🤝|😊|🙂|❤|💚|💯|✅)/;

function plainWords(text: string): string[] {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/['’`]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
}

/**
 * Le message n'est-il qu'une politesse (remerciement, au revoir) qui n'attend pas de réponse ?
 * Un « ok » ou un « oui » seul n'en est pas une : c'est une réponse qui attend la suite.
 *
 * @example isCourtesy("Merci 🙏") // true
 * @example isCourtesy("merci, et le prix ?") // false
 */
export function isCourtesy(text: string | null | undefined): boolean {
  const value = (text || "").trim();
  if (!value || value.length >= COURTESY_MAX_LENGTH || value.includes("?")) return false;
  const words = plainWords(value);
  if (!words.every((w) => COURTESY_WORDS.has(w))) return false;
  return THANKS_EMOJI.test(value) || words.some((w) => COURTESY_TRIGGERS.includes(w));
}

// ---------------------------------------------------------------------------
// Mise à jour d'une conversation à l'arrivée d'un message.
// ---------------------------------------------------------------------------

export interface ConversationState {
  status: ConversationStatus;
  unread_count: number;
  name: string | null;
  last_message_at: string | null;
  last_message_preview: string | null;
  last_inbound_at: string | null;
  last_outbound_at: string | null;
}

export interface ThreadMessage {
  fromMe: boolean;
  /** Message envoyé par l'application elle-même (alerte, confirmation, robot) : pas une réponse de l'équipe. */
  automated?: boolean;
  text: string | null;
  preview: string;
  /** Horodatage du fournisseur (ISO). */
  at: string;
  senderName?: string | null;
}

// WHY: une conversation n'est « à répondre » que si le client a demandé quelque chose. Créée par un
// de nos envois (alerte, confirmation), elle ne doit pas entrer dans la file.
export const EMPTY_CONVERSATION: ConversationState = {
  status: "replied",
  unread_count: 0,
  name: null,
  last_message_at: null,
  last_message_preview: null,
  last_inbound_at: null,
  last_outbound_at: null,
};

function later(a: string | null, b: string): string {
  return a && a > b ? a : b;
}

/**
 * Nouvel état de la conversation après un message. Règle centrale de la file « À répondre » :
 * - message de l'équipe (écran ou téléphone) : répondue, non-lus à zéro — une conversation
 *   clôturée le reste ;
 * - message automatique de l'application : l'aperçu seulement, ni statut ni non-lus ;
 * - politesse du client sur une conversation répondue ou clôturée : l'aperçu seulement ;
 * - tout autre message du client : rouverte, un non-lu de plus.
 *
 * @example applyMessage(conv, { fromMe: false, text: "Merci 🙏", preview: "Merci 🙏", at }).status // inchangé
 */
export function applyMessage(conv: ConversationState, msg: ThreadMessage): ConversationState {
  const newest = !conv.last_message_at || msg.at >= conv.last_message_at;
  const next: ConversationState = {
    ...conv,
    last_message_at: later(conv.last_message_at, msg.at),
    last_message_preview: newest ? msg.preview : conv.last_message_preview,
  };
  if (msg.fromMe) {
    if (msg.automated) return next;
    return { ...next, last_outbound_at: later(conv.last_outbound_at, msg.at), unread_count: 0, status: conv.status === "closed" ? "closed" : "replied" };
  }
  next.last_inbound_at = later(conv.last_inbound_at, msg.at);
  if (!next.name && msg.senderName) next.name = msg.senderName;
  if (conv.status !== "open" && isCourtesy(msg.text)) return next;
  return { ...next, status: "open", unread_count: conv.unread_count + 1 };
}

/**
 * Résumé d'une conversation recalculé depuis le fil entier (après une reprise d'historique).
 * `closedAt` : une conversation clôturée le reste si le client n'a rien demandé depuis.
 *
 * @example summarizeThread(messages, { name: "Awa" }).unread_count
 */
export function summarizeThread(messages: ThreadMessage[], previous: { name?: string | null; closedAt?: string | null } = {}): ConversationState {
  const ordered = [...messages].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  let state: ConversationState = { ...EMPTY_CONVERSATION, name: previous.name ?? null };
  let closed = false;
  for (const msg of ordered) {
    if (!closed && previous.closedAt && msg.at > previous.closedAt) {
      state = { ...state, status: "closed", unread_count: 0 };
      closed = true;
    }
    state = applyMessage(state, msg);
  }
  if (previous.closedAt && !closed) state = { ...state, status: "closed", unread_count: 0 };
  return state;
}

// ---------------------------------------------------------------------------
// Accusés de réception : un accusé ne recule jamais.
// ---------------------------------------------------------------------------

const ACK_RANK: Record<MessageStatus, number> = { failed: -1, pending: 0, sent: 1, delivered: 2, read: 3, played: 4 };

/**
 * Fusion d'un accusé reçu avec le statut connu. Un « lu » arrivé avant le « reçu » reste « lu » ;
 * un échec ne remplace qu'un message qui n'est pas encore parvenu.
 *
 * @example mergeAck("read", "delivered") // "read"
 */
export function mergeAck(current: MessageStatus | null | undefined, incoming: MessageStatus): MessageStatus {
  if (!current) return incoming;
  if (incoming === "failed") return ACK_RANK[current] >= ACK_RANK.delivered ? current : "failed";
  return ACK_RANK[incoming] > ACK_RANK[current] ? incoming : current;
}

/** Statut correspondant à un accusé WAHA (`ackName`, ou `ack` numérique). Null si inconnu. */
export function wahaAckStatus(ackName: unknown, ack?: unknown): MessageStatus | null {
  const byName: Record<string, MessageStatus> = { ERROR: "failed", PENDING: "pending", SERVER: "sent", DEVICE: "delivered", READ: "read", PLAYED: "played" };
  if (typeof ackName === "string" && byName[ackName.toUpperCase()]) return byName[ackName.toUpperCase()];
  const byNumber: Record<number, MessageStatus> = { [-1]: "failed", 0: "pending", 1: "sent", 2: "delivered", 3: "read", 4: "played" };
  return typeof ack === "number" && byNumber[ack] ? byNumber[ack] : null;
}

/**
 * Clé WhatsApp d'un message : la dernière partie de son identifiant WAHA
 * (« true_24177…@c.us_3EB0… » → « 3EB0… »). Null si l'identifiant n'en a pas de lisible.
 * WHY: WhatsApp adresse désormais beaucoup de contacts par leur LID. L'accusé de réception d'un
 * message envoyé au numéro (@c.us) arrive alors avec un identifiant écrit en @lid : seule cette
 * clé, la même des deux côtés, permet de retrouver le message.
 *
 * @example wahaMessageKey("true_24100000000@c.us_3EB0ABC") // "3EB0ABC"
 */
export function wahaMessageKey(id: string): string | null {
  const key = id.split("_").pop() || "";
  return /^[A-Za-z0-9]{8,}$/.test(key) ? key : null;
}

// ---------------------------------------------------------------------------
// Lecture d'un message WAHA.
// ---------------------------------------------------------------------------

export interface ParsedMessage {
  id: string;
  chatId: string;
  fromMe: boolean;
  /** Envoyé par l'API (l'application), et non depuis le téléphone. */
  viaApi: boolean;
  type: string;
  text: string | null;
  mediaKind: MediaKind | null;
  mediaUrl: string | null;
  mimetype: string | null;
  filename: string | null;
  at: string;
  senderName: string | null;
  quoted: string | null;
  status: MessageStatus | null;
}

const PRIVATE_CHAT = /@(c\.us|s\.whatsapp\.net|lid)$/;
const ID_WITH_CHAT = /^(true|false)_([^_\s]+@[a-z.]+)_/i;

/** Conversation privée ? Les groupes (@g.us), chaînes (@newsletter) et statuts (@broadcast) sont écartés. */
export function isPrivateChat(chatId: string): boolean {
  return PRIVATE_CHAT.test(chatId);
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function kindFromMime(mimetype: string | null): MediaKind {
  const m = (mimetype || "").toLowerCase();
  if (m === "image/webp") return "sticker";
  if (m.startsWith("image/")) return "image";
  if (m.startsWith("video/")) return "video";
  if (m.startsWith("audio/")) return "audio";
  return "document";
}

const KIND_LABEL: Record<MediaKind, string> = { image: "[photo]", video: "[vidéo]", audio: "[vocal]", document: "[document]", sticker: "[autocollant]" };

/** Aperçu d'une ligne pour la liste des conversations. */
export function messagePreview(text: string | null, mediaKind: MediaKind | null): string {
  const label = mediaKind ? KIND_LABEL[mediaKind] : "";
  const body = (text || "").replace(/\s+/g, " ").trim();
  return [label, body].filter(Boolean).join(" ").slice(0, 140) || "[message]";
}

/**
 * Message WAHA (événement `message`, `message.any`, ou ligne d'historique) ramené à ce que la
 * messagerie enregistre. Null si le message est inexploitable (sans identifiant, sans conversation
 * privée, ou sans contenu : réaction, appel, message système…).
 *
 * @example parseWahaMessage(event.payload)?.chatId // "24177123456@c.us"
 */
export function parseWahaMessage(payload: Record<string, unknown>): ParsedMessage | null {
  const id = str(payload.id);
  if (!id) return null;
  const fromMe = payload.fromMe === true;
  const inId = ID_WITH_CHAT.exec(id)?.[2] ?? null;
  const raw = inId || (fromMe ? str(payload.to) || str(payload.from) : str(payload.from));
  if (!raw) return null;
  const chatId = raw.replace(/@s\.whatsapp\.net$/, "@c.us");
  if (!isPrivateChat(chatId)) return null;

  const media = payload.media && typeof payload.media === "object" ? (payload.media as Record<string, unknown>) : null;
  const hasMedia = payload.hasMedia === true || !!media;
  const mimetype = media ? str(media.mimetype) : null;
  const text = str(payload.body);
  if (!text && !hasMedia) return null;

  const seconds = typeof payload.timestamp === "number" && payload.timestamp > 0 ? payload.timestamp : null;
  const reply = payload.replyTo && typeof payload.replyTo === "object" ? (payload.replyTo as Record<string, unknown>) : null;
  const data = payload._data && typeof payload._data === "object" ? (payload._data as Record<string, unknown>) : {};
  const info = data.Info && typeof data.Info === "object" ? (data.Info as Record<string, unknown>) : {};
  const mediaKind = hasMedia ? kindFromMime(mimetype) : null;
  return {
    id,
    chatId,
    fromMe,
    viaApi: payload.source === "api",
    type: mediaKind || "text",
    text,
    mediaKind,
    mediaUrl: media ? str(media.url) : null,
    mimetype,
    filename: media ? str(media.filename) : null,
    // Sans horodatage du fournisseur, l'heure de réception — jamais 0 (1970).
    at: new Date(seconds ? seconds * 1000 : Date.now()).toISOString(),
    // WHY: l'emplacement du nom affiché dépend du moteur WAHA (WEBJS, NOWEB, GOWS).
    senderName: fromMe ? null : str(payload.notifyName) || str(data.notifyName) || str(data.pushName) || str(info.PushName),
    quoted: reply ? str(reply.body) : null,
    status: wahaAckStatus(payload.ackName, payload.ack),
  };
}

// ---------------------------------------------------------------------------
// Numéros.
// ---------------------------------------------------------------------------

/** Chiffres du numéro d'une conversation `…@c.us` ; null pour un identifiant masqué (@lid). */
export function phoneOfChat(chatId: string): string | null {
  if (!/@c\.us$/.test(chatId)) return null;
  const digits = chatId.split("@")[0].replace(/\D/g, "");
  return digits.length >= 8 ? digits : null;
}

/** Forme de comparaison d'un numéro : E.164 quand il est reconnu, sinon ses chiffres. */
export function phoneKey(phone: string | null | undefined): string | null {
  const digits = (phone || "").replace(/\D/g, "");
  if (digits.length < 8) return null;
  return normalizePhone(`+${digits}`) || normalizePhone(digits) || `+${digits}`;
}

/**
 * Deux numéros désignent-ils la même personne ? Tient compte de l'ancienne numérotation gabonaise
 * (+241 07… devenu +241 77…) : le compte WhatsApp d'un client peut être resté à l'ancien format.
 *
 * @example phonesMatch("+241 07 12 34 56", "24177123456") // true
 */
export function phonesMatch(a: string | null | undefined, b: string | null | undefined): boolean {
  const ka = phoneKey(a);
  return ka !== null && ka === phoneKey(b);
}

/** Numéro lisible : « +241 77 12 34 56 ». */
export function formatPhoneDisplay(phone: string | null | undefined): string {
  const digits = (phone || "").replace(/\D/g, "");
  if (!digits) return "Numéro masqué";
  if (digits.startsWith("241") && digits.length === 11) return `+241 ${digits.slice(3).replace(/(\d{2})(?=\d)/g, "$1 ")}`;
  return `+${digits}`;
}

// ---------------------------------------------------------------------------
// Réglages en jsonb : épingles et phrases rapides. Tout est validé à la lecture.
// ---------------------------------------------------------------------------

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const MAX_PINS = 50;
export const MAX_QUICK_REPLIES = 40;
export const QUICK_REPLIES_KEY = "inbox_quick_replies";

/** Clé des épingles d'une personne : elles sont personnelles, personne d'autre ne les voit. */
export function pinsKey(userId: string): string {
  return `inbox_pins:agent:${userId}`;
}

/** Liste d'épingles valide : identifiants uuid, sans doublon, bornée. */
export function sanitizePins(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return Array.from(new Set(value.filter((v): v is string => typeof v === "string" && UUID.test(v)))).slice(0, MAX_PINS);
}

export interface QuickReply {
  id: string;
  title: string;
  text: string;
}

export const DEFAULT_QUICK_REPLIES: QuickReply[] = [
  { id: "bonjour", title: "Accueil", text: "Bonjour {prenom}, merci pour votre message. Comment pouvons-nous vous aider dans votre recherche de logement ?" },
  { id: "fonctionnement", title: "Comment ça marche", text: "Mi Casa Gabon vous envoie sur WhatsApp les annonces qui correspondent à vos critères (type de bien, quartier, budget). Vous les consultez dans votre espace personnel et contactez directement l'annonceur." },
  { id: "paiement", title: "Activer l'accès", text: "Pour recevoir les annonces, activez votre accès depuis votre espace personnel : le paiement se fait par Mobile Money." },
  { id: "visite", title: "Visite", text: "Pour une visite, contactez directement l'annonceur depuis la fiche de l'annonce : son numéro y figure." },
];

/** Phrases rapides valides : titre et texte non vides, bornées. */
export function sanitizeQuickReplies(value: unknown): QuickReply[] {
  if (!Array.isArray(value)) return [];
  const out: QuickReply[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    const title = typeof r.title === "string" ? r.title.trim().slice(0, 60) : "";
    const text = typeof r.text === "string" ? r.text.trim().slice(0, 1500) : "";
    if (!title || !text) continue;
    out.push({ id: typeof r.id === "string" && r.id ? r.id.slice(0, 40) : `r${out.length + 1}`, title, text });
    if (out.length >= MAX_QUICK_REPLIES) break;
  }
  return out;
}

/**
 * Remplit les variables d'une phrase rapide. Une variable sans valeur disparaît proprement.
 *
 * @example fillQuickReply("Bonjour {prenom},", { name: "Awa Ndong", phone: "+241…" }) // "Bonjour Awa,"
 */
export function fillQuickReply(text: string, client: { name?: string | null; phone?: string | null }): string {
  const name = (client.name || "").trim();
  const values: Record<string, string> = { nom: name, prenom: name.split(/\s+/)[0] || "", numero: client.phone ? formatPhoneDisplay(client.phone) : "" };
  return text
    .replace(/\{(nom|prenom|numero)\}/g, (_, key: string) => values[key])
    .replace(/ +([,.!?])/g, "$1")
    .replace(/ {2,}/g, " ")
    .trim();
}

// ---------------------------------------------------------------------------
// Qualification par les faits : où en est le client dans son abonnement.
// ---------------------------------------------------------------------------

export type ClientStage = "inconnu" | "a_activer" | "paiement_en_attente" | "essai" | "abonne" | "expire";

export const STAGE_LABEL: Record<ClientStage, string> = {
  inconnu: "Sans alerte",
  a_activer: "Pas encore payé",
  paiement_en_attente: "Paiement à vérifier",
  essai: "Essai",
  abonne: "Abonné",
  expire: "Accès terminé",
};

/** Stades « chauds » : un paiement attend, ou il ne manque que l'activation. */
export const HOT_STAGES: readonly ClientStage[] = ["paiement_en_attente", "a_activer", "expire"];

/**
 * Stade du client, déduit des faits (alerte enregistrée, paiements, dates d'accès) et non d'un avis.
 *
 * @example clientStage(null, false) // "inconnu"
 */
export function clientStage(demand: SubscriptionFields | null | undefined, pendingPayment: boolean, now: Date = new Date()): ClientStage {
  if (!demand) return "inconnu";
  if (pendingPayment) return "paiement_en_attente";
  const state = subscriptionState(demand, now);
  if (state.status === "active") return "abonne";
  if (state.status === "trial") return "essai";
  return neverActivated(demand) ? "a_activer" : "expire";
}

// ---------------------------------------------------------------------------
// Fiche d'annonce envoyée dans la conversation.
// ---------------------------------------------------------------------------

export interface CardSource {
  type_offre: string | null;
  type_bien: string | null;
  prix: number | null;
  devise: string | null;
  quartier: string | null;
  ville: string | null;
  nb_chambres: number | null;
  superficie: number | null;
  meuble: boolean | null;
  ai_summary: string | null;
  telephone: string | null;
  whatsapp: string | null;
  fb_post_url: string | null;
}

/**
 * Texte d'une annonce envoyée depuis la messagerie. Sans `withContact`, le contact de l'annonceur
 * est réservé à l'espace de l'abonné. Un prix absent est dit « à confirmer », jamais 0.
 *
 * @example formatAnnonceCard(annonce, { index: 1, total: 3, withContact: false })
 */
export function formatAnnonceCard(a: CardSource, options: { index: number; total: number; withContact: boolean }): string {
  const title = [a.type_offre ? getTypeOffreLabel(a.type_offre) : null, a.type_bien ? getTypeBienLabel(a.type_bien) : "Logement"].filter(Boolean).join(" · ");
  const lines = [`*${options.total > 1 ? `${options.index}/${options.total} — ` : ""}${title}*`];
  lines.push(`Prix : ${a.prix ? formatPrice(a.prix, a.devise || "FCFA") : "à confirmer"}`);
  const place = [a.quartier, a.ville].filter(Boolean).join(", ");
  if (place) lines.push(`Lieu : ${place}`);
  const details = [a.nb_chambres ? `${a.nb_chambres} chambre${a.nb_chambres > 1 ? "s" : ""}` : null, a.superficie ? `${a.superficie} m²` : null, a.meuble ? "meublé" : null].filter(Boolean);
  if (details.length) lines.push(details.join(" · "));
  if (a.ai_summary) lines.push("", a.ai_summary.trim().slice(0, 400));
  if (options.withContact) {
    lines.push("");
    if (a.whatsapp) lines.push(`WhatsApp de l'annonceur : ${a.whatsapp}`);
    if (a.telephone && a.telephone !== a.whatsapp) lines.push(`Téléphone : ${a.telephone}`);
    if (!a.whatsapp && !a.telephone) lines.push("Contact : via l'annonce d'origine.");
    if (a.fb_post_url) lines.push(`Annonce d'origine : ${a.fb_post_url}`);
  }
  return lines.join("\n");
}

/**
 * Message de clôture d'un envoi d'annonces : où les retrouver, ou comment obtenir les contacts.
 * `hasSpace` : le client a déjà une alerte, donc un espace personnel ; sinon le lien est celui
 * de l'inscription.
 */
export function formatSelectionRecap(params: { count: number; link: string | null; withContact: boolean; hasSpace: boolean; offers: string[] }): string {
  const n = params.count;
  const lines = [`*Mi Casa Gabon* — ${n > 1 ? `${n} annonces sélectionnées pour vous` : "une annonce sélectionnée pour vous"}.`];
  if (!params.hasSpace) {
    lines.push("", "Pour recevoir sur WhatsApp les annonces qui correspondent à votre recherche, créez votre alerte :");
    if (params.link) lines.push(params.link);
    lines.push("", "Formules :", ...params.offers.map((o) => `• ${o}`));
  } else if (params.withContact) {
    if (params.link) lines.push("", "Retrouvez-les, avec leurs photos, dans votre espace :", params.link);
  } else {
    lines.push("", "Pour obtenir le contact des annonceurs et recevoir les nouvelles annonces, activez votre accès :", ...params.offers.map((o) => `• ${o}`));
    if (params.link) lines.push("", "Activez-le depuis votre espace :", params.link);
  }
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Affichage.
// ---------------------------------------------------------------------------

/** Heure relative courte : « à l'instant », « 12 min », « 3 h », « hier », « 3 oct. ». */
export function relativeTime(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return "";
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  const minutes = Math.floor((now.getTime() - at.getTime()) / 60_000);
  if (minutes < 1) return "à l'instant";
  if (minutes < 60) return `${minutes} min`;
  const day = (d: Date) => new Intl.DateTimeFormat("fr-CA", { timeZone: "Africa/Libreville" }).format(d);
  if (day(at) === day(now)) return `${Math.floor(minutes / 60)} h`;
  if (day(at) === day(new Date(now.getTime() - 86_400_000))) return "hier";
  return new Intl.DateTimeFormat("fr-FR", { timeZone: "Africa/Libreville", day: "numeric", month: "short" }).format(at);
}

/** La recherche correspond-elle à la conversation ? Les numéros sont comparés sans mise en forme. */
export function conversationMatches(conv: { name?: string | null; phone?: string | null; last_message_preview?: string | null }, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const qDigits = q.replace(/\D/g, "");
  if (qDigits.length >= 3 && (conv.phone || "").replace(/\D/g, "").includes(qDigits)) return true;
  return `${conv.name || ""} ${conv.last_message_preview || ""}`.toLowerCase().includes(q);
}
