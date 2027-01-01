import { sendEmail } from "@/lib/email";
import { messageToEmail } from "@/lib/email-format";
import type { createServiceClient } from "@/lib/supabase/server";
import { messagingChannel, sendWhatsAppMessage } from "@/lib/whatsapp";

// Messages à l'agent (paiement reçu, déclaré ou à contrôler).
// WHY: en mode « app », sendWhatsAppMessage ne joint que les ABONNÉS, par leur inscription.
// L'agent n'en a pas : ses alertes se perdaient. Elles partent à l'adresse de son compte.

type Service = ReturnType<typeof createServiceClient>;

/** Objet de l'e-mail : première ligne du message, sans marque ni gras. */
function subjectOf(message: string): string {
  const title = message.split("\n")[0].replace(/\*/g, "").replace(/^Mi Casa Gabon\s*—\s*/, "").trim();
  return `${title.charAt(0).toUpperCase()}${title.slice(1)} · Mi Casa Gabon`;
}

/**
 * Prévient l'agent : e-mail quand l'application est en service, sinon WhatsApp (numéro des Paramètres).
 * Ne lève jamais : une alerte perdue ne doit bloquer ni un paiement ni sa déclaration.
 *
 * @example await notifyAgentMessage(service, payment.user_id, formatOnlinePaymentMessage({ ... }))
 */
export async function notifyAgentMessage(service: Service, agentId: string, message: string): Promise<boolean> {
  try {
    const channel = messagingChannel();
    if (!channel) return false;
    const { data, error } = await service.from("profiles").select("email, whatsapp_phone").eq("id", agentId).maybeSingle();
    if (error) throw new Error(error.message);
    const to = ((channel === "app" ? data?.email : data?.whatsapp_phone) as string | null | undefined) || null;
    if (!to) return false;
    const sent =
      channel === "app"
        ? await sendEmail(to, { ...messageToEmail(message, { button: "Ouvrir les paiements" }), subject: subjectOf(message) })
        : await sendWhatsAppMessage(to, message);
    if (!sent.success) console.error("Agent notice not delivered:", sent.error);
    return sent.success;
  } catch (err) {
    console.error("Agent notice failed:", err instanceof Error ? err.message : err);
    return false;
  }
}
