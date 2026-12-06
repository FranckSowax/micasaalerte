import { describe, expect, it } from "vitest";
import { checkCode, generateCode, isValidPhone, normalizePhone, phoneLookupVariants, OTP_TTL_MS, readChallenge, sealChallenge } from "./login-otp";

const SECRET = "secret-de-test";
const NOW = Date.parse("2026-11-15T12:00:00Z");

describe("numéro de connexion", () => {
  it("ne garde que les chiffres et retire le préfixe 00", () => {
    expect(normalizePhone("+241 77 12 34 56")).toBe("24177123456");
    expect(normalizePhone("00241-77-12-34-56")).toBe("24177123456");
    expect(isValidPhone("24177123456")).toBe(true);
    expect(isValidPhone("123")).toBe(false);
  });

  it("retire le 0 national gardé après l'indicatif gabonais", () => {
    expect(normalizePhone("+241 077 12 34 56")).toBe("24177123456");
    expect(normalizePhone("00241077123456")).toBe("24177123456");
    // Un numéro étranger ou d'une autre longueur n'est pas touché.
    expect(normalizePhone("+33 6 12 34 56 78")).toBe("33612345678");
    expect(normalizePhone("2410771234")).toBe("2410771234");
  });

  it("retrouve un abonné enregistré avec l'ancienne écriture", () => {
    expect(phoneLookupVariants("24177123456")).toEqual(["24177123456", "+24177123456", "241077123456", "+241077123456"]);
    expect(phoneLookupVariants("33612345678")).toEqual(["33612345678", "+33612345678"]);
  });
});

describe("code de connexion", () => {
  it("fait toujours 6 chiffres", () => {
    for (let i = 0; i < 50; i++) expect(generateCode()).toMatch(/^\d{6}$/);
  });

  it("accepte le bon code et rend le numéro du défi", () => {
    const { cookie } = sealChallenge("awa@exemple.test", "042917", SECRET, NOW);
    const check = checkCode(cookie, "042917", SECRET, NOW + 1000);
    expect(check.ok).toBe(true);
    if (check.ok) expect(check.challenge.to).toBe("awa@exemple.test");
  });

  it("refuse un mauvais code, un code mal formé ou un autre secret", () => {
    const { cookie } = sealChallenge("awa@exemple.test", "042917", SECRET, NOW);
    expect(checkCode(cookie, "042918", SECRET, NOW)).toEqual({ ok: false, reason: "invalid" });
    expect(checkCode(cookie, "42917", SECRET, NOW)).toEqual({ ok: false, reason: "invalid" });
    expect(checkCode(cookie, "042917", "autre-secret", NOW)).toEqual({ ok: false, reason: "invalid" });
    expect(checkCode(null, "042917", SECRET, NOW)).toEqual({ ok: false, reason: "invalid" });
  });

  it("refuse le bon code après 5 minutes", () => {
    const { cookie } = sealChallenge("awa@exemple.test", "042917", SECRET, NOW);
    expect(checkCode(cookie, "042917", SECRET, NOW + OTP_TTL_MS + 1)).toEqual({ ok: false, reason: "expired" });
  });

  it("refuse un cookie dont l'adresse a été modifiée", () => {
    const { cookie, challenge } = sealChallenge("awa@exemple.test", "042917", SECRET, NOW);
    const forged = Buffer.from(JSON.stringify({ ...challenge, to: "autre@exemple.test" })).toString("base64url");
    expect(checkCode(`${forged}.${cookie.split(".")[1]}`, "042917", SECRET, NOW)).toEqual({ ok: false, reason: "invalid" });
  });

  it("garde le numéro à rattacher, et refuse qu'on l'ajoute ou le change après coup", () => {
    const { cookie, challenge } = sealChallenge("awa@exemple.test", "042917", SECRET, NOW, "24177000000");
    expect(readChallenge(cookie)?.linkPhone).toBe("24177000000");
    const forged = Buffer.from(JSON.stringify({ ...challenge, linkPhone: "24166000000" })).toString("base64url");
    expect(checkCode(`${forged}.${cookie.split(".")[1]}`, "042917", SECRET, NOW)).toEqual({ ok: false, reason: "invalid" });
    expect(readChallenge(sealChallenge("awa@exemple.test", "042917", SECRET, NOW).cookie)?.linkPhone).toBeUndefined();
  });

  it("ne révèle pas le code dans le cookie", () => {
    const { cookie } = sealChallenge("awa@exemple.test", "042917", SECRET, NOW);
    expect(Buffer.from(cookie.split(".")[0], "base64url").toString("utf8")).not.toContain("042917");
    expect(readChallenge(cookie)?.to).toBe("awa@exemple.test");
    expect(readChallenge("illisible")).toBeNull();
  });
});
