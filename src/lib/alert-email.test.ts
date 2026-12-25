import { describe, expect, it } from "vitest";
import { emailMessageId, isEmailMessageId, planAlertEmail, PUSH_MESSAGE_ID } from "./alert-email";

const now = new Date("2026-12-25T12:00:00Z");
const row = (message_id: string | null, sent_at: string, status = "sent") => ({ message_id, sent_at, status });

describe("e-mail d'alerte", () => {
  it("part au premier passage, sans compter l'historique", () => {
    expect(planAlertEmail(" Awa@Exemple.TEST ", [row(null, "2026-12-20T10:00:00Z")], 2, now)).toEqual({ to: "awa@exemple.test", count: 2 });
  });

  it("ne part pas sans adresse valide ni annonce", () => {
    expect(planAlertEmail(null, [], 2, now)).toBeNull();
    expect(planAlertEmail("awa@exemple", [], 2, now)).toBeNull();
    expect(planAlertEmail("awa@exemple.test", [], 0, now)).toBeNull();
  });

  it("attend quatre heures entre deux e-mails", () => {
    expect(planAlertEmail("awa@exemple.test", [row(emailMessageId("a"), "2026-12-25T08:00:01Z")], 1, now)).toBeNull();
    expect(planAlertEmail("awa@exemple.test", [row(emailMessageId("a"), "2026-12-25T08:00:00Z")], 1, now)).toEqual({ to: "awa@exemple.test", count: 1 });
  });

  it("compte les annonces ajoutées sans signal depuis le dernier e-mail", () => {
    const sends = [
      row(null, "2026-12-25T05:00:00Z"),
      row(emailMessageId("a"), "2026-12-25T06:00:00+00:00"),
      row(null, "2026-12-25T07:00:00Z"),
      row(null, "2026-12-25T08:00:00Z"),
      row(null, "2026-12-25T08:30:00Z", "failed"),
      row(PUSH_MESSAGE_ID, "2026-12-25T09:00:00Z"),
      row("criteria_refresh", "2026-12-25T09:00:00Z"),
    ];
    expect(planAlertEmail("awa@exemple.test", sends, 1, now)?.count).toBe(3);
  });

  it("reconnaît une annonce signalée par e-mail", () => {
    expect(isEmailMessageId(emailMessageId(undefined))).toBe(true);
    expect(isEmailMessageId(PUSH_MESSAGE_ID)).toBe(false);
    expect(isEmailMessageId(null)).toBe(false);
  });
});
