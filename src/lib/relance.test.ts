import { describe, expect, it } from "vitest";
import { NOT_DELIVERED_ERROR } from "./message-channel";
import { cleanRelanceMessage, markClients, parseRelanceNumbers, RELANCE_MAX_MESSAGE, relanceLookupVariants, relancePauseMs, runRelance } from "./relance";

describe("liste de relance", () => {
  it("normalise, retire le 0 après 241 et signale doublons et numéros invalides", () => {
    const entries = parseRelanceNumbers("+241 077 12 34 56\n24177123456, 123 ; 24166000000");
    expect(entries.map((e) => [e.phone, e.status])).toEqual([
      ["24177123456", "send"],
      ["24177123456", "duplicate"],
      ["", "invalid"],
      ["24166000000", "send"],
    ]);
  });

  it("retrouve un inscrit sous l'ancienne numérotation ou avec le 0 gardé", () => {
    expect(relanceLookupVariants("24177123456")).toEqual(
      expect.arrayContaining(["24177123456", "+24177123456", "241077123456", "24107123456", "+24107123456"])
    );
    const entries = parseRelanceNumbers("24177123456\n24166000000\n24174000000");
    const marked = markClients(entries, new Set(["+24107123456", "241066000000"]));
    expect(marked.map((e) => e.status)).toEqual(["client", "client", "send"]);
  });

  it("refuse un message vide ou trop long", () => {
    expect(cleanRelanceMessage("  Bonjour  ")).toBe("Bonjour");
    expect(cleanRelanceMessage("   ")).toBeNull();
    expect(cleanRelanceMessage(42)).toBeNull();
    expect(cleanRelanceMessage("x".repeat(RELANCE_MAX_MESSAGE + 1))).toBeNull();
  });
});

describe("envoi de la relance", () => {
  const LIMITED = "WAHA 500 : 2 UNKNOWN: failed to send usync query: info query returned status 429: rate-overlimit";
  const UNKNOWN = "WAHA 500 : 2 UNKNOWN: recipient is not on WhatsApp: no LID found";

  it("s'arrête au premier frein de WhatsApp et n'envoie rien aux suivants", async () => {
    const sent: string[] = [];
    let pauses = 0;
    const answers = [{ success: true }, { success: false, error: UNKNOWN }, { success: false, error: LIMITED }, { success: true }];
    const results = await runRelance(
      ["a", "b", "c", "d", "e"],
      async (phone) => {
        sent.push(phone);
        return answers.shift() ?? { success: true };
      },
      async () => {
        pauses++;
      }
    );
    expect(sent).toEqual(["a", "b", "c"]);
    expect(pauses).toBe(2);
    expect(results.map((r) => [r.phone, r.ok])).toEqual([["a", true], ["b", false], ["c", false], ["d", false], ["e", false]]);
    expect(results[1].reason).toContain("Pas de WhatsApp");
    expect(results[2].reason).toContain("freine");
    expect(results[3].reason).toContain("Pas envoyé");
  });

  it("dit quand une personne n'a ni notification ni e-mail, et continue avec les suivantes", async () => {
    const answers = [{ success: false, error: NOT_DELIVERED_ERROR }, { success: false, error: "Resend 500 : refus" }, { success: true }];
    const results = await runRelance(["a", "b", "c"], async () => answers.shift() ?? { success: true }, async () => undefined);
    expect(results.map((r) => r.ok)).toEqual([false, false, true]);
    expect(results[0].reason).toBe("Ni notification ni adresse e-mail");
    expect(results[1].reason).not.toContain("WhatsApp");
  });

  it("garde 20 s entre deux envois WhatsApp, une seconde dans l'application", () => {
    expect(relancePauseMs("whatsapp")).toBe(20_000);
    expect(relancePauseMs("app")).toBe(1_000);
  });
});
