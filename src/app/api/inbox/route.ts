import { NextResponse } from "next/server";
import { clientStage, conversationMatches, HOT_STAGES, phoneKey, pinsKey, sanitizePins, type ClientStage } from "@/lib/inbox";
import { inboxIdentity, INBOX_MISSING, isMissingTable } from "@/lib/inbox-store";
import { createServiceClient } from "@/lib/supabase/server";

// Liste des conversations de la messagerie.
// GET /api/inbox?filter=open|mine|pinned|hot|all|closed — ou ?only=counts pour la pastille du menu.
// Recherche : en-tête x-inbox-search (encodé), jamais dans l'adresse.

export const dynamic = "force-dynamic";

const MAX_CONVERSATIONS = 300;
const FILTERS = ["open", "mine", "pinned", "hot", "all", "closed"] as const;
type Filter = (typeof FILTERS)[number];
type Row = Record<string, unknown>;

export async function GET(request: Request) {
  const me = await inboxIdentity();
  if (!me) return NextResponse.json({ error: "Non autorisé" }, { status: 401 });
  const service = createServiceClient();
  const url = new URL(request.url);

  const { data: pinRow } = await service.from("wa_settings").select("value").eq("key", pinsKey(me.id)).maybeSingle();
  const pins = sanitizePins(pinRow?.value);

  const [open, mine] = await Promise.all([
    service.from("wa_conversations").select("id", { count: "exact", head: true }).eq("status", "open"),
    service.from("wa_conversations").select("id", { count: "exact", head: true }).eq("assigned_to", me.id).neq("status", "closed"),
  ]);
  if (open.error) {
    if (isMissingTable(open.error)) return NextResponse.json({ missing: true, error: INBOX_MISSING, counts: { open: 0, mine: 0, pinned: 0 } });
    return NextResponse.json({ error: "Messagerie illisible" }, { status: 500 });
  }
  const counts = { open: open.count ?? 0, mine: mine.count ?? 0, pinned: pins.length };
  if (url.searchParams.get("only") === "counts") return NextResponse.json({ counts });

  const param = url.searchParams.get("filter") as Filter | null;
  const filter: Filter = param && FILTERS.includes(param) ? param : "open";
  // WHY: la recherche peut contenir un nom ou un numéro — elle voyage dans un en-tête, pas dans l'adresse.
  let q = "";
  try {
    q = decodeURIComponent(request.headers.get("x-inbox-search") || "").trim().slice(0, 80);
  } catch {
    q = "";
  }

  let query = service.from("wa_conversations").select("*").order("last_message_at", { ascending: false, nullsFirst: false }).limit(MAX_CONVERSATIONS);
  if (filter === "open") query = query.eq("status", "open");
  else if (filter === "closed") query = query.eq("status", "closed");
  else if (filter === "mine") query = query.eq("assigned_to", me.id).neq("status", "closed");
  else if (filter === "pinned") query = pins.length ? query.in("id", pins) : query.eq("id", "00000000-0000-0000-0000-000000000000");
  else query = query.neq("status", "closed");
  const { data, error } = await query;
  if (error) return NextResponse.json({ error: "Messagerie illisible" }, { status: 500 });
  let rows = (data || []) as Row[];

  // Recherche : nom, numéro, aperçu — et le texte des messages.
  if (q) {
    const inText = new Set<string>();
    if (q.length >= 3) {
      const { data: hits } = await service.from("wa_messages").select("conversation_id").ilike("text", `%${q.replace(/[%_\\]/g, "\\$&")}%`).limit(200);
      for (const h of (hits || []) as Row[]) inText.add(h.conversation_id as string);
    }
    rows = rows.filter((c) => conversationMatches(c as { name?: string | null; phone?: string | null; last_message_preview?: string | null }, q) || inText.has(c.id as string));
  }

  // Stade de chaque client, déduit des faits : alerte enregistrée, paiement en attente, dates d'accès.
  const [{ data: demands }, { data: pending }] = await Promise.all([
    service.from("client_demands").select("*").order("created_at", { ascending: true }).limit(5000),
    service.from("subscription_payments").select("demand_id").in("status", ["pending", "a_verifier"]),
  ]);
  const pendingIds = new Set(((pending || []) as Row[]).map((p) => p.demand_id as string));
  const byPhone = new Map<string, Row>();
  for (const d of (demands || []) as Row[]) {
    const key = phoneKey(d.client_phone as string);
    if (key) byPhone.set(key, d);
  }

  const pinned = new Set(pins);
  let conversations = rows.map((c) => {
    const demand = c.phone ? byPhone.get(c.phone as string) : undefined;
    const stage: ClientStage = clientStage(demand, demand ? pendingIds.has(demand.id as string) : false);
    return {
      id: c.id,
      name: (c.name as string | null) || (demand?.client_name as string | null) || null,
      phone: c.phone ?? null,
      status: c.status,
      unread: c.unread_count ?? 0,
      assignedTo: c.assigned_to ?? null,
      assignedName: c.assigned_name ?? null,
      lastAt: c.last_message_at ?? null,
      preview: c.last_message_preview ?? null,
      pinned: pinned.has(c.id as string),
      stage,
    };
  });
  if (filter === "hot") {
    const rank = (s: ClientStage) => HOT_STAGES.indexOf(s);
    conversations = conversations.filter((c) => HOT_STAGES.includes(c.stage)).sort((a, b) => rank(a.stage) - rank(b.stage));
  } else if (filter !== "pinned") {
    // Mes épingles passent devant ; l'ordre par date est conservé dans chaque groupe.
    conversations = [...conversations.filter((c) => c.pinned), ...conversations.filter((c) => !c.pinned)];
  }

  return NextResponse.json({ me: { id: me.id, name: me.name, isOwner: me.isOwner }, counts, conversations, truncated: (data || []).length >= MAX_CONVERSATIONS });
}
