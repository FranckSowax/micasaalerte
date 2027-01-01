import { sendEmail } from "@/lib/email";
import { messageToEmail } from "@/lib/email-format";
import { normalizePhone, phoneLookupVariants } from "@/lib/login-otp";
import { pushConfig, pushToDemand, webPushSender } from "@/lib/push";
import { messageNotification } from "@/lib/push-payload";
import { createServiceClient } from "@/lib/supabase/server";

// Passerelle des messages aux abonnés depuis le retrait de WhatsApp (WAHA).
// - Par défaut, un message devient une NOTIFICATION de l'application installée par l'abonné
//   (fin d'accès, paiement confirmé…). Sans appareil abonné, il n'est pas remis, sauf si
//   l'appelant demande le secours par e-mail (`emailFallback` : fin d'accès, paiement validé).
// - Le message de bienvenue de l'inscription part directement par E-MAIL (avec le lien de l'espace).
// WHY: tous les envois passent déjà par un seul point d'entrée (sendWhatsAppMessage) : le
// rediriger ici évite de réécrire chaque message d'un coup.

/** Erreur renvoyée quand l'abonné n'a aucun appareil abonné aux notifications (ou pas d'adresse). */
export const NOT_DELIVERED_ERROR = "Destinataire sans notification ni adresse";

/** L'envoi a-t-il échoué faute de destination (pas d'appareil abonné, pas d'adresse) ? */
export function isNotDelivered(error: string | null | undefined): boolean {
  return error === NOT_DELIVERED_ERROR;
}

type Result = { success: boolean; messageId?: string; error?: string };

/** Inscription la plus récente pour ce numéro : identifiant et adresse e-mail. Null si aucune. */
async function demandForPhone(recipient: string): Promise<{ id: string; email: string | null } | null> {
  // Groupe, canal ou identifiant WhatsApp : aucun équivalent dans l'application.
  if (recipient.includes("@")) return null;
  const phone = normalizePhone(recipient);
  if (!/^\d{8,15}$/.test(phone)) return null;
  const { data } = await createServiceClient()
    .from("client_demands")
    .select("id, client_email")
    .in("client_phone", phoneLookupVariants(phone))
    .order("created_at", { ascending: false })
    .limit(1);
  const row = data?.[0];
  return row ? { id: row.id as string, email: (row.client_email as string | null) || null } : null;
}

/**
 * Remet un message à l'abonné qui porte ce numéro, en notification de son application.
 *
 * @example const sent = await sendMessageToApp(demand.client_phone, formatSubscriptionActivatedMessage({ ... }))
 */
export async function sendMessageToApp(recipient: string, message: string): Promise<Result> {
  const config = pushConfig();
  const demand = config ? await demandForPhone(recipient) : null;
  if (!config || !demand) return { success: false, error: NOT_DELIVERED_ERROR };
  const { delivered } = await pushToDemand(createServiceClient(), demand.id, [messageNotification(message)], webPushSender(config));
  return delivered ? { success: true } : { success: false, error: NOT_DELIVERED_ERROR };
}

/**
 * Envoie un message par e-mail à l'abonné qui porte ce numéro (bienvenue, ou secours d'une notification non remise).
 *
 * @example const sent = await sendMessageByEmail(demand.client_phone, formatClientLinkMessage({ welcome: true, ... }))
 */
export async function sendMessageByEmail(recipient: string, message: string): Promise<Result> {
  const demand = await demandForPhone(recipient);
  if (!demand?.email) return { success: false, error: NOT_DELIVERED_ERROR };
  return sendEmail(demand.email, messageToEmail(message));
}
