import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn(), createServiceClient: vi.fn() }));

import { applyAck } from "./inbox-store";

type Row = { id: string; from_me: boolean; status: string | null; status_at?: string };
let rows: Row[] = [];

/** Base simulée limitée à wa_messages : égalité, LIKE « %\_clé », mise à jour. */
function fakeService() {
  return {
    from: () => {
      const filters: ((r: Row) => boolean)[] = [];
      let patch: Partial<Row> | null = null;
      const matching = () => rows.filter((r) => filters.every((f) => f(r)));
      const builder = {
        select: () => builder,
        update: (values: Partial<Row>) => ((patch = values), builder),
        eq: (column: keyof Row, value: unknown) => {
          filters.push((r) => r[column] === value);
          if (patch) matching().forEach((r) => Object.assign(r, patch));
          return builder;
        },
        like: (column: keyof Row, pattern: string) => {
          const suffix = pattern.replace(/^%\\_/, "_");
          filters.push((r) => String(r[column]).endsWith(suffix));
          return builder;
        },
        limit: async () => ({ data: matching(), error: null }),
        maybeSingle: async () => ({ data: matching()[0] ?? null, error: null }),
      };
      return builder;
    },
  } as unknown as Parameters<typeof applyAck>[0];
}

beforeEach(() => {
  rows = [
    { id: "true_24100000000@c.us_3EB0AAAA1111", from_me: true, status: "sent" },
    { id: "true_100000000000000@lid_3EB0BBBB2222", from_me: true, status: "sent" },
  ];
});

describe("accusés de réception", () => {
  it("met à jour un message retrouvé par son identifiant exact", async () => {
    await applyAck(fakeService(), "true_100000000000000@lid_3EB0BBBB2222", "read");
    expect(rows[1].status).toBe("read");
  });

  it("retrouve un message envoyé au numéro quand l'accusé arrive écrit en @lid", async () => {
    await applyAck(fakeService(), "true_100000000000000@lid_3EB0AAAA1111", "delivered");
    expect(rows[0].status).toBe("delivered");
    expect(rows[1].status).toBe("sent");
  });

  it("ne fait reculer aucune coche et ignore un message inconnu", async () => {
    rows[0].status = "read";
    await applyAck(fakeService(), "true_100000000000000@lid_3EB0AAAA1111", "delivered");
    expect(rows[0].status).toBe("read");
    await applyAck(fakeService(), "true_100000000000000@lid_3EB0CCCC3333", "read");
    expect(rows.map((r) => r.status)).toEqual(["read", "sent"]);
  });
});
