// Contact d'une annonce dans l'espace abonné : il n'est envoyé au téléphone qu'une fois l'annonce
// regardée (« Regarder »). Avant, on dit seulement s'il existe un numéro.
// WHY: un contact simplement masqué à l'écran resterait lisible dans la réponse du serveur.

/** Moyen de joindre l'annonceur. « source » : par l'annonce d'origine ; « none » : aucun moyen connu. */
export type ContactKind = "whatsapp" | "call" | "source" | "none";

export interface ContactFields {
  whatsapp: string | null;
  telephone: string | null;
  postUrl: string | null;
}

export function contactKind(c: ContactFields): ContactKind {
  if (c.whatsapp) return "whatsapp";
  if (c.telephone) return "call";
  return c.postUrl ? "source" : "none";
}

// Numéros gabonais : 0XX XX XX XX, XX XX XX XX (6 ou 7), avec ou sans indicatif 241.
// Les prix (« 25 000 000 ») sont écrits par groupes de trois chiffres et ne sont pas touchés.
const PHONE = /(?<!\d)(?:(?:\+|00)?241[\s./-]*)?(?:0[\s./-]?[1-7]\d|[67]\d)(?:[\s./-]?\d{2}){3}(?!\d)/g;
const LINK = /(?:https?:\/\/|www\.|wa\.me\/)\S+/gi;

/**
 * Retire les numéros et les liens d'un texte.
 * @example hideContacts("Studio à louer, tél 077 12 34 56") // "Studio à louer, tél (numéro masqué)"
 */
export function hideContacts(text: string): string {
  return text.replace(LINK, "(lien masqué)").replace(PHONE, "(numéro masqué)");
}

/** Contact à envoyer selon le tri de l'abonné : complet si l'annonce est gardée, vide sinon. */
export function gateContact(clientStatus: string, c: ContactFields): ContactFields & { contactKind: ContactKind } {
  const kind = contactKind(c);
  if (clientStatus === "kept") return { ...c, contactKind: kind };
  return { whatsapp: null, telephone: null, postUrl: null, contactKind: kind };
}

/** Ce que l'abonné sait du contact avant de choisir. */
export const CONTACT_HINTS: Record<ContactKind, string> = {
  whatsapp: "Le contact s'affiche quand vous regardez.",
  call: "Le contact s'affiche quand vous regardez.",
  source: "Sans numéro : contact via l'annonce.",
  none: "Aucun contact indiqué dans cette annonce.",
};
