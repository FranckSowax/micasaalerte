import { describe, expect, it } from "vitest";
import { heldByOther, MACHINE_AGENT_ID, machineAgent, machineAllowedPhones, machineSendBlock } from "./inbox-agent";

const KEY = "k".repeat(40);

describe("machineAgent", () => {
  it("reconnaît l'assistant avec la bonne clé", () => {
    expect(machineAgent(`Bearer ${KEY}`, { INBOX_AGENT_KEY: KEY })).toEqual({ id: MACHINE_AGENT_ID, name: "Hermès" });
  });

  it("prend le nom configuré", () => {
    expect(machineAgent(`Bearer ${KEY}`, { INBOX_AGENT_KEY: KEY, INBOX_AGENT_NAME: " Assistant " })?.name).toBe("Assistant");
  });

  it("refuse une clé fausse, absente ou sans préfixe", () => {
    expect(machineAgent(`Bearer ${KEY}x`, { INBOX_AGENT_KEY: KEY })).toBeNull();
    expect(machineAgent(KEY, { INBOX_AGENT_KEY: KEY })).toBeNull();
    expect(machineAgent(null, { INBOX_AGENT_KEY: KEY })).toBeNull();
  });

  it("refuse tout quand la clé n'est pas configurée", () => {
    expect(machineAgent("Bearer undefined", {})).toBeNull();
    expect(machineAgent("Bearer ", { INBOX_AGENT_KEY: "" })).toBeNull();
  });

  it("refuse une clé configurée trop courte", () => {
    expect(machineAgent("Bearer court", { INBOX_AGENT_KEY: "court" })).toBeNull();
  });
});

describe("machineAllowedPhones", () => {
  it("vide par défaut", () => {
    expect(machineAllowedPhones({})).toEqual(new Set());
  });

  it("« * » ouvre à tous les numéros", () => {
    expect(machineAllowedPhones({ INBOX_AGENT_PHONES: " * " })).toBe("all");
  });

  it("normalise la liste et ignore les entrées invalides", () => {
    const phones = machineAllowedPhones({ INBOX_AGENT_PHONES: "+241 77 12 34 56, 12, 24166000001" });
    expect(phones).not.toBe("all");
    expect((phones as Set<string>).size).toBe(2);
  });
});

describe("machineSendBlock", () => {
  const env = { INBOX_AGENT_PHONES: "+24177123456" };

  it("bloque tout envoi tant qu'aucun numéro n'est autorisé", () => {
    expect(machineSendBlock({ phone: "+24177123456" }, {})).toMatch(/désactivés/);
  });

  it("autorise le numéro d'essai, quel que soit son format", () => {
    expect(machineSendBlock({ phone: "+24177123456" }, env)).toBeNull();
    expect(machineSendBlock({ phone: null, chat_id: "24177123456@c.us" }, env)).toBeNull();
  });

  it("bloque un autre numéro et un contact sans numéro", () => {
    expect(machineSendBlock({ phone: "+24166000001" }, env)).toMatch(/liste d'essai/);
    expect(machineSendBlock({ phone: null, chat_id: "123456@lid" }, env)).toMatch(/liste d'essai/);
  });

  it("n'écrit jamais dans une conversation suivie par un humain, même ouverte à tous", () => {
    expect(machineSendBlock({ phone: "+24177123456", assigned_to: "un-agent" }, { INBOX_AGENT_PHONES: "*" })).toMatch(/suivie/);
  });

  it("écrit dans une conversation qui lui est attribuée", () => {
    expect(machineSendBlock({ phone: "+24177123456", assigned_to: MACHINE_AGENT_ID }, env)).toBeNull();
  });
});

describe("heldByOther", () => {
  it("distingue libre, à l'assistant, à un humain", () => {
    expect(heldByOther({ assigned_to: null })).toBe(false);
    expect(heldByOther({ assigned_to: MACHINE_AGENT_ID })).toBe(false);
    expect(heldByOther({ assigned_to: "un-agent" })).toBe(true);
  });
});
