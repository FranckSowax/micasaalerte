import { describe, expect, it } from "vitest";
import {
  applyMessage,
  clientStage,
  conversationMatches,
  EMPTY_CONVERSATION,
  fillQuickReply,
  formatAnnonceCard,
  formatPhoneDisplay,
  isCourtesy,
  mergeAck,
  parseWahaMessage,
  phonesMatch,
  pinsKey,
  sanitizePins,
  sanitizeQuickReplies,
  summarizeThread,
  wahaAckStatus,
  wahaMessageKey,
  type ConversationState,
  type ThreadMessage,
} from "./inbox";

const at = (minute: number) => new Date(Date.UTC(2026, 10, 30, 10, minute)).toISOString();
const inbound = (text: string, minute: number): ThreadMessage => ({ fromMe: false, text, preview: text, at: at(minute), senderName: "Awa" });
const outbound = (text: string, minute: number, automated = false): ThreadMessage => ({ fromMe: true, automated, text, preview: text, at: at(minute) });
const conv = (patch: Partial<ConversationState> = {}): ConversationState => ({ ...EMPTY_CONVERSATION, ...patch });

describe("isCourtesy", () => {
  it("reconnaît un remerciement", () => {
    for (const text of ["Merci 🙏", "ok merci 🙏", "Bonne journée", "👍", "Merci beaucoup", "D'accord merci", "À bientôt"]) expect(isCourtesy(text), text).toBe(true);
  });
  it("ne prend pas une réponse courte pour une politesse", () => {
    for (const text of ["ok", "oui", "Ok", "", null]) expect(isCourtesy(text), String(text)).toBe(false);
  });
  it("laisse passer une vraie demande", () => {
    for (const text of ["merci, et le prix ?", "Merci, je veux visiter la maison", "Merci pour l'adresse du studio"]) expect(isCourtesy(text), text).toBe(false);
  });
});

describe("applyMessage", () => {
  it("un message du client ouvre la conversation et compte un non-lu", () => {
    const next = applyMessage(conv(), inbound("Bonjour, vous avez un studio ?", 1));
    expect(next).toMatchObject({ status: "open", unread_count: 1, name: "Awa", last_inbound_at: at(1) });
  });
  it("une réponse de l'équipe la marque répondue et remet les non-lus à zéro", () => {
    const next = applyMessage(conv({ status: "open", unread_count: 3 }), outbound("Oui, à Okala", 2));
    expect(next).toMatchObject({ status: "replied", unread_count: 0, last_outbound_at: at(2) });
  });
  it("une politesse après réponse ne rouvre rien", () => {
    const next = applyMessage(conv({ status: "replied" }), inbound("Merci 🙏", 3));
    expect(next).toMatchObject({ status: "replied", unread_count: 0, last_message_preview: "Merci 🙏", last_inbound_at: at(3) });
  });
  it("une politesse sur une conversation ouverte reste à traiter", () => {
    expect(applyMessage(conv({ status: "open", unread_count: 1 }), inbound("Merci", 3))).toMatchObject({ status: "open", unread_count: 2 });
  });
  it("un client qui réécrit rouvre une conversation clôturée", () => {
    expect(applyMessage(conv({ status: "closed" }), inbound("et pour le prix ?", 4))).toMatchObject({ status: "open", unread_count: 1 });
  });
  it("une réponse de l'équipe ne rouvre pas une conversation clôturée", () => {
    expect(applyMessage(conv({ status: "closed" }), outbound("Bonne journée", 4)).status).toBe("closed");
  });
  it("un message automatique ne change que l'aperçu", () => {
    const next = applyMessage(conv({ status: "open", unread_count: 2 }), outbound("3 nouvelles annonces", 5, true));
    expect(next).toMatchObject({ status: "open", unread_count: 2, last_outbound_at: null, last_message_preview: "3 nouvelles annonces" });
  });
  it("un message plus ancien ne remplace pas l'aperçu", () => {
    const next = applyMessage(conv({ last_message_at: at(9), last_message_preview: "récent" }), inbound("ancien", 1));
    expect(next).toMatchObject({ last_message_at: at(9), last_message_preview: "récent" });
  });
});

describe("summarizeThread", () => {
  it("recalcule les non-lus depuis la dernière réponse, dans l'ordre du fil", () => {
    const state = summarizeThread([inbound("deux", 6), inbound("Bonjour", 1), outbound("Bonjour !", 2), inbound("un", 5), inbound("Merci", 3)]);
    expect(state).toMatchObject({ status: "open", unread_count: 2, last_message_preview: "deux", last_outbound_at: at(2) });
  });
  it("un fil fait seulement de nos envois automatiques n'attend aucune réponse", () => {
    expect(summarizeThread([outbound("3 nouvelles annonces", 1, true), outbound("Votre accès est terminé", 2, true)])).toMatchObject({ status: "replied", unread_count: 0 });
  });
  it("garde clôturée une conversation où rien n'a été demandé depuis", () => {
    expect(summarizeThread([inbound("Bonjour", 1), outbound("Voici", 2)], { closedAt: at(3) })).toMatchObject({ status: "closed", unread_count: 0 });
    expect(summarizeThread([inbound("Bonjour", 1), outbound("Voici", 2), inbound("Merci 🙏", 4)], { closedAt: at(3) }).status).toBe("closed");
  });
  it("rouvre une conversation clôturée si le client a redemandé ensuite", () => {
    expect(summarizeThread([inbound("Bonjour", 1), inbound("Toujours disponible ?", 5)], { closedAt: at(3) })).toMatchObject({ status: "open", unread_count: 1 });
  });
});

describe("mergeAck", () => {
  it("un accusé ne recule jamais", () => {
    expect(mergeAck("read", "delivered")).toBe("read");
    expect(mergeAck("sent", "delivered")).toBe("delivered");
    expect(mergeAck(null, "sent")).toBe("sent");
    expect(mergeAck("played", "read")).toBe("played");
  });
  it("un échec ne remplace qu'un message pas encore parvenu", () => {
    expect(mergeAck("read", "failed")).toBe("read");
    expect(mergeAck("delivered", "failed")).toBe("delivered");
    expect(mergeAck("sent", "failed")).toBe("failed");
    expect(mergeAck("failed", "delivered")).toBe("delivered");
  });
  it("extrait la clé WhatsApp d'un identifiant, en @c.us comme en @lid", () => {
    expect(wahaMessageKey("true_24100000000@c.us_3EB0ABCDEF12")).toBe("3EB0ABCDEF12");
    expect(wahaMessageKey("true_100000000000000@lid_3EB0ABCDEF12")).toBe("3EB0ABCDEF12");
    expect(wahaMessageKey("3EB0ABCDEF12")).toBe("3EB0ABCDEF12");
    expect(wahaMessageKey("local_x")).toBeNull();
    expect(wahaMessageKey("")).toBeNull();
  });
  it("lit les accusés WAHA", () => {
    expect(wahaAckStatus("READ")).toBe("read");
    expect(wahaAckStatus(undefined, 2)).toBe("delivered");
    expect(wahaAckStatus("???", undefined)).toBeNull();
  });
});

describe("parseWahaMessage", () => {
  it("lit un message reçu", () => {
    const m = parseWahaMessage({ id: "false_24177123456@c.us_ABC", from: "24177123456@c.us", body: " Bonjour ", timestamp: 1_800_000_000, notifyName: "Awa" });
    expect(m).toMatchObject({ chatId: "24177123456@c.us", fromMe: false, text: "Bonjour", type: "text", senderName: "Awa", viaApi: false });
    expect(m?.at).toBe(new Date(1_800_000_000_000).toISOString());
  });
  it("retrouve la conversation d'un message envoyé depuis le téléphone", () => {
    const m = parseWahaMessage({ id: "true_24177123456@c.us_DEF", from: "24166000000@c.us", to: "24177123456@c.us", fromMe: true, body: "Oui", source: "app" });
    expect(m).toMatchObject({ chatId: "24177123456@c.us", fromMe: true, viaApi: false, senderName: null });
  });
  it("lit une photo avec légende et le message cité", () => {
    const m = parseWahaMessage({ id: "x1", from: "24177123456@s.whatsapp.net", hasMedia: true, media: { url: "http://localhost:3000/api/files/a.jpg", mimetype: "image/jpeg", filename: null }, body: "la façade", replyTo: { body: "Vous avez une photo ?" } });
    expect(m).toMatchObject({ chatId: "24177123456@c.us", mediaKind: "image", mediaUrl: "http://localhost:3000/api/files/a.jpg", quoted: "Vous avez une photo ?" });
  });
  it("écarte groupes, chaînes et messages sans contenu", () => {
    expect(parseWahaMessage({ id: "false_120363@g.us_A", from: "120363@g.us", body: "x" })).toBeNull();
    expect(parseWahaMessage({ id: "a", from: "123@newsletter", body: "x" })).toBeNull();
    expect(parseWahaMessage({ id: "b", from: "24177123456@c.us" })).toBeNull();
    expect(parseWahaMessage({ from: "24177123456@c.us", body: "x" })).toBeNull();
  });
});

describe("numéros", () => {
  it("rapproche l'ancienne et la nouvelle numérotation gabonaise", () => {
    expect(phonesMatch("+241 07 12 34 56", "24177123456")).toBe(true);
    expect(phonesMatch("24177123456", "+241 77 12 34 56")).toBe(true);
    expect(phonesMatch("24177123456", "24166123456")).toBe(false);
    expect(phonesMatch(null, "24177123456")).toBe(false);
  });
  it("met un numéro en forme", () => {
    expect(formatPhoneDisplay("24177123456")).toBe("+241 77 12 34 56");
    expect(formatPhoneDisplay(null)).toBe("Numéro masqué");
  });
  it("cherche sans tenir compte de la mise en forme du numéro", () => {
    const c = { name: "Awa Ndong", phone: "+24177123456", last_message_preview: "studio à Okala" };
    expect(conversationMatches(c, "77 12 34")).toBe(true);
    expect(conversationMatches(c, "okala")).toBe(true);
    expect(conversationMatches(c, "villa")).toBe(false);
  });
});

describe("réglages", () => {
  it("les épingles sont propres à chaque personne, bornées, uuid seulement", () => {
    expect(pinsKey("a")).not.toBe(pinsKey("b"));
    const id = "0b3f4c1e-9a52-4e0a-8f1d-2c7b6a5d4e3f";
    expect(sanitizePins([id, id, "pas-un-uuid", 4, null])).toEqual([id]);
    expect(sanitizePins("n'importe quoi")).toEqual([]);
    expect(sanitizePins(Array.from({ length: 80 }, (_, i) => `0b3f4c1e-9a52-4e0a-8f1d-2c7b6a5d${String(1000 + i)}`))).toHaveLength(50);
  });
  it("valide les phrases rapides", () => {
    expect(sanitizeQuickReplies([{ title: " Accueil ", text: "Bonjour" }, { title: "", text: "x" }, "x", null])).toEqual([{ id: "r1", title: "Accueil", text: "Bonjour" }]);
  });
  it("remplit les variables d'une phrase rapide", () => {
    expect(fillQuickReply("Bonjour {prenom}, votre numéro est {numero}.", { name: "Awa Ndong", phone: "24177123456" })).toBe("Bonjour Awa, votre numéro est +241 77 12 34 56.");
    expect(fillQuickReply("Bonjour {prenom}, bienvenue", { name: null })).toBe("Bonjour, bienvenue");
  });
});

describe("clientStage", () => {
  const now = new Date("2026-11-30T12:00:00Z");
  it("déduit le stade des faits", () => {
    expect(clientStage(null, false, now)).toBe("inconnu");
    expect(clientStage({ created_at: "2026-11-29T10:00:00Z", trial_ends_at: "2026-11-29T10:00:00Z", paid_until: null }, false, now)).toBe("a_activer");
    expect(clientStage({ created_at: "2026-11-29T10:00:00Z", trial_ends_at: "2026-11-29T10:00:00Z", paid_until: null }, true, now)).toBe("paiement_en_attente");
    expect(clientStage({ trial_ends_at: null, paid_until: "2026-12-05T00:00:00Z" }, false, now)).toBe("abonne");
    expect(clientStage({ trial_ends_at: null, paid_until: "2026-11-20T00:00:00Z" }, false, now)).toBe("expire");
  });
});

describe("formatAnnonceCard", () => {
  const annonce = { type_offre: "location", type_bien: "maison", prix: null, devise: "FCFA", quartier: "Okala", ville: "Libreville", nb_chambres: 3, superficie: null, meuble: true, ai_summary: "Maison avec cour.", telephone: "+24177000001", whatsapp: null, fb_post_url: "https://exemple.test/p/1" };
  it("ne donne jamais 0 pour un prix absent et réserve le contact", () => {
    const text = formatAnnonceCard(annonce, { index: 1, total: 2, withContact: false });
    expect(text).toContain("Prix : à confirmer");
    expect(text).toContain("1/2");
    expect(text).not.toContain("+24177000001");
  });
  it("donne le contact quand il est demandé", () => {
    expect(formatAnnonceCard(annonce, { index: 1, total: 1, withContact: true })).toContain("Téléphone : +24177000001");
  });
});
