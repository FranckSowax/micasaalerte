import { afterEach, describe, expect, it, vi } from "vitest";

const rows: { id: string; email: string | null }[] = [];
vi.mock("@/lib/supabase/server", () => ({
  createServiceClient: () => ({
    from: () => ({
      select: () => ({ order: () => ({ limit: async () => ({ data: rows, error: null }) }) }),
    }),
  }),
}));

import { ownerUserId } from "./owner";

describe("compte principal", () => {
  afterEach(() => {
    rows.length = 0;
    delete process.env.OWNER_USER_ID;
  });

  it("prend le plus ancien compte agent quand il y en a plusieurs, sans les comptes techniques", async () => {
    rows.push(
      { id: "tech", email: "wa-24100000000@example.com" },
      { id: "owner", email: "agent@example.com" },
      { id: "membre", email: "equipe@example.com" }
    );
    expect(await ownerUserId()).toBe("owner");
  });

  it("préfère OWNER_USER_ID s'il est défini", async () => {
    process.env.OWNER_USER_ID = "00000000-0000-4000-8000-000000000001";
    rows.push({ id: "owner", email: "agent@example.com" });
    expect(await ownerUserId()).toBe("00000000-0000-4000-8000-000000000001");
  });
});
