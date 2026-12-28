import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AIExtractionResult } from "./ai";

// L'IA est simulée : on compte ses appels et on choisit ce qu'elle « extrait ».
const analyze = vi.fn<(text: string, options?: unknown) => Promise<AIExtractionResult>>();
const readImages = vi.fn<(urls: string[]) => Promise<string>>();
vi.mock("./ai", () => ({ analyzePost: (text: string, _key?: unknown, options?: unknown) => analyze(text, options), readImageText: (urls: string[]) => readImages(urls) }));

import { DedupeIndex, ingestPost, mergeExistingDuplicates, publishRejectedPost, rereadTiktokImages, type IngestInput } from "./ingest";

type Row = Record<string, unknown>;

/** Fausse base en mémoire, limitée aux appels Supabase utilisés par la collecte. */
function fakeClient(tables: Record<string, Row[]>) {
  let nextId = 1;
  const from = (table: string) => {
    const rows = (tables[table] = tables[table] || []);
    const filters: ((r: Row) => boolean)[] = [];
    let patch: Row | null = null;
    let inserted: Row | null = null;
    const run = () => {
      if (inserted) return [inserted];
      const hit = rows.filter((r) => filters.every((f) => f(r)));
      if (patch) hit.forEach((r) => Object.assign(r, patch));
      return hit;
    };
    const q: Record<string, unknown> = {
      select: () => q,
      insert: (row: Row) => {
        inserted = { id: `${table}-${nextId++}`, created_at: new Date().toISOString(), status: "new", ...row };
        rows.push(inserted);
        return q;
      },
      update: (p: Row) => {
        patch = p;
        return q;
      },
      eq: (k: string, v: unknown) => (filters.push((r) => r[k] === v), q),
      neq: (k: string, v: unknown) => (filters.push((r) => r[k] !== v), q),
      in: (k: string, v: unknown[]) => (filters.push((r) => v.includes(r[k])), q),
      gte: (k: string, v: string) => (filters.push((r) => String(r[k]) >= v), q),
      not: (k: string, _op: string, v: unknown) => (filters.push((r) => (r[k] ?? null) !== v), q),
      order: () => q,
      limit: () => q,
      maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
      single: async () => ({ data: run()[0] ?? null, error: null }),
      then: (resolve: (v: { data: Row[]; error: null }) => void) => resolve({ data: run(), error: null }),
    };
    return q;
  };
  return { from } as never;
}

const TEXT =
  "APPARTEMENT BON STANDING À LOUER ANGONDJÉ APRÈS LA MOSQUÉE DE LA PAIX. 2 CHAMBRES AVEC PLACARDS, SALON, CUISINE, DOUCHE, TERRASSE. Loyer 250 000 FCFA, caution 2 mois. Contact 062 09 08 02";

const sheet = (overrides: Partial<AIExtractionResult> = {}): AIExtractionResult =>
  ({
    is_real_estate: true,
    type_offre: "location",
    type_bien: "appartement",
    prix: 250000,
    devise: "FCFA",
    nb_pieces: null,
    nb_chambres: 2,
    nb_salles_bain: null,
    superficie: null,
    meuble: null,
    quartier: "Angondjé",
    ville: null,
    adresse_complete: null,
    telephone: "+24162090802",
    whatsapp: null,
    email: null,
    summary: "Appartement à louer.",
    confidence: 0.9,
    tags: [],
    details: { hors_gabon: false, telephones: ["+24162090802"] },
    ...overrides,
  }) as unknown as AIExtractionResult;

const post = (overrides: Partial<IngestInput> = {}): IngestInput => ({
  userId: "u1",
  sourceType: "group",
  sourceRowId: "g1",
  postId: "p1",
  url: "https://facebook.com/groups/1/posts/1/",
  author: "LEWIS IMMO",
  text: TEXT,
  images: [],
  publishedAt: "2026-11-14T18:00:00.000Z",
  ...overrides,
});

describe("ingestPost avec anti-doublons", () => {
  let tables: Record<string, Row[]>;
  let client: never;
  let index: DedupeIndex;

  beforeEach(() => {
    tables = { annonces: [], raw_posts: [] };
    client = fakeClient(tables);
    index = new DedupeIndex();
    analyze.mockReset();
    analyze.mockResolvedValue(sheet());
    readImages.mockReset();
    readImages.mockResolvedValue("");
  });

  it("crée l'annonce à la première publication", async () => {
    expect(await ingestPost(client, post(), index)).toBe("new_annonce");
    expect(tables.annonces).toHaveLength(1);
    expect(tables.raw_posts[0]).toMatchObject({ ai_status: "real_estate", annonce_id: tables.annonces[0].id });
  });

  it("rattache une rediffusion par un autre diffuseur sans rappeler l'IA", async () => {
    await ingestPost(client, post(), index);
    const relayed = post({
      postId: "tiktok_99",
      sourceType: "tiktok",
      sourceRowId: null,
      author: "@autre_agence",
      text: "Bonjour la famille 🙏 " + TEXT.replace("062 09 08 02", "077 55 44 33"),
    });

    expect(await ingestPost(client, relayed, index)).toBe("duplicate");
    expect(analyze).toHaveBeenCalledTimes(1);
    expect(tables.annonces).toHaveLength(1);
    expect(tables.raw_posts[1]).toMatchObject({ ai_status: "duplicate", annonce_id: tables.annonces[0].id });
    const details = tables.annonces[0].details as { sources: { post_id: string; author: string }[]; diffusions: number };
    expect(details.sources.map((s) => [s.post_id, s.author])).toEqual([["tiktok_99", "@autre_agence"]]);
    expect(details.diffusions).toBe(2);
  });

  it("ne compte pas deux fois la même rediffusion", async () => {
    await ingestPost(client, post(), index);
    const relayed = post({ postId: "p2", author: "Autre" });
    await ingestPost(client, relayed, index);
    tables.raw_posts[1].ai_status = "pending"; // remise en attente, puis retraitée
    await ingestPost(client, relayed, index);
    expect((tables.annonces[0].details as { sources: unknown[] }).sources).toHaveLength(1);
  });

  it("met à jour le prix et la version quand le même texte revient avec un autre montant", async () => {
    await ingestPost(client, post(), index);
    analyze.mockResolvedValue(sheet({ prix: 230000 }));

    const status = await ingestPost(client, post({ postId: "p2", text: TEXT.replace("250 000", "230 000") }), index);

    expect(status).toBe("price_update");
    expect(tables.annonces).toHaveLength(1);
    expect(tables.annonces[0].prix).toBe(230000);
    expect(tables.annonces[0].details).toMatchObject({ version: 2, historique_prix: [{ prix: 250000 }] });
  });

  it("garde distinctes deux annonces différentes du même agent", async () => {
    await ingestPost(client, post(), index);
    analyze.mockResolvedValue(sheet({ type_bien: "villa", prix: 600000, quartier: "Montagne Sainte", nb_chambres: 4 }));
    const other = post({
      postId: "p2",
      text: "VILLA MITOYENNE À LOUER À MONTAGNE SAINTE EN BORDURE DE ROUTE, 4 CHAMBRES AVEC PLACARDS, SALON, SALLE À MANGER. Loyer 600 000 FCFA. Contact 062 09 08 02",
    });
    expect(await ingestPost(client, other, index)).toBe("new_annonce");
    expect(tables.annonces).toHaveLength(2);
  });

  it("reconnaît la même fiche réécrite par le même diffuseur", async () => {
    await ingestPost(client, post(), index);
    const rewritten = post({ postId: "p2", text: "Dispo de suite : bel appart 2 chambres à Angondjé vers la mosquée, 250000 le mois. Appelez le 062090802" });
    expect(await ingestPost(client, rewritten, index)).toBe("duplicate");
    expect(analyze).toHaveBeenCalledTimes(2); // texte trop différent : l'IA est nécessaire pour comparer les fiches
    expect(tables.annonces).toHaveLength(1);
  });

  it("n'écarte pas comme doublon une publication non immobilière", async () => {
    await ingestPost(client, post(), index);
    analyze.mockResolvedValue(sheet({ is_real_estate: false }));
    expect(await ingestPost(client, post({ postId: "p2", text: "TOYOTA COROLLA À VENDRE, moteur d'origine, boîte manuelle, 3 700 000 FCFA à débattre" }), index)).toBe("not_real_estate");
  });

  it("sans index, ne dédoublonne pas (comportement d'origine)", async () => {
    await ingestPost(client, post());
    expect(await ingestPost(client, post({ postId: "p2" }))).toBe("new_annonce");
    expect(tables.annonces).toHaveLength(2);
  });
});

describe("annonce republiée par son agent", () => {
  const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
  let tables: Record<string, Row[]>;
  let client: never;
  let index: DedupeIndex;
  const first = hoursAgo(50);

  beforeEach(async () => {
    tables = { annonces: [], raw_posts: [] };
    client = fakeClient(tables);
    index = new DedupeIndex();
    analyze.mockReset();
    analyze.mockResolvedValue(sheet());
    await ingestPost(client, post({ publishedAt: first }), index);
  });

  it("repart pour 60 heures et garde la première date", async () => {
    const again = hoursAgo(1);
    expect(await ingestPost(client, post({ postId: "p2", publishedAt: again }), index)).toBe("duplicate");
    expect(await ingestPost(client, post({ postId: "p3", publishedAt: hoursAgo(0.5) }), index)).toBe("duplicate");
    expect(tables.annonces).toHaveLength(1);
    expect(String(tables.annonces[0].fb_posted_at) > again).toBe(true);
    expect(tables.annonces[0].details).toMatchObject({ premiere_publication: first, diffusions: 3 });
  });

  it("reconnaît l'agent à son téléphone quand le texte est réécrit sous un autre nom", async () => {
    const again = hoursAgo(1);
    const rewritten = post({ postId: "p2", author: "Lewis", publishedAt: again, text: "Angondjé, joli deux chambres à louer tout de suite : 250 000 par mois. Appelez le 062090802 pour visiter." });
    expect(await ingestPost(client, rewritten, index)).toBe("duplicate");
    expect(tables.annonces[0].fb_posted_at).toBe(again);
  });

  it("n'est pas prolongée par la copie d'un autre diffuseur, ni par une publication plus ancienne ou à venir", async () => {
    await ingestPost(client, post({ postId: "p2", author: "Autre", text: TEXT.replace("062 09 08 02", "077 55 44 33"), publishedAt: hoursAgo(1) }), index);
    await ingestPost(client, post({ postId: "p3", publishedAt: hoursAgo(55) }), index);
    await ingestPost(client, post({ postId: "p4", publishedAt: hoursAgo(-5) }), index);
    await ingestPost(client, post({ postId: "p5", publishedAt: null }), index);
    expect(tables.annonces[0].fb_posted_at).toBe(first);
  });
});

describe("texte déjà lu", () => {
  const AD = "Hyundai IX35 à vendre, 4 500 000 F";
  const ad = (postId: string, extra: Partial<IngestInput> = {}): IngestInput => ({
    userId: "u1", sourceType: "group", sourceRowId: "g1", postId, url: null, author: "Garage", text: AD, images: [], publishedAt: null, ...extra,
  });
  const rejected = (rejets: string[] = []) => sheet({ is_real_estate: false, details: { rejets, transaction: "inconnu", telephones: [] } as never });

  beforeEach(() => {
    analyze.mockReset();
    analyze.mockResolvedValue(rejected());
  });

  it("n'appelle l'IA qu'une fois pour une publicité republiée", async () => {
    const tables: Record<string, Row[]> = { annonces: [], raw_posts: [] };
    const client = fakeClient(tables);
    for (const id of ["a", "b", "c"]) expect(await ingestPost(client, ad(id), new DedupeIndex())).toBe("not_real_estate");
    expect(analyze).toHaveBeenCalledTimes(1);
    expect(tables.raw_posts.map((r) => r.ai_status)).toEqual(["not_real_estate", "not_real_estate", "not_real_estate"]);
    // Seule la vraie lecture est mémorisée : une reprise ne prolonge pas le délai.
    expect(tables.raw_posts.map((r) => !!r.ai_result)).toEqual([true, false, false]);
  });

  it("republie une annonce dont l'original est archivé, sans rappeler l'IA", async () => {
    const tables: Record<string, Row[]> = { annonces: [], raw_posts: [] };
    const client = fakeClient(tables);
    analyze.mockResolvedValue(sheet({ details: { ...sheet().details, rejets: [] } }));
    await ingestPost(client, ad("a", { text: TEXT }), new DedupeIndex());
    tables.annonces[0].status = "archived";
    expect(await ingestPost(client, ad("b", { text: TEXT }), new DedupeIndex())).toBe("new_annonce");
    expect(tables.annonces).toHaveLength(2);
    expect(analyze).toHaveBeenCalledTimes(1);
  });

  it("relit après 3 jours, et toujours si la preuve « immobilier » manquait", async () => {
    const tables: Record<string, Row[]> = { annonces: [], raw_posts: [] };
    const client = fakeClient(tables);
    await ingestPost(client, ad("a"), new DedupeIndex());
    tables.raw_posts[0].created_at = new Date(Date.now() - 4 * 86_400_000).toISOString();
    analyze.mockResolvedValue(rejected(["immobilier"]));
    await ingestPost(client, ad("b"), new DedupeIndex());
    await ingestPost(client, ad("c"), new DedupeIndex());
    expect(analyze).toHaveBeenCalledTimes(3);
  });
});

describe("publishRejectedPost", () => {
  const row = () => ({ id: "r1", user_id: "u1", source_type: "group", fb_group_id: "g1", fb_post_id: "fb_9", fb_author_name: "Agent", raw_text: TEXT, raw_images: [], fb_posted_at: null, ai_status: "not_real_estate" });

  beforeEach(() => {
    analyze.mockReset();
    analyze.mockResolvedValue(sheet());
  });

  it("publie la publication écartée et la rattache à son annonce", async () => {
    const tables: Record<string, Row[]> = { annonces: [], raw_posts: [row()] };
    expect(await publishRejectedPost(fakeClient(tables), tables.raw_posts[0], {}, new DedupeIndex())).toBe("new_annonce");
    expect(analyze.mock.calls[0][1]).toEqual({ trustedSource: true });
    expect(tables.annonces).toHaveLength(1);
    expect(tables.raw_posts[0]).toMatchObject({ ai_status: "real_estate", annonce_id: tables.annonces[0].id });
  });

  it("n'ajoute ni un bien hors du Gabon, ni une seconde fois la même annonce", async () => {
    const abroad: Record<string, Row[]> = { annonces: [], raw_posts: [row()] };
    analyze.mockResolvedValueOnce(sheet({ is_real_estate: false, details: { hors_gabon: true } as never }));
    expect(await publishRejectedPost(fakeClient(abroad), abroad.raw_posts[0], {}, new DedupeIndex())).toBe("out_of_area");
    expect(abroad.annonces).toHaveLength(0);

    const tables: Record<string, Row[]> = { annonces: [], raw_posts: [row(), { ...row(), id: "r2", fb_post_id: "fb_10" }] };
    const client = fakeClient(tables);
    await publishRejectedPost(client, tables.raw_posts[0], {}, new DedupeIndex());
    expect(await publishRejectedPost(client, tables.raw_posts[1], {}, new DedupeIndex())).toBe("duplicate");
    expect(tables.annonces).toHaveLength(1);
  });
});

describe("mergeExistingDuplicates", () => {
  const annonce = (id: string, createdAt: string, overrides: Row = {}): Row => ({
    id,
    user_id: "u1",
    status: "new",
    ai_is_real_estate: true,
    created_at: createdAt,
    fb_post_id: `post-${id}`,
    fb_post_url: null,
    fb_author_name: "Agent",
    raw_text: TEXT,
    type_offre: "location",
    type_bien: "appartement",
    prix: 250000,
    quartier: "Angondjé",
    nb_chambres: 2,
    telephone: "+24162090802",
    whatsapp: null,
    details: {},
    ...overrides,
  });
  const recent = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString();

  it("archive les répétitions et garde la plus ancienne, sans rien supprimer", async () => {
    const tables = {
      annonces: [annonce("ancienne", recent(60)), annonce("repetition", recent(30)), annonce("autre", recent(10), { raw_text: "Terrain titré de 500 m2 à vendre à Bikélé, 8 000 000 FCFA à débattre, papiers en règle", type_offre: "vente", type_bien: "terrain", prix: 8000000, quartier: "Bikélé", telephone: null })],
      raw_posts: [{ id: "r1", annonce_id: "repetition" }],
    };
    const merged = await mergeExistingDuplicates(fakeClient(tables), new DedupeIndex(), "u1");

    expect(merged).toBe(1);
    expect(tables.annonces).toHaveLength(3);
    expect(tables.annonces.map((a) => [a.id, a.status])).toEqual([["ancienne", "new"], ["repetition", "archived"], ["autre", "new"]]);
    expect(tables.raw_posts[0].annonce_id).toBe("ancienne");
    expect((tables.annonces[0].details as { diffusions: number }).diffusions).toBe(2);
  });

  it("donne à l'annonce gardée la date de la répétition la plus récente", async () => {
    const tables = {
      annonces: [annonce("ancienne", recent(3000), { fb_posted_at: recent(3000) }), annonce("repetition", recent(30), { fb_posted_at: recent(30) })],
      raw_posts: [],
    };
    const latest = tables.annonces[1].fb_posted_at;
    expect(await mergeExistingDuplicates(fakeClient(tables), new DedupeIndex(), "u1")).toBe(1);
    expect(tables.annonces[0]).toMatchObject({ status: "new", fb_posted_at: latest });
  });

  it("ne touche ni aux favoris ni aux annonces déjà envoyées", async () => {
    const tables = { annonces: [annonce("a", recent(60)), annonce("fav", recent(30), { status: "favorite" }), annonce("sent", recent(20), { status: "sent" })], raw_posts: [] };
    expect(await mergeExistingDuplicates(fakeClient(tables), new DedupeIndex(), "u1")).toBe(0);
    expect(tables.annonces.map((a) => a.status)).toEqual(["new", "favorite", "sent"]);
  });
});

describe("ingestPost : texte écrit sur les images TikTok", () => {
  let tables: Record<string, Row[]>;
  let client: never;
  let index: DedupeIndex;
  const COVER = "https://p16-sign-va.tiktokcdn.com/obj/cover.jpeg?x-expires=1";
  const tiktok = (overrides: Partial<IngestInput> = {}) =>
    post({ sourceType: "tiktok", sourceRowId: null, postId: "tiktok_1", author: "@lewis_immo", text: "#immobilier #libreville", images: [COVER], ...overrides });

  beforeEach(() => {
    tables = { annonces: [], raw_posts: [] };
    client = fakeClient(tables);
    index = new DedupeIndex();
    analyze.mockReset();
    analyze.mockResolvedValue(sheet());
    readImages.mockReset();
  });

  it("analyse la légende complétée du texte lu sur l'image", async () => {
    readImages.mockResolvedValue("APPARTEMENT 2 CHAMBRES ANGONDJÉ\n250 000 F");
    expect(await ingestPost(client, tiktok(), index)).toBe("new_annonce");
    expect(readImages).toHaveBeenCalledWith([COVER]);
    const analysed = analyze.mock.calls[0][0];
    expect(analysed).toContain("#immobilier #libreville");
    expect(analysed).toContain("Texte écrit sur l'image :\nAPPARTEMENT 2 CHAMBRES ANGONDJÉ");
    expect(tables.annonces[0].raw_text).toBe(analysed);
    // La publication mémorisée garde la légende du flux, à laquelle la collecte compare les suivantes.
    expect(tables.raw_posts[0].raw_text).toBe("#immobilier #libreville");
  });

  it("ne fusionne pas deux vidéos du même compte à la même légende mais aux biens différents", async () => {
    readImages.mockResolvedValueOnce("APPARTEMENT 2 CHAMBRES ANGONDJÉ\n250 000 F");
    await ingestPost(client, tiktok(), index);
    readImages.mockResolvedValueOnce("VILLA 5 CHAMBRES AKANDA\n1 500 000 F");
    analyze.mockResolvedValueOnce(sheet({ type_bien: "villa", prix: 1500000, nb_chambres: 5, quartier: "Akanda", telephone: null, details: { hors_gabon: false, telephones: [] } as never }));
    expect(await ingestPost(client, tiktok({ postId: "tiktok_2" }), index)).toBe("new_annonce");
    expect(tables.annonces).toHaveLength(2);
  });

  it("analyse une vidéo sans légende quand l'image porte l'annonce", async () => {
    readImages.mockResolvedValue("STUDIO MEUBLÉ OKALA 150 000 F");
    expect(await ingestPost(client, tiktok({ text: "" }), index)).toBe("new_annonce");
    expect(analyze.mock.calls[0][0]).toBe("Texte écrit sur l'image :\nSTUDIO MEUBLÉ OKALA 150 000 F");
  });

  it("écarte sans appel à l'IA une vidéo sans légende ni texte lisible", async () => {
    readImages.mockResolvedValue("");
    expect(await ingestPost(client, tiktok({ text: "" }), index)).toBe("not_real_estate");
    expect(analyze).not.toHaveBeenCalled();
  });

  it("met la publication en erreur, pour la retenter, si la lecture de l'image échoue", async () => {
    readImages.mockRejectedValue(new Error("503"));
    expect(await ingestPost(client, tiktok(), index)).toBe("ai_error");
    expect(tables.raw_posts[0]).toMatchObject({ ai_status: "error" });
    expect(analyze).not.toHaveBeenCalled();
  });

  it("signale à l'analyse qu'un compte TikTok est une source de confiance, pas un groupe Facebook", async () => {
    readImages.mockResolvedValue("");
    await ingestPost(client, tiktok(), index);
    expect(analyze.mock.calls[0][1]).toEqual({ trustedSource: true });
    await ingestPost(client, post({ postId: "fb_77", text: "Studio à louer à Okala, 150 000 F par mois, 077 00 00 01" }), index);
    expect(analyze.mock.calls[1][1]).toEqual({ trustedSource: false });
  });

  it("réanalyse sur demande une vidéo écartée autrefois comme non immobilière", async () => {
    readImages.mockResolvedValue("");
    tables.raw_posts.push({ id: "r9", user_id: "u1", fb_post_id: "tiktok_1", ai_status: "not_real_estate", raw_text: "#immobilier #libreville" });
    expect(await ingestPost(client, tiktok(), index)).toBe("known");
    expect(await ingestPost(client, tiktok({ retryRejected: true }), index)).toBe("new_annonce");
    expect(tables.annonces).toHaveLength(1);
  });

  it("ne lit pas les images des publications Facebook", async () => {
    await ingestPost(client, post({ images: ["https://scontent.xx.fbcdn.net/v/photo.jpg"] }), index);
    expect(readImages).not.toHaveBeenCalled();
  });
});

describe("ingestPost : vidéo TikTok qui énumère plusieurs biens", () => {
  let tables: Record<string, Row[]>;
  let client: never;
  const LIST = "studio 120k i.a.i  studio 130k lalala à droite  chambre 50k petro owendo 077000001";
  const list = (overrides: Partial<IngestInput> = {}) =>
    post({ sourceType: "tiktok", sourceRowId: null, postId: "tiktok_7", author: "@agent", text: LIST, ...overrides });
  const byText = async (text: string) => {
    const prix = Number(text.match(/(\d+)k/)?.[1]) * 1000;
    return sheet({ type_bien: text.split(" ")[0], prix, nb_chambres: null, quartier: text.split("k ")[1].split("\n")[0], telephone: "+24177000001" });
  };

  beforeEach(() => {
    tables = { annonces: [], raw_posts: [] };
    client = fakeClient(tables);
    analyze.mockReset();
    analyze.mockImplementation(byText);
    readImages.mockReset();
  });

  it("crée une annonce par bien, rattachée à la même vidéo", async () => {
    expect(await ingestPost(client, list(), new DedupeIndex())).toBe("new_annonce");
    expect(tables.annonces.map((a) => [a.fb_post_id, a.prix])).toEqual([["tiktok_7_1", 120000], ["tiktok_7_2", 130000], ["tiktok_7_3", 50000]]);
    expect(tables.raw_posts).toHaveLength(1);
    expect(tables.raw_posts[0]).toMatchObject({ ai_status: "real_estate", annonce_id: tables.annonces[0].id });
    expect(await ingestPost(client, list(), new DedupeIndex())).toBe("known");
  });

  it("retente seulement le bien dont l'analyse a échoué", async () => {
    analyze.mockImplementationOnce(byText).mockRejectedValueOnce(new Error("503"));
    expect(await ingestPost(client, list(), new DedupeIndex())).toBe("ai_error");
    expect(tables.raw_posts[0]).toMatchObject({ ai_status: "error", ai_error: "503" });
    expect(tables.annonces).toHaveLength(2);
    expect(await ingestPost(client, list(), new DedupeIndex())).toBe("new_annonce");
    expect(analyze).toHaveBeenCalledTimes(4);
    expect(tables.annonces.map((a) => a.prix).sort()).toEqual([120000, 130000, 50000].sort());
    expect(tables.raw_posts[0]).toMatchObject({ ai_status: "real_estate", ai_error: null });
  });

  it("reconnaît les biens déjà publiés quand l'agent republie sa liste", async () => {
    const index = new DedupeIndex();
    await ingestPost(client, list(), index);
    expect(await ingestPost(client, list({ postId: "tiktok_8" }), index)).toBe("duplicate");
    expect(tables.annonces).toHaveLength(3);
    expect(tables.raw_posts[1]).toMatchObject({ ai_status: "duplicate" });
  });

  it("ne découpe pas une publication Facebook", async () => {
    analyze.mockResolvedValue(sheet());
    await ingestPost(client, post({ text: LIST }), new DedupeIndex());
    expect(tables.annonces.map((a) => a.fb_post_id)).toEqual(["p1"]);
  });
});

describe("relecture ponctuelle des images TikTok déjà vues", () => {
  let tables: Record<string, Row[]>;
  let client: never;
  let index: DedupeIndex;
  const COVER = "https://p16-sign-va.tiktokcdn.com/obj/cover.jpeg?x-expires=9";
  const tiktok = (overrides: Partial<IngestInput> = {}) =>
    post({ sourceType: "tiktok", sourceRowId: null, postId: "tiktok_5", author: "@jika.immo", text: "#immobilier #gabon", images: [COVER], ...overrides });

  beforeEach(() => {
    tables = { annonces: [], raw_posts: [] };
    client = fakeClient(tables);
    index = new DedupeIndex();
    analyze.mockReset();
    readImages.mockReset();
  });

  it("réanalyse une vidéo écartée faute de texte quand son image porte l'annonce", async () => {
    tables.raw_posts.push({ id: "r1", user_id: "u1", fb_post_id: "tiktok_5", ai_status: "not_real_estate", raw_text: "#immobilier #gabon" });
    readImages.mockResolvedValue("APPARTEMENT 2 CHAMBRES ANGONDJÉ 250 000 F");
    analyze.mockResolvedValue(sheet());
    expect(await rereadTiktokImages(client, tiktok(), index)).toBe("reanalyzed");
    expect(tables.annonces).toHaveLength(1);
    expect(tables.raw_posts[0]).toMatchObject({ ai_status: "real_estate" });
  });

  it("complète une annonce créée sans prix avec le texte lu sur l'image", async () => {
    tables.raw_posts.push({ id: "r1", user_id: "u1", fb_post_id: "tiktok_5", ai_status: "real_estate", annonce_id: "a1" });
    tables.annonces.push({ id: "a1", user_id: "u1", fb_post_id: "tiktok_5", raw_text: "Appartement à louer #gabon", prix: null, quartier: "Okala", details: {} });
    readImages.mockResolvedValue("250 000 F / MOIS");
    analyze.mockResolvedValue(sheet({ quartier: "Okala" }));
    expect(await rereadTiktokImages(client, tiktok(), index)).toBe("enriched");
    expect(analyze.mock.calls[0][0]).toBe("Appartement à louer #gabon\n\nTexte écrit sur l'image :\n250 000 F / MOIS");
    expect(tables.annonces[0].prix).toBe(250000);
  });

  it("laisse les annonces complètes, déjà relues ou rattachées à une autre", async () => {
    tables.raw_posts.push({ id: "r1", user_id: "u1", fb_post_id: "tiktok_5", ai_status: "real_estate" });
    tables.annonces.push({ id: "a1", user_id: "u1", fb_post_id: "tiktok_5", raw_text: "Studio", prix: 150000, quartier: "Okala" });
    tables.raw_posts.push({ id: "r2", user_id: "u1", fb_post_id: "tiktok_6", ai_status: "duplicate" });
    expect(await rereadTiktokImages(client, tiktok(), index)).toBe("skipped");
    expect(await rereadTiktokImages(client, tiktok({ postId: "tiktok_6" }), index)).toBe("skipped");
    expect(readImages).not.toHaveBeenCalled();
  });
});
