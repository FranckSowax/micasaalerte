import { describe, expect, it } from "vitest";
import { cleanRelanceMessage, markClients, parseRelanceNumbers, RELANCE_MAX_MESSAGE, relanceLookupVariants } from "./relance";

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
