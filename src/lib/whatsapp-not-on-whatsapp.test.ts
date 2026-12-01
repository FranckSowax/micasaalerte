import { describe, expect, it } from "vitest";
import { alternateGabonChatId, isNotOnWhatsApp, toChatId } from "./whatsapp";

describe("numéro sans WhatsApp", () => {
  it("reconnaît le refus de WhatsApp, pas une panne", () => {
    expect(isNotOnWhatsApp("WAHA 500 : 2 UNKNOWN: recipient is not on WhatsApp: no LID found for 241…")).toBe(true);
    expect(isNotOnWhatsApp("WAHA injoignable : fetch failed")).toBe(false);
    expect(isNotOnWhatsApp("WAHA 500")).toBe(false);
    expect(isNotOnWhatsApp(undefined)).toBe(false);
  });
});

describe("identifiant de conversation", () => {
  it("retire le 0 national gardé après 241, et pas ailleurs", () => {
    expect(toChatId("+241 077 12 34 56")).toBe("24177123456@c.us");
    expect(toChatId("+241 77 12 34 56")).toBe("24177123456@c.us");
    expect(toChatId("+33 6 12 34 56 78")).toBe("33612345678@c.us");
    expect(toChatId("24177123456@c.us")).toBe("24177123456@c.us");
  });
});

describe("ancienne numérotation gabonaise", () => {
  it("passe de 241 77 / 66 à 241 07 / 06, et inversement", () => {
    expect(alternateGabonChatId("24177123456@c.us")).toBe("24107123456@c.us");
    expect(alternateGabonChatId("24107123456@c.us")).toBe("24177123456@c.us");
    expect(alternateGabonChatId("24166123456@c.us")).toBe("24106123456@c.us");
    expect(alternateGabonChatId("24106123456@c.us")).toBe("24166123456@c.us");
  });

  it("ne touche ni aux numéros étrangers, ni aux groupes, ni aux autres longueurs", () => {
    expect(alternateGabonChatId("33612345678@c.us")).toBeNull();
    expect(alternateGabonChatId("24177123456@g.us")).toBeNull();
    expect(alternateGabonChatId("2417712345@c.us")).toBeNull();
    expect(alternateGabonChatId("24160123456@c.us")).toBeNull();
  });
});
