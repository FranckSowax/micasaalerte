import { isExpired } from "./annonce-lifetime";
import { isShownToClient } from "./client-decision";

// Visibilité d'une annonce envoyée dans l'espace d'un abonné.
// WHY: une seule règle pour l'espace client et pour la fiche client de l'agent, sinon l'agent
// verrait des annonces « affichées » que l'abonné ne voit plus (ou l'inverse).

export type HiddenReason =
  | "failed"
  | "missing"
  | "duplicate"
  | "deleted"
  | "no_longer_matches"
  | "withdrawn"
  | "expired";

/** Libellés pour l'agent. */
export const HIDDEN_REASON_LABELS: Record<HiddenReason, string> = {
  failed: "Échec de l'envoi WhatsApp",
  missing: "Annonce supprimée de la base",
  duplicate: "Version précédente (renvoyée après un changement)",
  deleted: "Supprimée par le client",
  no_longer_matches: "Ne correspond plus aux critères",
  withdrawn: "Annonce retirée (louée, vendue ou signalée)",
  expired: "Annonce de plus de 60 heures",
};

export interface VisibilityInput {
  /** Statut de l'envoi : sent, delivered, read, failed. */
  sendStatus: string | null | undefined;
  /** Tri de l'abonné : new, kept, removed, deleted. */
  clientStatus: string | null | undefined;
  annonce: { status?: string | null; fb_posted_at?: string | null; created_at?: string | null } | null | undefined;
  /** L'annonce a déjà été montrée plus haut (envoi plus récent de la même annonce). */
  alreadySeen: boolean;
  /** Résultat du matching avec les critères actuels (après apprentissage). */
  eligible: boolean;
  score: number;
  minScore: number;
}

/**
 * Indique si l'abonné voit l'annonce dans son espace, et sinon pourquoi.
 * Les annonces qu'il a déjà classées (retenues, écartées) restent visibles : c'est son propre tri.
 *
 * @example sendVisibility({ sendStatus: "sent", clientStatus: "new", annonce: { status: "archived" }, alreadySeen: false, eligible: true, score: 80, minScore: 50 })
 * // { shown: false, reason: "withdrawn" }
 */
export function sendVisibility(input: VisibilityInput, now: Date = new Date()): { shown: boolean; reason: HiddenReason | null } {
  const hide = (reason: HiddenReason) => ({ shown: false, reason });
  if (input.sendStatus === "failed") return hide("failed");
  if (!input.annonce) return hide("missing");
  if (input.alreadySeen) return hide("duplicate");
  const clientStatus = input.clientStatus || "new";
  if (!isShownToClient(clientStatus)) return hide("deleted");
  if (clientStatus === "new") {
    if (!input.eligible || input.score < input.minScore) return hide("no_longer_matches");
    if (input.annonce.status === "archived") return hide("withdrawn");
    if (isExpired(input.annonce, now)) return hide("expired");
  }
  return { shown: true, reason: null };
}
