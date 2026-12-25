import { distanceKm } from "@/lib/geo";

// Arrivée de l'abonné dans son espace : une annonce à la fois, à regarder ou à passer.
// Fonctions pures : l'ordre des annonces et les raisons affichées (budget, secteur).

interface QueueItem {
  id: string;
  status: string;
  sentAt: string | null;
}

/**
 * Annonces présentées à l'arrivée : celle de la notification d'abord (même déjà triée), puis
 * celles qui restent à trier, la plus récente en premier.
 *
 * @example arrivalQueue(annonces, "b") // ["b", "c", "a"]
 */
export function arrivalQueue(annonces: QueueItem[], focus: string | null): string[] {
  const time = (a: QueueItem) => (a.sentAt ? Date.parse(a.sentAt) || 0 : 0);
  const rest = annonces.filter((a) => a.status === "new" && a.id !== focus).sort((a, b) => time(b) - time(a));
  const first = focus ? annonces.filter((a) => a.id === focus) : [];
  return [...first, ...rest].map((a) => a.id);
}

/** Lien d'une notification : l'espace, ouvert sur l'annonce signalée. */
export function annonceLink(spaceLink: string, annonceId: string): string {
  return `${spaceLink}?annonce=${encodeURIComponent(annonceId)}`;
}

interface MatchInput {
  prix: number | null;
  geo: { lat: number; lon: number } | null;
}

/**
 * Pourquoi l'annonce est proposée, en quelques mots. Rien n'est dit de ce qu'on ignore.
 * @example matchReasons({ prix: 200000, geo: null }, 250000, []) // ["Dans votre budget"]
 */
export function matchReasons(a: MatchInput, prixMax: number | null | undefined, zones: { lat: number; lon: number; radiusKm: number }[]): string[] {
  const reasons: string[] = [];
  if (a.prix && prixMax && a.prix <= prixMax) reasons.push("Dans votre budget");
  if (a.geo && zones.length) {
    const geo = a.geo;
    const nearest = zones.map((z) => ({ km: distanceKm(z, geo), radius: z.radiusKm })).sort((x, y) => x.km - x.radius - (y.km - y.radius))[0];
    // WHY: le lieu d'une annonce est celui du quartier, pas de l'adresse : la distance est approximative.
    reasons.push(nearest.km <= nearest.radius ? "Dans votre secteur" : `À environ ${Math.max(1, Math.round(nearest.km))} km de votre secteur`);
  }
  return reasons;
}

/**
 * Ancienneté courte : « il y a 20 min », « il y a 3 h », « il y a 2 jours ».
 * @example ageLabel("2026-01-01T10:00:00Z", Date.parse("2026-01-01T13:00:00Z")) // "il y a 3 h"
 */
export function ageLabel(iso: string | null, now: number): string | null {
  const at = iso ? Date.parse(iso) : NaN;
  if (Number.isNaN(at)) return null;
  const minutes = Math.floor((now - at) / 60000);
  if (minutes < 1) return "à l'instant";
  if (minutes < 60) return `il y a ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `il y a ${hours} h`;
  const days = Math.floor(hours / 24);
  return `il y a ${days} jour${days > 1 ? "s" : ""}`;
}
