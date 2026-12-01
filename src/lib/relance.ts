import { isValidPhone, normalizePhone, phoneLookupVariants } from "./login-otp";
import { alternateGabonChatId } from "./whatsapp";

// Relance ponctuelle de personnes qui n'ont pas pu recevoir leur code (numéro refusé par WhatsApp).
// WHY: envoi à de vrais clients — la liste est vérifiée avant tout envoi, plafonnée, sans doublon,
// et les personnes déjà inscrites en sont retirées (elles sont activées depuis Clients).

/** Destinataires au plus par envoi. */
export const RELANCE_MAX_RECIPIENTS = 30;
/** Longueur maximale du message. */
export const RELANCE_MAX_MESSAGE = 1000;
/** Pause entre deux envois, pour ne pas ressembler à un envoi de masse aux yeux de WhatsApp. */
export const RELANCE_PAUSE_MS = 3000;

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
