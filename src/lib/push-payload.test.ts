import { describe, expect, it } from "vitest";
import { annonceNotification, isAllowedPushEndpoint, planNotifications, summaryNotification, type PushAnnonce } from "./push-payload";

const LINK = "https://exemple.test/c/jeton";

function annonce(over: Partial<PushAnnonce> = {}): PushAnnonce {
  return { id: "a1", type_bien: "appartement", nb_chambres: 3, quartier: "Angondjé", ville: "Akanda", prix: 250000, devise: "FCFA", raw_images: [], ...over };
}

describe("notification d'une annonce", () => {
  it("donne le type, les chambres et le prix en titre, le lieu en texte", () => {
    const n = annonceNotification(annonce(), LINK);
    expect(n.title).toMatch(/^Appartement 3 chambres · 250.000 FCFA$/);
    expect(n.body).toBe("Angondjé, Akanda");
    expect(n.url).toBe(`${LINK}?annonce=a1`);
    expect(n.tag).toBe("annonce-a1");
    expect(n.image).toBeUndefined();
  });

  it("n'invente ni prix ni lieu quand ils manquent", () => {
    const n = annonceNotification(annonce({ prix: null, quartier: null, ville: null, nb_chambres: null, type_bien: null }), LINK);
    expect(n.title).toBe("Logement");
    expect(n.body).toBe("Lieu non précisé");
  });

  it("ne joint que la première photo en https", () => {
    const n = annonceNotification(annonce({ raw_images: ["http://x.test/a.jpg", 12, "https://x.test/b.jpg", "https://x.test/c.jpg"] }), LINK);
    expect(n.image).toBe("https://x.test/b.jpg");
  });
});

describe("notifications d'un passage", () => {
  it("une notification par annonce jusqu'à trois", () => {
    const plan = planNotifications([annonce({ id: "1" }), annonce({ id: "2" }), annonce({ id: "3" })], LINK);
    expect(plan.map((p) => p.tag)).toEqual(["annonce-1", "annonce-2", "annonce-3"]);
  });

  it("regroupe le reste dans un résumé", () => {
    const five = ["1", "2", "3", "4", "5"].map((id) => annonce({ id }));
    const plan = planNotifications(five, LINK);
    expect(plan).toHaveLength(4);
    expect(plan[3]).toEqual(summaryNotification(2, LINK));
    expect(plan[3].body).toContain("2 autres annonces");
    expect(planNotifications(five.slice(0, 4), LINK)[3].body).toContain("Une autre annonce");
  });

  it("rien à envoyer sans annonce", () => {
    expect(planNotifications([], LINK)).toEqual([]);
  });
});

describe("adresse d'abonnement", () => {
  it("accepte les services de notification connus", () => {
    expect(isAllowedPushEndpoint("https://fcm.googleapis.com/fcm/send/abc")).toBe(true);
    expect(isAllowedPushEndpoint("https://updates.push.services.mozilla.com/wpush/v2/abc")).toBe(true);
    expect(isAllowedPushEndpoint("https://web.push.apple.com/abc")).toBe(true);
    expect(isAllowedPushEndpoint("https://db5p.notify.windows.com/w/?token=abc")).toBe(true);
  });

  it("refuse toute autre adresse", () => {
    expect(isAllowedPushEndpoint("http://fcm.googleapis.com/fcm/send/abc")).toBe(false);
    expect(isAllowedPushEndpoint("https://fcm.googleapis.com.exemple.test/abc")).toBe(false);
    expect(isAllowedPushEndpoint("https://169.254.169.254/latest")).toBe(false);
    expect(isAllowedPushEndpoint("pas une adresse")).toBe(false);
  });
});

describe("notification tirée d'un message", () => {
  it("reprend la première phrase utile et le lien du message", async () => {
    const { messageNotification } = await import("./push-payload");
    const n = messageNotification(["*Mi Casa Gabon*", "", "Bonjour Awa,", "Votre accès est ouvert jusqu'au *12 décembre*.", "https://exemple.test/c/jeton"].join("\n"));
    expect(n).toEqual({ title: "Mi Casa Gabon", body: "Votre accès est ouvert jusqu'au 12 décembre.", url: "https://exemple.test/c/jeton", tag: "message" });
  });

  it("ouvre la porte d'entrée de l'application quand le message n'a pas de lien, et coupe un texte trop long", async () => {
    const { messageNotification } = await import("./push-payload");
    expect(messageNotification("Bonjour,").url).toBe("/espace");
    expect(messageNotification("Bonjour,").body).toBe("Vous avez un nouveau message.");
    expect(messageNotification("a".repeat(300)).body).toHaveLength(160);
  });
});
