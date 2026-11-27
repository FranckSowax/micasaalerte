import { describe, expect, it } from "vitest";
import { sendVisibility, type VisibilityInput } from "./send-visibility";

const NOW = new Date("2026-11-27T12:00:00Z");
const recent = new Date(NOW.getTime() - 3_600_000).toISOString();
const old = new Date(NOW.getTime() - 80 * 3_600_000).toISOString();

const base = (extra: Partial<VisibilityInput> = {}): VisibilityInput => ({
  sendStatus: "sent",
  clientStatus: "new",
  annonce: { status: "new", fb_posted_at: recent },
  alreadySeen: false,
  eligible: true,
  score: 80,
  minScore: 50,
  ...extra,
});

describe("sendVisibility", () => {
  it("affiche une annonce récente qui correspond", () => {
    expect(sendVisibility(base(), NOW)).toEqual({ shown: true, reason: null });
  });

  it("masque les échecs d'envoi, annonces disparues et anciennes versions", () => {
    expect(sendVisibility(base({ sendStatus: "failed" }), NOW).reason).toBe("failed");
    expect(sendVisibility(base({ annonce: null }), NOW).reason).toBe("missing");
    expect(sendVisibility(base({ alreadySeen: true }), NOW).reason).toBe("duplicate");
  });

  it("masque ce que le client a supprimé", () => {
    expect(sendVisibility(base({ clientStatus: "deleted" }), NOW).reason).toBe("deleted");
  });

  it("masque une annonce à trier qui ne correspond plus, est retirée ou trop ancienne", () => {
    expect(sendVisibility(base({ eligible: false }), NOW).reason).toBe("no_longer_matches");
    expect(sendVisibility(base({ score: 40 }), NOW).reason).toBe("no_longer_matches");
    expect(sendVisibility(base({ annonce: { status: "archived", fb_posted_at: recent } }), NOW).reason).toBe("withdrawn");
    expect(sendVisibility(base({ annonce: { status: "new", fb_posted_at: old } }), NOW).reason).toBe("expired");
  });

  it("garde visibles les annonces déjà classées par le client", () => {
    const input = base({ clientStatus: "kept", eligible: false, annonce: { status: "archived", fb_posted_at: old } });
    expect(sendVisibility(input, NOW)).toEqual({ shown: true, reason: null });
    expect(sendVisibility({ ...input, clientStatus: "removed" }, NOW).shown).toBe(true);
  });
});
