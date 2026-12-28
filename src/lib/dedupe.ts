import { normalizePhone } from "./contacts";
import { normalizeText } from "./extraction";

// Détection des annonces en double, par règles (sans IA).
// Une même offre circule souvent plusieurs fois : republiée par son auteur, relayée
// dans plusieurs groupes, reprise par un autre diffuseur sur Facebook ou TikTok.
//  1. texte quasi identique  → même annonce, quel que soit le diffuseur ;
//  2. même fiche (transaction, type, prix, quartier) + téléphone commun ou texte proche
//     → même annonce ;
//  3. texte quasi identique mais prix différent → mise à jour de prix de l'annonce.

/** Au-dessus de ce seuil, deux textes décrivent la même annonce. */
export const TEXT_DUPLICATE_THRESHOLD = 0.7;
/** Seuil plus bas, suffisant quand la fiche (transaction, type, prix, quartier) est identique. */
export const TEXT_SUPPORT_THRESHOLD = 0.4;
/** On ne compare qu'aux annonces de cette fenêtre : au-delà, une republication redevient une annonce. */
export const DEDUPE_WINDOW_DAYS = 30;
/** En dessous, un texte est trop court pour être comparé de façon fiable. */
const MIN_WORDS = 6;
const SHINGLE_SIZE = 3;

const PHONE_LIKE = /(?:\+|00)?\d(?:[ .\-]?\d){7,}/g;
const MONEY = /(\d(?:[ .,]?\d)*)\s?(?:k|mil|mille|millions?|m|f|fcfa|cfa|frs?|xaf)\b/gi;
const NUMBER = /\d(?:[ .]?\d)*/g;

/**
 * Repères qui situent un bien à l'intérieur d'un quartier (texte normalisé : minuscules, sans accents).
 * WHY: « Angondjé » ou « Nzeng Ayong » couvrent des dizaines de lieux. Un agent y publie avec le même
 * modèle de texte, le même téléphone et souvent le même loyer : sans le repère, son studio « Château,
 * Kikinous » était archivé comme doublon de son studio « derrière Petro Jiji ».
 * N'ajouter ici que des lieux précis : un mot courant (« école », « pharmacie ») séparerait de vrais doublons.
 */
const LANDMARKS: [string, RegExp][] = [
  // Angondjé, Akanda
  ["jiji", /\b(?:jiji|gi ?gi)\b/],
  ["kikinous", /\bkikinous?\b/],
  ["chateau", /\bchateau\b(?! d ?eau)/],
  ["maricuri", /\bmaricuri\b/],
  ["beaulieu", /\bbeau ?lieu\b/],
  ["amissa", /\bamissa\b/],
  ["delta", /\bdelta\b/],
  ["sherko", /\bsher[ck]o\b/],
  ["avorbam", /\bavoro?bam\b/],
  ["deux hotels", /\b(?:2|deux) ?hotels?\b/],
  ["premier campement", /\b(?:1 ?ere?|premier) campement\b/],
  ["premiere cite", /\b(?:1 ?ere|premiere) cite\b/],
  ["marseille 2", /\bmarseille 2\b/],
  ["cite marocaine", /\bcite marocaine\b/],
  ["cap santa clara", /\bsanta clara\b/],
  ["cambuse", /\bcambuse\b/],
  ["tsanguette", /\btsanguet/],
  // Nzeng Ayong
  ["dragages", /\bdragages?\b/],
  ["fromager", /\bfromag(?:er|e|es)\b/],
  ["hotel de la can", /\bhotel de la can\b/],
  ["perchoir", /\bperchoir\b/],
  ["echangeur", /\bechangeur\b/],
  ["nouvelle cite", /\bnouvelle cite\b/],
  ["cite de la caisse", /\bcite de la caisse\b/],
  ["carrefour gp", /\bcarrefour (?:gp|g p|gepe)\b/],
  ["bethsaida", /\bbeth?saida\b/],
  ["montalier", /\bmontalier\b/],
  ["chantier moderne", /\bchantier moderne\b/],
];

export interface Fingerprint {
  /** Groupes de 3 mots consécutifs du texte normalisé, hors numéros de téléphone. */
  shingles: Set<string>;
  /** Montants et grands nombres du texte (prix, caution…), triés : repère les changements de prix. */
  numbers: string[];
  words: number;
  /** Texte normalisé complet, hors téléphones : sert à comparer les textes trop courts pour les groupes de mots. */
  text: string;
  /** Repères de lieu cités (voir LANDMARKS). */
  landmarks: string[];
}

/**
 * Empreinte d'un texte d'annonce, insensible à la casse, aux accents, aux emojis,
 * à la ponctuation et aux coordonnées du diffuseur.
 *
 * @example similarity(fingerprint(texteA), fingerprint(texteB)) >= TEXT_DUPLICATE_THRESHOLD
 */
export function fingerprint(text: string): Fingerprint {
  const numbers = new Set<string>();
  for (const m of Array.from(text.matchAll(MONEY))) numbers.add(m[1].replace(/\D/g, ""));
  for (const m of Array.from(text.matchAll(NUMBER))) {
    const digits = m[0].replace(/\D/g, "");
    // Les numéros de téléphone ne sont pas des montants, et changent d'un diffuseur à l'autre.
    if (digits.length >= 4 && digits.length <= 10 && !normalizePhone(m[0])) numbers.add(digits);
  }

  const words = normalizeText(text.replace(PHONE_LIKE, " ")).split(" ").filter(Boolean);
  const shingles = new Set<string>();
  for (let i = 0; i + SHINGLE_SIZE <= words.length; i++) shingles.add(words.slice(i, i + SHINGLE_SIZE).join(" "));

  const normalized = words.join(" ");
  const landmarks = LANDMARKS.filter(([, pattern]) => pattern.test(normalized)).map(([name]) => name);
  return { shingles, numbers: Array.from(numbers).sort(), words: words.length, text: normalized, landmarks };
}

/**
 * Les deux textes situent le bien à des endroits différents : chacun cite au moins un repère, et aucun
 * n'est commun. Un texte sans repère ne contredit rien.
 *
 * @example differentPlace(fingerprint("Studio Angondjé Kikinous"), fingerprint("Studio Angondjé Delta")) // true
 */
export function differentPlace(a: Fingerprint, b: Fingerprint): boolean {
  return a.landmarks.length > 0 && b.landmarks.length > 0 && !a.landmarks.some((l) => b.landmarks.includes(l));
}

/**
 * Même texte court republié par le même diffuseur.
 * WHY: le flux ne transmet parfois que la première ligne d'une publication (« Appartements à
 * louer Okala »). Trop courte pour la comparaison par groupes de mots, chaque republication
 * devenait une nouvelle annonce, sans prix, renvoyée à l'abonné dans « À vérifier ». Pour ces
 * textes courts, on exige l'égalité exacte ET le même auteur, pour ne pas fusionner deux biens
 * différents d'auteurs différents qui commencent par la même phrase.
 *
 * @example sameShortText(fingerprint("Appartements à louer Okala"), "Agence X", candidat)
 */
export function sameShortText(fp: Fingerprint, author: string | null | undefined, candidate: Candidate): boolean {
  if (fp.words < 2 || (fp.words >= MIN_WORDS && candidate.fp.words >= MIN_WORDS)) return false;
  const a = normalizeText(author || "");
  const b = normalizeText(candidate.author || "");
  return !!a && a === b && fp.text === candidate.fp.text;
}

/** Proportion de groupes de mots communs (indice de Jaccard), entre 0 et 1. */
export function similarity(a: Fingerprint, b: Fingerprint): number {
  if (a.words < MIN_WORDS || b.words < MIN_WORDS) return 0;
  const [small, large] = a.shingles.size <= b.shingles.size ? [a.shingles, b.shingles] : [b.shingles, a.shingles];
  let common = 0;
  for (const s of Array.from(small)) if (large.has(s)) common++;
  const union = a.shingles.size + b.shingles.size - common;
  return union ? common / union : 0;
}

export function sameNumbers(a: Fingerprint, b: Fingerprint): boolean {
  return a.numbers.length === b.numbers.length && a.numbers.every((n, i) => n === b.numbers[i]);
}

/** Ce qu'il faut connaître d'une annonce pour la comparer. */
export interface ListingKey {
  type_offre: string | null;
  type_bien: string | null;
  prix: number | null;
  quartier: string | null;
  nb_chambres: number | null;
  phones: string[];
}

export interface Candidate extends ListingKey {
  id: string;
  fp: Fingerprint;
  /** Diffuseur de l'annonce, quand il est connu. */
  author?: string | null;
}

export type DuplicateKind = "same_text" | "same_listing" | "price_update";

export interface DuplicateMatch {
  candidate: Candidate;
  kind: DuplicateKind;
  score: number;
}

/**
 * Étape 1, avant l'analyse IA : texte quasi identique et mêmes montants.
 * Aucune analyse n'est alors nécessaire, l'annonce existe déjà.
 */
export function findTextDuplicate(fp: Fingerprint, candidates: Candidate[], author?: string | null): DuplicateMatch | null {
  let best: DuplicateMatch | null = null;
  for (const candidate of candidates) {
    if (differentPlace(fp, candidate.fp)) continue;
    const score = similarity(fp, candidate.fp);
    if (score >= TEXT_DUPLICATE_THRESHOLD && sameNumbers(fp, candidate.fp) && (!best || score > best.score)) {
      best = { candidate, kind: "same_text", score };
    }
  }
  if (best) return best;
  // Texte trop court pour la comparaison par groupes de mots : égalité exacte, même diffuseur.
  const short = candidates.find((candidate) => sameShortText(fp, author, candidate));
  return short ? { candidate: short, kind: "same_text", score: 1 } : null;
}

function sameField(a: string | null, b: string | null): boolean {
  return !!a && !!b && normalizeText(a) === normalizeText(b);
}

/** Même fiche : transaction, type, prix et quartier identiques (et chambres, si connues des deux côtés). */
function sameSheet(a: ListingKey, b: ListingKey): boolean {
  if (!sameField(a.type_offre, b.type_offre) || !sameField(a.type_bien, b.type_bien)) return false;
  if (!a.prix || !b.prix || a.prix !== b.prix) return false;
  if (!sameField(a.quartier, b.quartier)) return false;
  if (a.nb_chambres !== null && b.nb_chambres !== null && a.nb_chambres !== b.nb_chambres) return false;
  return true;
}

/**
 * Étape 2, après l'analyse IA : compare la fiche et le texte aux annonces récentes.
 *
 * @example
 * const match = findListingDuplicate(fp, fiche, candidates);
 * if (match?.kind === "price_update") mettreAJourLePrix(match.candidate);
 */
export function findListingDuplicate(fp: Fingerprint, key: ListingKey, candidates: Candidate[]): DuplicateMatch | null {
  let best: DuplicateMatch | null = null;
  const consider = (m: DuplicateMatch) => {
    if (!best || m.score > best.score) best = m;
  };

  for (const candidate of candidates) {
    if (differentPlace(fp, candidate.fp)) continue;
    const score = similarity(fp, candidate.fp);
    const sharedPhone = key.phones.some((p) => candidate.phones.includes(p));

    if (score >= TEXT_DUPLICATE_THRESHOLD) {
      // Même texte mais montants différents : le prix a changé, si la fiche le confirme.
      const priceChanged = !!key.prix && !!candidate.prix && key.prix !== candidate.prix;
      consider({ candidate, kind: priceChanged ? "price_update" : "same_text", score });
    } else if (sameSheet(key, candidate) && (sharedPhone || score >= TEXT_SUPPORT_THRESHOLD)) {
      consider({ candidate, kind: "same_listing", score });
    }
  }
  return best;
}
