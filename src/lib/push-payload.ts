import { annonceLink } from "./client-queue";
import { cardPlace, cardPrice, cardTitle } from "@/lib/client-card";
import { firstUsefulLine } from "@/lib/email-format";

// Contenu des notifications envoyées à l'application de l'abonné (PWA). Fonctions pures :
// l'envoi lui-même est dans lib/push.ts.

/** Au-delà, les annonces restantes sont regroupées dans une notification de résumé. */
export const MAX_SINGLE_NOTIFICATIONS = 3;

/** Ce que le service worker (public/sw.js) reçoit et affiche. */
export interface PushPayload {
  title: string;
  body: string;
  /** Page ouverte au clic : toujours une adresse du site. */
  url: string;
  /** Deux notifications de même étiquette se remplacent au lieu de s'empiler. */
  tag: string;
  image?: string;
}

/** Champs de l'annonce utilisés dans une notification. */
export interface PushAnnonce {
  id: string;
  type_bien: string | null;
  nb_chambres: number | null;
  quartier: string | null;
  ville: string | null;
  prix: number | null;
  devise: string | null;
  raw_images?: unknown;
}

// SECURITY: le serveur poste vers l'adresse fournie par le navigateur. Seuls les services de
// notification connus sont acceptés, pour qu'un abonné ne puisse pas faire appeler une autre adresse.
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /(^|\.)notify\.windows\.com$/,
  /(^|\.)push\.apple\.com$/,
];

/**
 * L'adresse d'abonnement appartient-elle à un service de notification connu (Chrome, Firefox, Edge, Safari) ?
 *
 * @example isAllowedPushEndpoint("https://fcm.googleapis.com/fcm/send/abc") // true
 */
export function isAllowedPushEndpoint(endpoint: string): boolean {
  try {
    const url = new URL(endpoint);
    return url.protocol === "https:" && PUSH_HOSTS.some((host) => host.test(url.hostname));
  } catch {
    return false;
  }
}

function firstPhoto(images: unknown): string | undefined {
  if (!Array.isArray(images)) return undefined;
  return images.find((u): u is string => typeof u === "string" && u.startsWith("https://"));
}

/**
 * Notification d'une annonce : « Appartement 3 chambres · 250 000 FCFA », puis le lieu.
 *
 * @example annonceNotification(annonce, "https://site/c/jeton").title // "Maison 3 chambres · 250 000 FCFA"
 */
export function annonceNotification(a: PushAnnonce, link: string): PushPayload {
  const title = cardTitle({ typeBien: a.type_bien, chambres: a.nb_chambres });
  const price = cardPrice({ prix: a.prix, devise: a.devise });
  const image = firstPhoto(a.raw_images);
  return {
    title: price ? `${title} · ${price}` : title,
    body: cardPlace({ quartier: a.quartier, ville: a.ville, chambres: null }),
    // Ouvre l'espace sur cette annonce, à regarder ou à passer.
    url: annonceLink(link, a.id),
    tag: `annonce-${a.id}`,
    ...(image ? { image } : {}),
  };
}

/** Notification de résumé, pour les annonces qui n'ont pas eu la leur. */
export function summaryNotification(count: number, link: string): PushPayload {
  return {
    title: "Mi Casa Gabon",
    body: count > 1 ? `${count} autres annonces correspondent à votre recherche.` : "Une autre annonce correspond à votre recherche.",
    url: link,
    tag: "resume",
  };
}

const FIRST_LINK = /https:\/\/[^\s]+/;
const MAX_BODY = 160;

/**
 * Notification tirée d'un message écrit (fin d'accès, paiement confirmé…) : sa première phrase
 * utile, et son premier lien comme page à ouvrir (à défaut, la porte d'entrée de l'application).
 *
 * @example messageNotification("*Mi Casa Gabon*\n\nBonjour Awa,\nVotre accès est ouvert.\nhttps://site/c/jeton").body
 * // "Votre accès est ouvert."
 */
export function messageNotification(message: string): PushPayload {
  const body = firstUsefulLine(message) || "Vous avez un nouveau message.";
  return {
    title: "Mi Casa Gabon",
    body: body.length > MAX_BODY ? `${body.slice(0, MAX_BODY - 1)}…` : body,
    url: FIRST_LINK.exec(message)?.[0] ?? "/espace",
    tag: "message",
  };
}

/** Notification de confirmation, envoyée quand l'abonné active les notifications. */
export function welcomeNotification(link: string): PushPayload {
  return { title: "Notifications activées", body: "Vos nouvelles annonces arriveront ici.", url: link, tag: "bienvenue" };
}

/**
 * Notifications d'un passage : une par annonce jusqu'à trois, puis un résumé pour le reste.
 * Les annonces arrivent déjà triées, la meilleure d'abord.
 *
 * @example planNotifications(cinqAnnonces, link).length // 4 (3 annonces + 1 résumé)
 */
export function planNotifications(annonces: PushAnnonce[], link: string): PushPayload[] {
  const singles = annonces.slice(0, MAX_SINGLE_NOTIFICATIONS).map((a) => annonceNotification(a, link));
  const rest = annonces.length - singles.length;
  return rest > 0 ? [...singles, summaryNotification(rest, link)] : singles;
}
