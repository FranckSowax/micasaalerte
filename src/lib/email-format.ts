// Mise en forme des e-mails envoyés aux abonnés. Fonctions pures, testées à part.
// WHY: les messages ont été écrits pour WhatsApp (*gras*, un lien par ligne). Ceux qui partent
// encore par e-mail (code de connexion, bienvenue) sont repris tels quels grâce à cette conversion.

const EMAIL_PATTERN = /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']{2,}$/;
const MAX_EMAIL_LENGTH = 254;
const MAX_SUBJECT_LENGTH = 90;
const BRAND = "Mi Casa Gabon";

/**
 * Adresse e-mail en minuscules et sans espaces autour.
 *
 * @example normalizeEmail("  Awa@Exemple.COM ") // "awa@exemple.com"
 */
export function normalizeEmail(input: string | null | undefined): string {
  return (input || "").trim().toLowerCase();
}

/** Une adresse plausible : « quelquechose@domaine.ext », 254 caractères au plus. */
export function isValidEmail(email: string): boolean {
  return email.length <= MAX_EMAIL_LENGTH && EMAIL_PATTERN.test(email);
}

/**
 * Adresse masquée pour l'affichage et les journaux.
 *
 * @example maskEmail("awa.ndong@exemple.com") // "aw•••@exemple.com"
 */
export function maskEmail(email: string): string {
  const [local, domain] = email.split("@");
  return domain ? `${local.slice(0, 2)}•••@${domain}` : "•••";
}

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);

const stripMarks = (line: string) => line.replace(/\*([^*\n]+)\*/g, "$1").replace(/_([^_\n]+)_/g, "$1");

/**
 * Première phrase utile d'un message : ni l'en-tête « Mi Casa Gabon », ni « Bonjour … », ni un lien.
 * Sert d'objet à l'e-mail et de texte à la notification.
 *
 * @example firstUsefulLine("*Mi Casa Gabon*\n\nBonjour Awa,\nVotre accès est ouvert.") // "Votre accès est ouvert."
 */
export function firstUsefulLine(message: string): string | null {
  const lines = message.replace(/\r/g, "").split("\n").map((line) => stripMarks(line).trim());
  return lines.find((line) => line && line !== BRAND && !/^bonjour\b/i.test(line) && !/^https?:\/\//i.test(line)) ?? null;
}

export interface EmailContent {
  subject: string;
  text: string;
  html: string;
}

/**
 * Convertit un message écrit pour WhatsApp en e-mail : objet, texte brut et HTML.
 * L'objet est la première phrase utile (ni l'en-tête « Mi Casa Gabon », ni « Bonjour … »).
 *
 * @example messageToEmail("*Mi Casa Gabon*\n\nBonjour Awa,\n3 nouvelles annonces.\nhttps://site/c/x").subject
 * // "3 nouvelles annonces."
 */
export function messageToEmail(message: string, options: { /** Texte du bouton posé sur un lien seul sur sa ligne. */ button?: string } = {}): EmailContent {
  const lines = message.replace(/\r/g, "").split("\n");
  const plain = lines.map(stripMarks);
  const subjectBase = (firstUsefulLine(message) || "Votre espace").replace(/\s*:$/, "");
  const subject = `${subjectBase.length > MAX_SUBJECT_LENGTH ? `${subjectBase.slice(0, MAX_SUBJECT_LENGTH - 1)}…` : subjectBase} · ${BRAND}`;

  const htmlLines = lines.map((line) => {
    const url = line.trim();
    // Une ligne faite d'un seul lien devient un bouton, plus facile à toucher sur un téléphone.
    if (/^https:\/\/\S+$/.test(url)) {
      const safe = escapeHtml(url);
      return `<a href="${safe}" style="display:inline-block;margin:8px 0;padding:12px 22px;border-radius:999px;background:#4A6741;color:#FAF8F5;font-weight:700;text-decoration:none">${escapeHtml(options.button ?? "Ouvrir mon espace")}</a><br><span style="font-size:12px;color:#7A6F68">${safe}</span>`;
    }
    return escapeHtml(line)
      .replace(/\*([^*\n]+)\*/g, "<strong>$1</strong>")
      .replace(/_([^_\n]+)_/g, "<em>$1</em>")
      .replace(/(https:\/\/[^\s<]+)/g, '<a href="$1" style="color:#4A6741">$1</a>');
  });
  const html = `<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;font-size:16px;line-height:1.5;color:#2D2420;max-width:520px;margin:0 auto;padding:16px">${htmlLines.join("<br>")}</div>`;
  return { subject, text: plain.join("\n"), html };
}
