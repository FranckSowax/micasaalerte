import { randomBytes } from "crypto";

// Paiement Mobile Money en ligne (Airtel Money, Moov Money) par le portail futursowax.com/paiement.
// Le portail crée la facture chez E-Billing, reçoit les notifications et garde le statut de chaque
// transaction : l'application n'a aucune clé, elle fait trois appels (inscription, facture, statut).
// SECURITY: tous les appels partent du serveur, le montant vient de la formule choisie (jamais du
// navigateur), et rien n'est livré sans un statut « terminé » d'un montant au moins égal à l'attendu.

/** Préfixe des références : le portail range les ventes par boutique d'après ce préfixe. */
export const REFERENCE_PREFIX = "MICAS";

/** Validité d'une facture E-Billing, en minutes. */
export const BILL_EXPIRY_MINUTES = 60;
/** Au-delà (validité + 30 min), une tentative non payée est close après une dernière vérification. */
export const ATTEMPT_EXPIRY_MS = (BILL_EXPIRY_MINUTES + 30) * 60_000;
/** Une tentative récente du même montant est réutilisée (double clic). */
export const REUSE_WINDOW_MS = 5 * 60_000;

export const MIN_AMOUNT = 100;
export const MAX_AMOUNT = 500_000;

/** Statuts d'un paiement en ligne dans subscription_payments. */
export type OnlineStatus = "initiated" | "confirmed" | "failed" | "expired" | "a_verifier";
/** Statut montré à l'abonné. */
export type PublicStatus = "pending" | "success" | "failed" | "expired" | "a_verifier";

export function publicStatus(status: string | null | undefined): PublicStatus {
  if (status === "confirmed") return "success";
  if (status === "failed" || status === "expired" || status === "a_verifier") return status;
  return "pending";
}

/**
 * Référence unique et imprévisible : MICAS_<horodatage>_<12 caractères hexadécimaux>.
 *
 * @example newReference() // "MICAS_1764410000000_A1B2C3D4E5F6"
 */
export function newReference(now: Date = new Date()): string {
  return `${REFERENCE_PREFIX}_${now.getTime()}_${randomBytes(6).toString("hex").toUpperCase()}`;
}

/** Une référence a-t-elle la forme de celles générées ici ? */
export function isOnlineReference(value: string | null | undefined): value is string {
  return /^MICAS_\d{13}_[0-9A-F]{12}$/.test(value || "");
}

/**
 * Numéro gabonais aux deux formats demandés par le portail : local à 9 chiffres (077123456)
 * et international (24177123456). Null si le numéro n'est pas gabonais.
 *
 * @example gabonNumbers("+241 77 12 34 56") // { local: "077123456", msisdn: "24177123456" }
 */
export function gabonNumbers(phone: string | null | undefined): { local: string; msisdn: string } | null {
  let digits = (phone || "").replace(/\D/g, "");
  if (digits.startsWith("00241")) digits = digits.slice(5);
  else if (digits.startsWith("241") && digits.length >= 11) digits = digits.slice(3);
  if (digits.length === 9 && digits.startsWith("0")) digits = digits.slice(1);
  if (digits.length !== 8) return null;
  return { local: `0${digits}`, msisdn: `241${digits}` };
}

export interface PortalConfig {
  /** Adresse du portail, sans barre finale. */
  url: string;
  /** Adresse publique du site (en-têtes Origin / Referer et page de retour). */
  site: string;
  /** Numéro envoyé quand celui de l'abonné n'est pas gabonais (il saisit le sien sur E-Billing). */
  fallbackPhone: string;
  /** E-mail demandé par E-Billing : les abonnés n'en ont pas, on envoie celui du service. */
  email: string;
}

export function portalConfig(site: string, env: Record<string, string | undefined> = process.env): PortalConfig {
  return {
    url: (env.MOBILE_MONEY_PORTAL_URL || "https://futursowax.com/paiement").trim().replace(/\/+$/, ""),
    site: site.replace(/\/+$/, ""),
    fallbackPhone: (env.MOBILE_MONEY_PHONE || env.PAYMENT_CONTACT_PHONE || "077247245").trim(),
    email: (env.MOBILE_MONEY_EMAIL || "paiement@micasagabon.com").trim(),
  };
}

/** Le portail a renvoyé une page HTML (captcha, blocage) ou n'a pas répondu : jamais un échec de paiement. */
export class PortalUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PortalUnavailableError";
  }
}

/**
 * En-tête navigateur envoyé au portail, à la lettre près celui du guide d'intégration.
 * HACK: le pare-feu du portail coupe la connexion si la chaîne contient « (KHTML, like Gecko) »
 * (constaté le 29/11/2026) : ne pas la « corriger » en chaîne Chrome complète.
 */
export const PORTAL_USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/125.0 Safari/537.36";

type Json = Record<string, unknown>;

async function portal(config: PortalConfig, path: string, form?: Record<string, string | number>): Promise<{ ok: boolean; json: Json }> {
  // Protection anti-robot du portail : ces en-têtes sont attendus sur chaque appel.
  const headers: Record<string, string> = {
    "User-Agent": PORTAL_USER_AGENT,
    Origin: config.site,
    Referer: `${config.site}/`,
    Accept: "application/json",
  };
  if (form) headers["Content-Type"] = "application/x-www-form-urlencoded";
  let text: string;
  let ok: boolean;
  let status: number;
  try {
    const res = await fetch(`${config.url}/${path}`, {
      method: form ? "POST" : "GET",
      headers,
      body: form ? new URLSearchParams(Object.entries(form).map(([k, v]) => [k, String(v)])) : undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
    ok = res.ok;
    status = res.status;
    text = await res.text();
  } catch (error) {
    throw new PortalUnavailableError(error instanceof Error ? error.message : "portail injoignable");
  }
  if (text.trimStart().startsWith("<")) {
    // Le code HTTP et le titre de la page disent ce qui bloque (captcha, pare-feu, maintenance).
    const title = text.match(/<title[^>]*>([^<]{0,80})/i)?.[1]?.trim() || "sans titre";
    throw new PortalUnavailableError(`réponse HTML (portail bloqué) : HTTP ${status}, « ${title} »`);
  }
  try {
    return { ok, json: JSON.parse(text) as Json };
  } catch {
    throw new PortalUnavailableError("réponse illisible");
  }
}

export interface Bill {
  billId: string;
  /** Adresse E-Billing vers laquelle poster la facture. */
  postUrl: string;
}

/**
 * Inscrit le paiement sur le portail puis crée la facture E-Billing (façon B du guide : le montant
 * n'apparaît jamais chez le client). À appeler après avoir enregistré la tentative en base.
 *
 * @example const { billId, postUrl } = await createBill(config, { reference, amount: 1000, phone, name: "Awa", description: "Mi Casa Gabon - 1 jour" })
 */
export async function createBill(
  config: PortalConfig,
  p: { reference: string; amount: number; phone: string | null; name: string | null; description: string; userId?: string }
): Promise<Bill> {
  const numbers = gabonNumbers(p.phone) ?? gabonNumbers(config.fallbackPhone);
  if (!numbers) throw new Error("Numéro de paiement invalide");
  const description = p.description.slice(0, 100);

  const init = await portal(config, "init.php", {
    external_reference: p.reference,
    amount: p.amount,
    phone_number: numbers.local,
    description,
    ...(p.userId ? { user_id: p.userId } : {}),
  });
  if (!init.ok || init.json.success !== true) {
    throw new Error(`Inscription refusée : ${String(init.json.details ?? init.json.error ?? "raison inconnue")}`);
  }

  const bill = await portal(config, "portal.php?format=json", {
    amount: p.amount,
    short_description: description,
    reference: p.reference,
    email: config.email,
    msisdn: numbers.msisdn,
    name: (p.name || "Client Mi Casa").slice(0, 60),
    callback_url: returnUrl(config, p.reference),
    expiry_period: BILL_EXPIRY_MINUTES,
    format: "json",
  });
  const data = (bill.json.data ?? {}) as Json;
  const billId = data.bill_id;
  const postUrl = data.post_url;
  if (!bill.ok || bill.json.success === false || !billId || typeof postUrl !== "string") {
    throw new Error(`Facture non créée : ${String(bill.json.error ?? "raison inconnue")}`);
  }
  // SECURITY: la page de redirection poste vers cette adresse : elle doit être en HTTPS.
  if (!/^https:\/\//i.test(postUrl)) throw new Error("Adresse de paiement inattendue");
  return { billId: String(billId), postUrl };
}

/** Page de retour de l'abonné après E-Billing. Son ouverture ne prouve rien : le serveur revérifie. */
export function returnUrl(config: Pick<PortalConfig, "site">, reference: string): string {
  return `${config.site.replace(/\/+$/, "")}/paiement/verification?ref=${encodeURIComponent(reference)}`;
}

export type CheckOutcome = "success" | "a_verifier" | "failed" | "pending";

export interface CheckResult {
  outcome: CheckOutcome;
  /** Montant réellement payé : fiable seulement quand le paiement est terminé. */
  paidAmount: number | null;
  transactionId: string | null;
  paymentSystem: string | null;
  /** Réponse du portail, gardée en cas de litige. */
  raw: Json;
}

/**
 * Lecture de la réponse de check_status.php.
 * WHY: tant que le paiement n'est pas terminé, le montant affiché peut être faux (100 FCFA en mode
 * test) ; il n'est comparé à l'attendu qu'une fois is_completed vrai. Un montant inférieur
 * (facture recréée moins chère avec notre référence) ne livre rien : contrôle par l'agent.
 *
 * @example interpretStatus({ is_completed: true, amount: 1000 }, 1000).outcome // "success"
 */
export function interpretStatus(data: Json | null | undefined, expectedAmount: number): CheckResult {
  const d = data ?? {};
  const amount = Number(d.amount);
  const base = {
    paidAmount: Number.isFinite(amount) ? amount : null,
    transactionId: typeof d.transaction_id === "string" && d.transaction_id ? d.transaction_id : null,
    paymentSystem: typeof d.payment_system === "string" && d.payment_system ? d.payment_system : null,
    raw: d,
  };
  if (d.is_completed === true) {
    return { ...base, outcome: Number.isFinite(amount) && amount >= expectedAmount ? "success" : "a_verifier" };
  }
  if (d.is_failed === true) return { ...base, outcome: "failed", paidAmount: null };
  return { ...base, outcome: "pending", paidAmount: null };
}

/**
 * Statut d'une référence sur le portail. Lève PortalUnavailableError si le portail ne répond pas :
 * l'appelant garde alors le paiement « en attente », jamais « échoué ».
 */
export async function checkStatus(config: PortalConfig, reference: string, expectedAmount: number): Promise<CheckResult> {
  const { json } = await portal(config, `check_status.php?external_reference=${encodeURIComponent(reference)}`);
  return interpretStatus((json.data ?? null) as Json | null, expectedAmount);
}
