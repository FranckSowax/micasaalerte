import { createHmac, randomBytes, randomInt, timingSafeEqual } from "crypto";

// Connexion par code à usage unique envoyé par e-mail (agent ou abonné).
// WHY: aucun code n'est enregistré en base. Le défi (adresse, expiration, identifiant) est déposé
// dans un cookie signé ; la signature dépend du code, que seul l'e-mail transporte. Sans le code,
// le cookie ne permet ni de le retrouver ni d'en fabriquer un autre.

export const OTP_COOKIE = "mca_login_otp";
export const OTP_TTL_MS = 5 * 60_000;
export const OTP_MAX_ATTEMPTS = 5;
const OTP_DIGITS = 6;

export interface OtpChallenge {
  /** Adresse e-mail (en minuscules) à laquelle le code a été envoyé. */
  to: string;
  /** Numéro d'une inscription sans e-mail à rattacher à cette adresse quand le code est validé. */
  linkPhone?: string;
  /** Expiration, en millisecondes depuis l'époque Unix. */
  exp: number;
  /** Identifiant aléatoire du défi : compte les tentatives et empêche la réutilisation. */
  nonce: string;
}

// Gabon : indicatif 241 puis 8 chiffres. « +241 077 12 34 56 » garde à tort le 0 national.
const GABON_WITH_TRUNK_ZERO = /^2410(\d{8})$/;
const GABON_INTERNATIONAL = /^241(\d{8})$/;

/**
 * Numéro WhatsApp réduit à ses chiffres, sans préfixe international « 00 ».
 * WHY: un numéro gabonais saisi avec son 0 national après l'indicatif (« +241 077… ») n'existe
 * pas pour WhatsApp ; le 0 est retiré pour que le message parte.
 *
 * @example normalizePhone("+241 77 12 34 56") // "24177123456"
 * @example normalizePhone("+241 077 12 34 56") // "24177123456"
 */
export function normalizePhone(input: string | null | undefined): string {
  return (input || "").replace(/\D/g, "").replace(/^00/, "").replace(GABON_WITH_TRUNK_ZERO, "241$1");
}

/**
 * Écritures sous lesquelles un numéro normalisé a pu être enregistré : avec ou sans « + », et,
 * pour un numéro gabonais, avec le 0 national gardé par les inscriptions antérieures au correctif.
 *
 * @example phoneLookupVariants("24177123456") // ["24177123456", "+24177123456", "241077123456", "+241077123456"]
 */
export function phoneLookupVariants(phone: string): string[] {
  const variants = [phone, `+${phone}`];
  const gabon = GABON_INTERNATIONAL.exec(phone);
  if (gabon) variants.push(`2410${gabon[1]}`, `+2410${gabon[1]}`);
  return variants;
}

/** Un numéro plausible : 8 à 15 chiffres. */
export function isValidPhone(digits: string): boolean {
  return /^\d{8,15}$/.test(digits);
}

/** Code à 6 chiffres tiré d'un générateur cryptographique. */
export function generateCode(): string {
  return randomInt(0, 10 ** OTP_DIGITS).toString().padStart(OTP_DIGITS, "0");
}

function sign(payload: string, code: string, secret: string): Buffer {
  return createHmac("sha256", secret).update(`${payload}.${code}`).digest();
}

/**
 * Crée le défi et sa valeur de cookie pour un code donné.
 *
 * @example const { cookie } = sealChallenge("awa@exemple.com", "042917", secret)
 */
export function sealChallenge(
  to: string,
  code: string,
  secret: string,
  now: number = Date.now(),
  linkPhone?: string
): { challenge: OtpChallenge; cookie: string } {
  const challenge: OtpChallenge = { to, ...(linkPhone ? { linkPhone } : {}), exp: now + OTP_TTL_MS, nonce: randomBytes(12).toString("base64url") };
  const payload = Buffer.from(JSON.stringify(challenge)).toString("base64url");
  return { challenge, cookie: `${payload}.${sign(payload, code, secret).toString("base64url")}` };
}

/** Lit le défi d'un cookie, sans rien vérifier. Null si le cookie est illisible. */
export function readChallenge(cookie: string | null | undefined): OtpChallenge | null {
  const payload = (cookie || "").split(".")[0];
  if (!payload) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Partial<OtpChallenge>;
    if (typeof data.to !== "string" || typeof data.exp !== "number" || typeof data.nonce !== "string") return null;
    return { to: data.to, ...(typeof data.linkPhone === "string" ? { linkPhone: data.linkPhone } : {}), exp: data.exp, nonce: data.nonce };
  } catch {
    return null;
  }
}

export type OtpCheck = { ok: true; challenge: OtpChallenge } | { ok: false; reason: "invalid" | "expired" };

/**
 * Vérifie le code saisi contre le cookie : signature (comparaison à temps constant) puis expiration.
 *
 * @example const check = checkCode(cookieValue, "042917", secret); if (check.ok) ouvrirSession(check.challenge.to)
 */
export function checkCode(cookie: string | null | undefined, code: string, secret: string, now: number = Date.now()): OtpCheck {
  const [payload, signature] = (cookie || "").split(".");
  const challenge = readChallenge(cookie);
  if (!payload || !signature || !challenge || !/^\d{6}$/.test(code)) return { ok: false, reason: "invalid" };

  const expected = sign(payload, code, secret);
  const given = Buffer.from(signature, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return { ok: false, reason: "invalid" };
  if (challenge.exp <= now) return { ok: false, reason: "expired" };
  return { ok: true, challenge };
}

/** Message qui porte le code (envoyé par e-mail). */
export function formatLoginCodeMessage(code: string): string {
  return ["*Mi Casa Gabon*", "", `Votre code de connexion : *${code}*`, "Il est valable 5 minutes. Ne le partagez avec personne."].join("\n");
}
