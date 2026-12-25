import { extractContacts, normalizePhone } from "./contacts";
import { IMAGE_TEXT_HEADING, imageTextOf } from "./ocr";

// Mise en forme du texte des publications TikTok avant leur analyse.

/** Au-delà, une publication n'est plus une liste de biens lisible : elle est analysée d'un bloc. */
export const MAX_LISTINGS_PER_POST = 12;
/** Une ligne de liste est courte ; plus long, c'est une description, qu'on ne découpe pas. */
const MAX_ITEM_LENGTH = 160;
/** En dessous, un montant est un frais de visite, pas un loyer. */
const MIN_PRICE = 20_000;

/**
 * Retire ce que TikTok ajoute à la légende : le nom de la musique (« ♬ titre - auteur ») et la
 * mention « Post by @compte ».
 * WHY: un titre de chanson peut contenir un nom de ville ou de bien, que l'analyse prendrait pour
 * une information de l'annonce.
 *
 * @example withoutTiktokNoise("Studio 150k Okala  ♬ son original - Libreville") // "Studio 150k Okala"
 */
export function withoutTiktokNoise(text: string): string {
  return text
    .replace(/♬[^\n]*/g, "")
    .replace(/^\s*Post by @[\w.]+[ \t]*$/gim, "")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// Un mot qui commence la description d'un bien. « 2 chambres » décrit le bien en cours, sans en ouvrir un autre ;
// une date ou un prix juste avant (« 19/12/26 studio », « 60 000 chambre ») n'est pas un nombre de biens.
const ITEM_START = /(?<!(?:^|[^\p{L}\d/.])\d{1,2}\s*)(?<![\p{L}\d#])(?:studios?|chambres?|maisons?|appartements?|apparts?|villas?|duplex|terrains?|parcelles?|bureaux?|magasins?|boutiques?)(?![\p{L}\d])/giu;
const AMOUNT = /(?<![\p{L}\d.,])(\d{1,3}(?:[ .]\d{3})+|\d+)\s*(k|mille|mil|millions?)?(?![\d])/giu;
const PHONE_LIKE = /(?:\+|00)?\d(?:[ .\-]?\d){7,}/g;
const OFFER = /[àa] (?:louer|vendre)|location|vente/i;

function pricesIn(text: string): number[] {
  return Array.from(text.matchAll(AMOUNT))
    .map((m) => {
      const unit = (m[2] || "").toLowerCase();
      const factor = unit.startsWith("million") ? 1_000_000 : unit ? 1000 : 1;
      return Number(m[1].replace(/\D/g, "")) * factor;
    })
    .filter((n) => n >= MIN_PRICE);
}

function splitBlock(block: string): string[] {
  const { phones } = extractContacts(block);
  const text = block
    .replace(PHONE_LIKE, (m) => (normalizePhone(m) ? " " : m))
    .replace(/\s+/g, " ")
    .trim();
  const starts = Array.from(text.matchAll(ITEM_START)).map((m) => m.index ?? 0);
  if (starts.length < 2 || starts.length > MAX_LISTINGS_PER_POST) return [];

  const header = text.slice(0, starts[0]);
  if (pricesIn(header).length) return [];
  const items = starts.map((start, i) => text.slice(start, starts[i + 1]).trim());
  if (!items.every((item) => item.length <= MAX_ITEM_LENGTH && pricesIn(item).length === 1)) return [];

  const offer = header.match(OFFER)?.[0];
  return items.map((item) => [offer ? `${offer} : ${item}` : item, ...phones].join("\n"));
}

/**
 * Découpe une publication qui énumère plusieurs biens, un texte par bien, avec les téléphones communs.
 * Renvoie une liste vide dès qu'il y a un doute : il faut au moins deux biens, et que chacun ait
 * exactement un prix. La liste est cherchée dans la légende, puis dans le texte lu sur l'image.
 *
 * @example splitListings("studio 120k iai studio 130k lalala 076238971")
 * // ["studio 120k iai\n+24176238971", "studio 130k lalala\n+24176238971"]
 */
export function splitListings(text: string): string[] {
  const clean = withoutTiktokNoise(text);
  const caption = clean.split(IMAGE_TEXT_HEADING)[0];
  const fromCaption = splitBlock(caption);
  return fromCaption.length ? fromCaption : splitBlock(imageTextOf(clean));
}
