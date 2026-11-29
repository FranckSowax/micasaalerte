import { afterEach, describe, expect, it, vi } from "vitest";
import { operatorFor, parseInvoiceVars, parseOperators, parsePushForm, pushUssd } from "./ebilling-push";

// Extraits fidèles à la structure de la page E-Billing (relevée le 29/11/2026), valeurs fictives.
const ORIGIN = "https://billing.exemple.test";
const CHOICE_PAGE = `
<div class="operators-list">
  <div class="operator-item pw-type-mm" data-id="100000002">
    <div class="operator-item-img"><img src="a.jpeg" alt="Airtel Money" /></div>
    <div class="operator-item-body"><span class="operator-item-name">Airtel Money</span><span class="pw-type">Mobile Money</span></div>
  </div>
  <div class="operator-item pw-type-mm" data-id="100000008">
    <div class="operator-item-img"><img src="m.png" alt="Moov Money 4" /></div>
    <div class="operator-item-body"><span class="operator-item-name">Moov Money 4</span><span class="pw-type">Mobile Money</span></div>
  </div>
</div>
<script>
  var url = "${ORIGIN}?invoice=555&amp;redirect_url=https%3A%2F%2Fexemple.test%2Fretour";
  var merchant_id = 100000386;
</script>`;
const pushPage = (operatorId: string) => `
<form name="ussd_push" method="POST" action="${ORIGIN}/ussd-push" novalidate>
  <input type="hidden" name="_token" value="JETONDESESSION">
  <input type="hidden" name="operator_id" value="${operatorId}" />
  <input type="tel" name="phone" id="phone" maxlength="9" value="" required />
</form>`;

afterEach(() => vi.unstubAllGlobals());

describe("operatorFor", () => {
  it("reconnaît Airtel (07) et Moov (06)", () => {
    expect(operatorFor("077000001")).toBe("airtel");
    expect(operatorFor("066000001")).toBe("moov");
  });

  it("refuse les autres numéros", () => {
    expect(operatorFor("011000001")).toBeNull();
    expect(operatorFor("07700000")).toBeNull();
    expect(operatorFor("24177000001")).toBeNull();
    expect(operatorFor(null)).toBeNull();
  });
});

describe("lecture de la page E-Billing", () => {
  it("lit les opérateurs, l'adresse de la facture et le marchand", () => {
    expect(parseOperators(CHOICE_PAGE)).toEqual([
      { id: "100000002", name: "Airtel Money" },
      { id: "100000008", name: "Moov Money 4" },
    ]);
    expect(parseInvoiceVars(CHOICE_PAGE)).toEqual({ url: `${ORIGIN}?invoice=555&redirect_url=https%3A%2F%2Fexemple.test%2Fretour`, merchantId: "100000386" });
  });

  it("lit le formulaire d'envoi, et renvoie null s'il est absent", () => {
    expect(parsePushForm(pushPage("100000002"))).toEqual({ action: `${ORIGIN}/ussd-push`, token: "JETONDESESSION", operatorId: "100000002" });
    expect(parsePushForm(CHOICE_PAGE)).toBeNull();
  });
});

describe("pushUssd", () => {
  const params = { postUrl: ORIGIN, billId: "555", callbackUrl: "https://exemple.test/retour", phone: "077000001" };
  type Call = { url: string; method: string; body: string; headers: Record<string, string> };

  function stub(handler: (call: Call, n: number) => Response) {
    const calls: Call[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      const call = { url, method: init.method || "GET", body: init.body ? String(init.body) : "", headers: init.headers as Record<string, string> };
      calls.push(call);
      return handler(call, calls.length);
    }));
    return calls;
  }

  it("ouvre la facture, choisit l'opérateur du numéro et soumet le numéro avec la session", async () => {
    const calls = stub((call) => {
      if (call.method === "POST" && call.url === ORIGIN) {
        return new Response(null, { status: 302, headers: { location: "/payment?invoice=555", "set-cookie": "session=abc; path=/; httponly" } });
      }
      if (call.url.endsWith("/payment?invoice=555")) return new Response(CHOICE_PAGE);
      if (call.url.includes("operator=100000002")) return new Response(pushPage("100000002"));
      if (call.url.endsWith("/ussd-push")) return new Response(JSON.stringify({ success: true }));
      return new Response("inattendu", { status: 500 });
    });
    expect(await pushUssd(params)).toEqual({ ok: true });
    expect(calls[0].body).toContain("invoice_number=555");
    expect(calls[2].url).toContain("merchant=100000386");
    const push = calls[calls.length - 1];
    expect(push.body).toBe("_token=JETONDESESSION&operator_id=100000002&phone=077000001");
    expect(push.headers["X-CSRF-TOKEN"]).toBe("JETONDESESSION");
    expect(push.headers.Cookie).toBe("session=abc");
  });

  it("choisit Moov Money pour un numéro en 06", async () => {
    const calls = stub((call) => {
      if (call.method === "POST" && call.url === ORIGIN) return new Response(CHOICE_PAGE);
      if (call.url.includes("operator=100000008")) return new Response(pushPage("100000008"));
      return new Response(JSON.stringify({ success: true }));
    });
    expect(await pushUssd({ ...params, phone: "066000001" })).toEqual({ ok: true });
    expect(calls[calls.length - 1].body).toContain("operator_id=100000008");
  });

  it("réutilise le formulaire d'une facture rouverte sur le bon opérateur", async () => {
    const calls = stub((call) => (call.url.endsWith("/ussd-push") ? new Response(JSON.stringify({ success: true })) : new Response(pushPage("100000002"))));
    expect(await pushUssd(params)).toEqual({ ok: true });
    expect(calls).toHaveLength(2);
  });

  it("rapporte un refus d'E-Billing avec son message", async () => {
    stub((call) => (call.url.endsWith("/ussd-push") ? new Response(JSON.stringify({ success: false, message: "Solde insuffisant" })) : new Response(pushPage("100000002"))));
    expect(await pushUssd(params)).toEqual({ ok: false, reason: "refused", message: "Solde insuffisant" });
  });

  it("se déclare indisponible si la page a changé, sans rien soumettre", async () => {
    const calls = stub(() => new Response("<html>nouvelle page</html>"));
    const result = await pushUssd(params);
    expect(result).toMatchObject({ ok: false, reason: "unavailable" });
    expect(calls.some((c) => c.url.endsWith("/ussd-push"))).toBe(false);
  });

  it("n'envoie jamais la session ni le numéro vers un autre site", async () => {
    const calls = stub((call) =>
      call.url === ORIGIN ? new Response(null, { status: 302, headers: { location: "https://ailleurs.exemple.test/vol", "set-cookie": "session=abc" } }) : new Response("x")
    );
    expect(await pushUssd(params)).toMatchObject({ ok: false, reason: "unavailable" });
    expect(calls).toHaveLength(1);
  });

  it("ne lève pas d'erreur si le site est injoignable", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new Error("ECONNRESET");
    }));
    expect(await pushUssd(params)).toEqual({ ok: false, reason: "unavailable", message: "ECONNRESET" });
  });
});
