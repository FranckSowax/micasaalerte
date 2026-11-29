import { afterEach, describe, expect, it, vi } from "vitest";
import { checkStatus, createBill, gabonNumbers, PORTAL_USER_AGENT, interpretStatus, isOnlineReference, newReference, portalConfig, PortalUnavailableError, publicStatus, returnUrl } from "./mobile-money";

const config = portalConfig("https://exemple.test", {});
const json = (body: unknown, ok = true) => new Response(JSON.stringify(body), { status: ok ? 200 : 400 });

afterEach(() => vi.unstubAllGlobals());

describe("références MICAS", () => {
  it("génère une référence préfixée, unique et reconnue", () => {
    const a = newReference(new Date(1764410000000));
    const b = newReference(new Date(1764410000000));
    expect(a).toMatch(/^MICAS_1764410000000_[0-9A-F]{12}$/);
    expect(a).not.toBe(b);
    expect(isOnlineReference(a)).toBe(true);
  });

  it("refuse les autres formes de référence", () => {
    expect(isOnlineReference("MCA123456")).toBe(false);
    expect(isOnlineReference("KAYNUT_1764410000000_A1B2C3D4E5F6")).toBe(false);
    expect(isOnlineReference("MICAS_1764410000000_a1b2c3d4e5f6/../x")).toBe(false);
    expect(isOnlineReference(null)).toBe(false);
  });
});

describe("gabonNumbers", () => {
  it("donne les formats local et international", () => {
    const expected = { local: "077000001", msisdn: "24177000001" };
    expect(gabonNumbers("+241 77 00 00 01")).toEqual(expected);
    expect(gabonNumbers("24177000001")).toEqual(expected);
    expect(gabonNumbers("077 00 00 01")).toEqual(expected);
    expect(gabonNumbers("0024177000001")).toEqual(expected);
  });

  it("renvoie null pour un numéro étranger ou vide", () => {
    expect(gabonNumbers("+33 6 00 00 00 02")).toBeNull();
    expect(gabonNumbers("")).toBeNull();
  });
});

describe("interpretStatus", () => {
  it("confirme un paiement terminé d'un montant suffisant", () => {
    const r = interpretStatus({ is_completed: true, amount: 1000, transaction_id: "TX1", payment_system: "airtelmoney" }, 1000);
    expect(r).toMatchObject({ outcome: "success", paidAmount: 1000, transactionId: "TX1", paymentSystem: "airtelmoney" });
  });

  it("ne livre pas un paiement terminé d'un montant inférieur", () => {
    expect(interpretStatus({ is_completed: true, amount: 100 }, 1000).outcome).toBe("a_verifier");
    expect(interpretStatus({ is_completed: true }, 1000).outcome).toBe("a_verifier");
  });

  it("ignore le montant tant que le paiement n'est pas terminé", () => {
    expect(interpretStatus({ status: "pending", amount: 100000, is_completed: false }, 1000)).toMatchObject({ outcome: "pending", paidAmount: null });
    expect(interpretStatus({ status: "not_found" }, 1000).outcome).toBe("pending");
    expect(interpretStatus(null, 1000).outcome).toBe("pending");
  });

  it("reconnaît un échec", () => {
    expect(interpretStatus({ is_failed: true, status: "expired" }, 1000).outcome).toBe("failed");
  });
});

describe("publicStatus", () => {
  it("traduit les statuts de la base pour l'abonné", () => {
    expect(publicStatus("initiated")).toBe("pending");
    expect(publicStatus("confirmed")).toBe("success");
    expect(publicStatus("a_verifier")).toBe("a_verifier");
    expect(publicStatus("expired")).toBe("expired");
  });
});

describe("appels au portail", () => {
  it("inscrit le paiement puis crée la facture, avec le montant du serveur", async () => {
    const calls: { url: string; body: URLSearchParams; headers: Record<string, string> }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, body: init.body as URLSearchParams, headers: init.headers as Record<string, string> });
      return url.includes("init.php")
        ? json({ success: true, data: { status: "pending" } })
        : json({ success: true, data: { bill_id: 5550012345, post_url: "https://billing.exemple.test/pay" } });
    }));
    const bill = await createBill(config, { reference: "MICAS_1764410000000_A1B2C3D4E5F6", amount: 1000, phone: "+24177000001", name: "Awa", description: "Mi Casa Gabon - 1 jour" });
    expect(bill).toEqual({ billId: "5550012345", postUrl: "https://billing.exemple.test/pay" });
    expect(calls[0].url).toBe("https://futursowax.com/paiement/init.php");
    expect(calls[0].body.get("external_reference")).toBe("MICAS_1764410000000_A1B2C3D4E5F6");
    expect(calls[0].body.get("phone_number")).toBe("077000001");
    expect(calls[0].headers.Origin).toBe("https://exemple.test");
    // Le pare-feu du portail coupe la connexion sur une chaîne Chrome complète.
    expect(calls[0].headers["User-Agent"]).toBe(PORTAL_USER_AGENT);
    expect(PORTAL_USER_AGENT).not.toContain("KHTML");
    expect(calls[1].body.get("amount")).toBe("1000");
    expect(calls[1].body.get("msisdn")).toBe("24177000001");
    expect(calls[1].body.get("callback_url")).toBe(returnUrl(config, "MICAS_1764410000000_A1B2C3D4E5F6"));
  });

  it("ne crée pas de facture si l'inscription est refusée", async () => {
    const fetchMock = vi.fn(async () => json({ success: false, details: "External reference already exists" }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(createBill(config, { reference: "MICAS_1764410000000_A1B2C3D4E5F6", amount: 1000, phone: "+24177000001", name: null, description: "x" })).rejects.toThrow("Inscription refusée");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("refuse une adresse de paiement qui n'est pas en HTTPS", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) =>
      url.includes("init.php") ? json({ success: true }) : json({ success: true, data: { bill_id: "1", post_url: "javascript:alert(1)" } })
    ));
    await expect(createBill(config, { reference: "MICAS_1764410000000_A1B2C3D4E5F6", amount: 1000, phone: null, name: null, description: "x" })).rejects.toThrow("Adresse de paiement inattendue");
  });

  it("signale un portail bloqué (réponse HTML) sans conclure à un échec", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>captcha</html>")));
    await expect(checkStatus(config, "MICAS_1764410000000_A1B2C3D4E5F6", 1000)).rejects.toBeInstanceOf(PortalUnavailableError);
  });

  it("lit le statut d'une référence", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ success: true, data: { is_completed: true, amount: 5000, payment_system: "moovmoney" } })));
    expect((await checkStatus(config, "MICAS_1764410000000_A1B2C3D4E5F6", 5000)).outcome).toBe("success");
  });
});
