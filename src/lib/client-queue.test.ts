import { describe, expect, it } from "vitest";
import { ageLabel, annonceLink, arrivalQueue, matchReasons } from "./client-queue";

const list = [
  { id: "a", status: "new", sentAt: "2026-01-01T08:00:00Z" },
  { id: "b", status: "kept", sentAt: "2026-01-02T08:00:00Z" },
  { id: "c", status: "new", sentAt: "2026-01-03T08:00:00Z" },
  { id: "d", status: "removed", sentAt: null },
];

describe("annonces présentées à l'arrivée", () => {
  it("à trier seulement, la plus récente d'abord", () => expect(arrivalQueue(list, null)).toEqual(["c", "a"]));
  it("celle de la notification passe devant, même déjà triée", () => {
    expect(arrivalQueue(list, "a")).toEqual(["a", "c"]);
    expect(arrivalQueue(list, "b")).toEqual(["b", "c", "a"]);
  });
  it("ignore une annonce disparue", () => expect(arrivalQueue(list, "zzz")).toEqual(["c", "a"]));
  it("lien de notification", () => expect(annonceLink("https://x.test/c/j", "a1")).toBe("https://x.test/c/j?annonce=a1"));
});

describe("raisons de la sélection", () => {
  const zone = { lat: 0.45, lon: 9.42, radiusKm: 3 };
  it("budget et secteur", () => expect(matchReasons({ prix: 200000, geo: { lat: 0.45, lon: 9.42 } }, 250000, [zone])).toEqual(["Dans votre budget", "Dans votre secteur"]));
  it("distance hors secteur", () => expect(matchReasons({ prix: 300000, geo: { lat: 0.54, lon: 9.42 } }, 250000, [zone])).toEqual(["À environ 10 km de votre secteur"]));
  it("ne dit rien de ce qui manque", () => expect(matchReasons({ prix: null, geo: null }, null, [zone])).toEqual([]));
});

it("ancienneté", () => {
  const now = Date.parse("2026-01-03T12:00:00Z");
  expect(ageLabel("2026-01-03T11:40:00Z", now)).toBe("il y a 20 min");
  expect(ageLabel("2026-01-03T09:00:00Z", now)).toBe("il y a 3 h");
  expect(ageLabel("2026-01-02T09:00:00Z", now)).toBe("il y a 1 jour");
  expect(ageLabel(null, now)).toBeNull();
});
