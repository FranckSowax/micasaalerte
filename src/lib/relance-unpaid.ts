import { isValidPhone, normalizePhone } from "./login-otp";
import { relanceLookupVariants } from "./relance";
import { neverActivated, subscriptionState } from "./subscription";
import { UNPAID_MAX_TEMPLATE } from "./relance-unpaid-message";

// Relance groupée des inscrits qui n'ont jamais activé leur accès (page Admin › Relance).
// WHY: la plupart des inscrits ne vont pas jusqu'au paiement. Un message personnel, avec leur
// prénom et le lien de leur espace, se fait en un clic au lieu d'une conversation à la fois.

export { DEFAULT_UNPAID_MESSAGE, UNPAID_MAX_TEMPLATE } from "./relance-unpaid-message";

/** Inscriptions prises en compte : celles des 30 derniers jours. */
export const UNPAID_WINDOW_DAYS = 30;

export interface UnpaidRow {
  id: string;
  client_name?: string | null;
  client_phone?: string | null;
  access_token?: string | null;
  trial_ends_at?: string | null;
  paid_until?: string | null;
  created_at?: string | null;
  is_active?: boolean | null;
  /** Une tentative de paiement existe (en ligne ou déclarée). */
  attempted?: boolean;
}

export interface UnpaidEntry {
  id: string;
  name: string;
  phone: string;
  createdAt: string | null;
  /** A déjà essayé de payer : à traiter plutôt à la main. */
  attempted: boolean;
}

/** Prénom affiché : le premier mot du nom donné à l'inscription. */
export function firstName(name: string | null | undefined): string {
  return (name || "").trim().split(/\s+/)[0] || "";
}

/**
 * Inscrits à relancer : inscription active, jamais activée, sans accès en cours, avec un numéro
 * valide et un lien d'espace. Une personne inscrite deux fois (ancienne et nouvelle numérotation)
 * n'apparaît qu'une fois, sous sa première inscription. Les plus récents d'abord.
 *
 * @example selectUnpaid(rows) // [{ id, name: "Andress", phone: "2417…", attempted: false }]
 */
export function selectUnpaid(rows: UnpaidRow[], now: Date = new Date()): UnpaidEntry[] {
  const eligible = rows
    .filter((row) => row.is_active !== false && row.access_token)
    .filter((row) => neverActivated(row) && subscriptionState(row, now).status === "expired")
    .map((row) => ({ row, phone: normalizePhone(row.client_phone) }))
    .filter(({ phone }) => isValidPhone(phone))
    .sort((a, b) => (a.row.created_at || "").localeCompare(b.row.created_at || ""));

  const seen = new Map<string, UnpaidEntry>();
  const entries: UnpaidEntry[] = [];
  for (const { row, phone } of eligible) {
    const keys = relanceLookupVariants(phone).map((v) => normalizePhone(v));
    const existing = keys.map((k) => seen.get(k)).find(Boolean);
    if (existing) {
      existing.attempted ||= row.attempted === true;
      continue;
    }
    const entry: UnpaidEntry = { id: row.id, name: firstName(row.client_name), phone, createdAt: row.created_at ?? null, attempted: row.attempted === true };
    keys.forEach((k) => seen.set(k, entry));
    entries.push(entry);
  }
  return entries.reverse();
}

/**
 * Modèle de message nettoyé ; null s'il est vide, trop long ou sans {lien}.
 *
 * @example cleanUnpaidTemplate("Bonjour {prénom} : {lien}") // "Bonjour {prénom} : {lien}"
 */
export function cleanUnpaidTemplate(template: unknown): string | null {
  const text = typeof template === "string" ? template.trim() : "";
  if (!text || text.length > UNPAID_MAX_TEMPLATE || !text.includes("{lien}")) return null;
  return text;
}

/**
 * Message d'une personne : prénom et lien insérés. Sans prénom, « Bonjour {prénom}, » devient « Bonjour, ».
 *
 * @example fillUnpaidMessage("Bonjour {prénom}, voici : {lien}", { name: "Andress", link: "https://…/c/x" })
 */
export function fillUnpaidMessage(template: string, params: { name: string; link: string }): string {
  return template
    .replace(/[ \t]*\{pr[ée]nom\}/gi, params.name ? ` ${params.name}` : "")
    .replace(/\{lien\}/g, params.link);
}
