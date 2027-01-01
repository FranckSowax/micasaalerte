import { clientLink, generateAccessToken } from "@/lib/client-access";
import { pickForDemand, recordSelection } from "@/lib/selection";
import { extendPaidUntil, formatDeadline } from "@/lib/subscription";
import type { createServiceClient } from "@/lib/supabase/server";
import { formatSubscriptionActivatedMessage, sendWhatsAppMessage } from "@/lib/whatsapp";
import type { Annonce, ClientDemand } from "@/types/database";

// Ouverture (ou prolongation) de l'accès d'un abonné après un paiement : validation par l'agent
// ou paiement en ligne confirmé. Une seule fonction pour les deux, afin que l'abonné reçoive la
// même chose : sa nouvelle date de fin, sa première sélection d'annonces et le message WhatsApp.

type Service = ReturnType<typeof createServiceClient>;
type Row = Record<string, unknown>;

export type ActivationResult =
  | { ok: false; error: string }
  | { ok: true; paidUntil: string; notified: boolean; added: number };

/**
 * Ajoute `days` jours à l'accès de l'abonné, lui envoie la confirmation WhatsApp et dépose dans
 * son espace les annonces récentes qui correspondent.
 * WHY: clé service — l'appelant a déjà vérifié à qui appartient la demande (agent connecté, ou
 * référence de paiement confirmée par le portail).
 *
 * @example const result = await activateDemand(service, demand, 2)
 */
export async function activateDemand(service: Service, demand: Row, days: number, now: Date = new Date()): Promise<ActivationResult> {
  const paidUntil = extendPaidUntil(demand, now, days);
  const token = (demand.access_token as string | null) || generateAccessToken();

  const { error } = await service
    .from("client_demands")
    .update({ paid_until: paidUntil, expiry_notified_at: null, is_active: true, access_token: token })
    .eq("id", demand.id as string);
  if (error) {
    // Colonnes d'abonnement absentes : la migration SQL n'a pas été exécutée.
    console.error("Subscription activation failed:", error.message);
    return { ok: false, error: "Activation impossible : relancez supabase_schema.sql dans Supabase." };
  }

  // Premier message de l'abonnement : les annonces récentes qui correspondent sont ajoutées tout de
  // suite à l'espace et annoncées dans le message de validation, sans attendre le passage horaire.
  const active = { ...demand, paid_until: paidUntil, expiry_notified_at: null, is_active: true, access_token: token } as unknown as ClientDemand;
  let picked: Annonce[] = [];
  try {
    picked = await pickForDemand(service, active, now);
  } catch (err) {
    console.error("Activation selection failed:", err instanceof Error ? err.message : err);
  }

  const sent = await sendWhatsAppMessage(
    demand.client_phone as string,
    formatSubscriptionActivatedMessage({
      name: demand.client_name as string | null,
      until: formatDeadline(paidUntil),
      link: clientLink(token),
      count: picked.length,
    }),
    { emailFallback: true }
  );
  if (!sent.success) console.error("Activation message failed:", sent.error);

  // Enregistrées même si le message a échoué : l'abonné les trouve dans son espace.
  const added = picked.length ? await recordSelection(service, active, picked, sent.success && sent.messageId ? sent.messageId : "activation") : 0;
  return { ok: true, paidUntil, notified: sent.success, added };
}
