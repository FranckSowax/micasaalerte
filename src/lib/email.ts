import type { EmailContent } from "@/lib/email-format";

// Envoi des e-mails de la plateforme (code de connexion et d'inscription, message de bienvenue)
// par l'API de Resend. Sans clé, rien ne part.
// SECURITY: la clé RESEND_API_KEY reste sur le serveur ; aucune adresse n'est écrite dans les journaux.

const RESEND_URL = "https://api.resend.com/emails";
const TIMEOUT_MS = 15_000;
const DEFAULT_FROM = "Mi Casa Gabon <bonjour@micasagabon.com>";

/** L'envoi d'e-mails est-il configuré (RESEND_API_KEY) ? */
export function isEmailConfigured(env: Record<string, string | undefined> = process.env): boolean {
  return !!(env.RESEND_API_KEY || "").trim();
}

export interface EmailResult {
  success: boolean;
  messageId?: string;
  error?: string;
}

/**
 * Envoie un e-mail. Ne lève jamais : l'échec est renvoyé à l'appelant.
 *
 * @example const sent = await sendEmail("awa@exemple.com", messageToEmail(texte))
 */
export async function sendEmail(to: string, content: EmailContent): Promise<EmailResult> {
  const key = (process.env.RESEND_API_KEY || "").trim();
  if (!key) return { success: false, error: "E-mail non configuré" };
  try {
    const res = await fetch(RESEND_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: (process.env.EMAIL_FROM || "").trim() || DEFAULT_FROM,
        to: [to],
        subject: content.subject,
        text: content.text,
        html: content.html,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const data = (await res.json().catch(() => null)) as { id?: string; message?: string; name?: string } | null;
    if (!res.ok) return { success: false, error: `Resend ${res.status} : ${data?.message || data?.name || "refus"}` };
    return { success: true, messageId: data?.id };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : "Resend injoignable" };
  }
}
