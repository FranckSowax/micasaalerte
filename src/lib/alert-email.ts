import { isValidEmail, normalizeEmail } from "@/lib/email-format";

// E-mail d'alerte : secours pour l'abonné qui n'a reçu aucune notification de l'application.
// Fonctions pures ; l'envoi se fait dans la tournée (api/cron/demands).

/** Délai minimal entre deux e-mails d'alerte à un même abonné : la tournée passe toutes les heures. */
export const ALERT_EMAIL_GAP_MS = 4 * 60 * 60 * 1000;

/** Valeur de `client_demand_sends.message_id` pour une annonce signalée par notification. */
export const PUSH_MESSAGE_ID = "push";

const EMAIL_PREFIX = "email:";

/** Valeur de `message_id` pour une annonce signalée par e-mail. */
export function emailMessageId(id: string | undefined): string {
  return `${EMAIL_PREFIX}${id || "envoye"}`;
}

/** L'annonce a-t-elle été signalée par e-mail ? */
export function isEmailMessageId(messageId: unknown): boolean {
  return typeof messageId === "string" && messageId.startsWith(EMAIL_PREFIX);
}

interface SendRow {
  message_id?: unknown;
  sent_at?: unknown;
  status?: unknown;
}

/**
 * Faut-il écrire à cet abonné, et combien d'annonces annoncer ? Null : pas d'adresse, ou dernier
 * e-mail trop récent. Le nombre compte aussi les annonces ajoutées sans signal depuis le dernier e-mail.
 *
 * @example planAlertEmail("awa@exemple.com", [], 3, new Date()) // { to: "awa@exemple.com", count: 3 }
 */
export function planAlertEmail(
  address: string | null | undefined,
  sends: SendRow[],
  added: number,
  now: Date
): { to: string; count: number } | null {
  const to = normalizeEmail(address);
  if (!added || !isValidEmail(to)) return null;

  const time = (row: SendRow) => (typeof row.sent_at === "string" ? Date.parse(row.sent_at) || 0 : 0);
  const last = sends.filter((s) => isEmailMessageId(s.message_id)).reduce((max, s) => Math.max(max, time(s)), 0);
  if (!last) return { to, count: added };
  if (now.getTime() - last < ALERT_EMAIL_GAP_MS) return null;

  const waiting = sends.filter((s) => !s.message_id && s.status !== "failed" && time(s) > last).length;
  return { to, count: added + waiting };
}
