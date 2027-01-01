import { isValidPhone, normalizePhone, phoneLookupVariants } from "./login-otp";
import { isNotDelivered } from "./message-channel";
import { alternateGabonChatId, isNotOnWhatsApp, isWhatsAppRateLimited, type MessagingChannel } from "./whatsapp";

// Relance ponctuelle de personnes qui n'ont pas pu recevoir leur code (numéro refusé par WhatsApp).
// WHY: envoi à de vrais clients — la liste est vérifiée avant tout envoi, plafonnée, sans doublon,
// et les personnes déjà inscrites en sont retirées (elles sont activées depuis Clients).

/** Destinataires au plus par envoi. */
export const RELANCE_MAX_RECIPIENTS = 10;
/** Longueur maximale du message. */
export const RELANCE_MAX_MESSAGE = 1000;
/**
 * Pause entre deux personnes. WHY: chaque numéro inconnu des contacts déclenche une vérification
 * chez WhatsApp (deux avec l'ancienne numérotation), et WhatsApp les limite.
 */
export const RELANCE_PAUSE_MS = 20_000;
/** Pause en mode application : notification ou e-mail, Resend ne limite que les envois par seconde. */
const RELANCE_APP_PAUSE_MS = 1_000;

/** @example relancePauseMs(messagingChannel()) // 1000 quand l'application remplace WhatsApp */
export function relancePauseMs(channel: MessagingChannel | null): number {
  return channel === "app" ? RELANCE_APP_PAUSE_MS : RELANCE_PAUSE_MS;
}

export type RelanceStatus = "send" | "client" | "invalid" | "duplicate";

export interface RelanceEntry {
  /** Ce qui a été saisi. */
  input: string;
  /** Numéro normalisé (chiffres), vide si invalide. */
  phone: string;
  status: RelanceStatus;
}

/**
 * Découpe la liste saisie (une ligne, une virgule ou un point-virgule par numéro) et normalise
 * chaque numéro. Les doublons et les numéros invalides sont gardés pour être montrés.
 *
 * @example parseRelanceNumbers("+241 77 12 34 56\n24177123456") // 2 entrées, la seconde « duplicate »
 */
export function parseRelanceNumbers(text: string): RelanceEntry[] {
  const seen = new Set<string>();
  return text
    .split(/[\n,;]+/)
    .map((raw) => raw.trim())
    .filter(Boolean)
    .map((input) => {
      const phone = normalizePhone(input);
      if (!isValidPhone(phone)) return { input, phone: "", status: "invalid" as const };
      if (seen.has(phone)) return { input, phone, status: "duplicate" as const };
      seen.add(phone);
      return { input, phone, status: "send" as const };
    });
}

/**
 * Écritures possibles d'un numéro dans client_demands : avec ou sans « + », avec le 0 national
 * gardé après 241, et dans l'ancienne numérotation (241 07 / 241 77…).
 *
 * @example relanceLookupVariants("24177123456") // contient "24107123456" et "+24107123456"
 */
export function relanceLookupVariants(phone: string): string[] {
  const variants = new Set(phoneLookupVariants(phone));
  const legacy = alternateGabonChatId(`${phone}@c.us`)?.split("@")[0];
  if (legacy) phoneLookupVariants(legacy).forEach((v) => variants.add(v));
  return Array.from(variants);
}

/**
 * Marque « client » les numéros déjà inscrits, d'après les numéros trouvés en base.
 *
 * @example markClients(entries, new Set(["+24107123456"]))
 */
export function markClients(entries: RelanceEntry[], storedPhones: Set<string>): RelanceEntry[] {
  const stored = new Set(Array.from(storedPhones, (p) => normalizePhone(p)));
  return entries.map((entry) =>
    entry.status === "send" && relanceLookupVariants(entry.phone).some((v) => stored.has(normalizePhone(v)))
      ? { ...entry, status: "client" as const }
      : entry
  );
}

/** Message à envoyer, nettoyé ; null s'il est vide ou trop long. */
export function cleanRelanceMessage(message: unknown): string | null {
  const text = typeof message === "string" ? message.trim() : "";
  return text && text.length <= RELANCE_MAX_MESSAGE ? text : null;
}

export interface RelanceResult {
  phone: string;
  ok: boolean;
  reason: string | null;
}

const REASON_NOT_ON_WHATSAPP = "Pas de WhatsApp sur ce numéro, ni sur l'ancien";
const REASON_RATE_LIMITED = "WhatsApp freine les envois : réessayez dans quelques heures";
const REASON_NOT_SENT = "Pas envoyé : relance arrêtée, WhatsApp freine";
const REASON_UNREACHABLE = "Ni notification ni adresse e-mail";
const REASON_REFUSED = "Envoi refusé, réessayez plus tard";

/**
 * Envoie le message à chaque destinataire, l'un après l'autre, et s'arrête au premier frein de
 * WhatsApp : les suivants sont marqués « pas envoyé ».
 * WHY: insister quand WhatsApp freine expose le numéro de Mi Casa à une suspension.
 *
 * @example await runRelance(phones, (phone) => sendWhatsAppMessage(phone, text), sleep)
 */
export async function runRelance(
  phones: string[],
  send: (phone: string) => Promise<{ success: boolean; error?: string }>,
  pause: () => Promise<void>
): Promise<RelanceResult[]> {
  const results: RelanceResult[] = [];
  for (let index = 0; index < phones.length; index++) {
    const phone = phones[index];
    if (index > 0) await pause();
    const sent = await send(phone);
    if (sent.success) {
      results.push({ phone, ok: true, reason: null });
      continue;
    }
    if (isWhatsAppRateLimited(sent.error)) {
      results.push({ phone, ok: false, reason: REASON_RATE_LIMITED });
      for (const rest of phones.slice(index + 1)) results.push({ phone: rest, ok: false, reason: REASON_NOT_SENT });
      break;
    }
    const reason = isNotDelivered(sent.error) ? REASON_UNREACHABLE : isNotOnWhatsApp(sent.error) ? REASON_NOT_ON_WHATSAPP : REASON_REFUSED;
    results.push({ phone, ok: false, reason });
  }
  return results;
}
