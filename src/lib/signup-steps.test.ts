import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/inscription/etape/[etape]/route";
import { trackSignupStep } from "./signup-steps";

const call = (etape: string) => POST(new Request("https://exemple.test", { method: "POST" }), { params: Promise.resolve({ etape }) });

describe("étapes de l'inscription", () => {
  const send = vi.fn();
  beforeEach(() => {
    const store = new Map<string, string>();
    send.mockReset().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", send);
    vi.stubGlobal("sessionStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("signale chaque étape une seule fois, sans aucune donnée", () => {
    trackSignupStep("recherche");
    trackSignupStep("budget");
    trackSignupStep("recherche");
    expect(send.mock.calls.map((c) => c[0])).toEqual(["/api/inscription/etape/recherche", "/api/inscription/etape/budget"]);
    expect(send.mock.calls.every((c) => c[1].body === undefined)).toBe(true);
  });

  it("ne gêne jamais l'inscription si le stockage ou le réseau manque", () => {
    vi.stubGlobal("sessionStorage", { getItem: () => { throw new Error("refusé"); } });
    send.mockRejectedValue(new Error("réseau"));
    expect(() => trackSignupStep("code")).not.toThrow();
  });

  it("n'accepte que les étapes connues", async () => {
    expect((await call("budget")).status).toBe(204);
    expect((await call("autre")).status).toBe(404);
  });
});
