import { describe, expect, it } from "vitest";
import { PURGEABLE_STATUSES, purgeCutoff, purgeProcessedRawPosts } from "./raw-posts-purge";

type Client = Parameters<typeof purgeProcessedRawPosts>[0];

/** Faux client : chaque lecture rend le lot suivant ; les suppressions et filtres sont notés. */
function fakeClient(batches: string[][], failDelete = false) {
  const deleted: string[][] = [];
  const filters: unknown[][] = [];
  const client = {
    from: () => ({
      select: () => {
        const chain = {
          in: (...args: unknown[]) => (filters.push(["in", ...args]), chain),
          lt: (...args: unknown[]) => (filters.push(["lt", ...args]), chain),
          order: () => chain,
          limit: async () => ({ data: (batches.shift() ?? []).map((id) => ({ id })), error: null }),
        };
        return chain;
      },
      delete: () => ({
        in: async (_column: string, ids: string[]) => {
          if (failDelete) return { error: { message: "refusé" } };
          deleted.push(ids);
          return { error: null };
        },
      }),
    }),
  };
  return { client: client as unknown as Client, deleted, filters };
}

const ids = (n: number, prefix = "p") => Array.from({ length: n }, (_, i) => `${prefix}${i}`);

describe("purge des publications brutes", () => {
  it("garde 7 jours", () => {
    expect(purgeCutoff(new Date("2026-12-10T00:00:00Z"))).toBe("2026-12-03T00:00:00.000Z");
  });

  it("ne vise que les publications traitées et plus anciennes que la limite", async () => {
    const { client, filters } = fakeClient([["a"]]);
    await purgeProcessedRawPosts(client, new Date("2026-12-10T00:00:00Z"));
    expect(filters).toContainEqual(["in", "ai_status", [...PURGEABLE_STATUSES]]);
    expect(filters).toContainEqual(["lt", "created_at", "2026-12-03T00:00:00.000Z"]);
    expect(PURGEABLE_STATUSES).not.toContain("pending");
    expect(PURGEABLE_STATUSES).not.toContain("error");
  });

  it("supprime lot par lot et s'arrête au premier lot incomplet", async () => {
    const { client, deleted } = fakeClient([ids(200, "a"), ids(200, "b"), ids(5, "c"), ids(200, "d")]);
    expect(await purgeProcessedRawPosts(client)).toBe(405);
    expect(deleted.map((batch) => batch.length)).toEqual([200, 200, 5]);
  });

  it("ne supprime rien quand il n'y a rien à purger", async () => {
    const { client, deleted } = fakeClient([[]]);
    expect(await purgeProcessedRawPosts(client)).toBe(0);
    expect(deleted).toEqual([]);
  });

  it("plafonne le nombre de lots par passage", async () => {
    const { client, deleted } = fakeClient(Array.from({ length: 15 }, (_, i) => ids(200, `l${i}-`)));
    expect(await purgeProcessedRawPosts(client)).toBe(2000);
    expect(deleted).toHaveLength(10);
  });

  it("signale une suppression refusée", async () => {
    const { client } = fakeClient([["a"]], true);
    await expect(purgeProcessedRawPosts(client)).rejects.toThrow("refusé");
  });
});
