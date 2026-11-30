import { NextResponse } from "next/server";
import { clientLink, publicBaseUrl } from "@/lib/client-access";
import { clientStage, MAX_PINS, pinsKey, sanitizePins } from "@/lib/inbox";
import { heldByOther } from "@/lib/inbox-agent";
import { backfillConversation, botPaused, findDemand, inboxIdentity, INBOX_MISSING, isMissingTable } from "@/lib/inbox-store";
import { ownerUserId } from "@/lib/owner";
import { neverActivated, subscriptionState, SUBSCRIPTION_PLANS } from "@/lib/subscription";
import { createServiceClient } from "@/lib/supabase/server";

// Une conversation : son fil, le client (alerte, abonnement) et les actions de suivi.
// GET  /api/inbox/<id>[?sync=1]  — sync=1 : reprise d'historique chez WAHA (une fois par session).
// PATCH /api/inbox/<id> { action } — assign, release, close, reopen, note, pin, unpin, bot_pause, bot_resume.

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_MESSAGES = 400;
type Row = Record<string, unknown>;

export async function GET(request: Request, props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const me = await inboxIdentity();
  if (!me) return NextResponse.json({ error: "Non autorisé" }, { status: 401 });
  const service = createServiceClient();

  const first = await service.from("wa_conversations").select("*").eq("id", id).maybeSingle();
  if (first.error) return NextResponse.json({ error: isMissingTable(first.error) ? INBOX_MISSING : "Conversation illisible" }, { status: isMissingTable(first.error) ? 409 : 500 });
  if (!first.data) return NextResponse.json({ error: "Conversation introuvable" }, { status: 404 });
  let conv = first.data as Row;

  let synced: number | null = null;
  if (new URL(request.url).searchParams.get("sync") === "1") {
    synced = await backfillConversation(service, conv);
    if (synced) conv = ((await service.from("wa_conversations").select("*").eq("id", id).maybeSingle()).data as Row | null) ?? conv;
  }

  // Les plus récents, remis dans l'ordre du fil.
  const { data: recent } = await service.from("wa_messages").select("*").eq("conversation_id", id).order("sent_at", { ascending: false }).limit(MAX_MESSAGES);
  const messages = ((recent || []) as Row[]).reverse().map((m) => ({
    id: m.id,
    fromMe: m.from_me === true,
    type: m.type,
    text: m.text ?? null,
    mediaKind: m.media_kind ?? null,
    // Média reçu : relayé par une route authentifiée ; média envoyé par l'équipe : lien public.
    mediaUrl: m.media_path ? `/api/inbox/media/${encodeURIComponent(m.id as string)}` : (m.media_url ?? null),
    filename: m.filename ?? null,
    senderName: m.sender_name ?? null,
    sentBy: m.sent_by ?? null,
    automated: m.automated === true,
    sentAt: m.sent_at,
    status: m.status ?? null,
    quoted: ((m.context as { quoted?: string } | null) || {}).quoted ?? null,
  }));

  const demand = await findDemand(service, conv);
  let client = null;
  if (demand) {
    const { data: pending } = await service.from("subscription_payments").select("id, amount, days, reference, status, created_at").eq("demand_id", demand.id as string).in("status", ["pending", "a_verifier"]).order("created_at", { ascending: false }).limit(1);
    const state = subscriptionState(demand);
    const { count: sends } = await service.from("client_demand_sends").select("id", { count: "exact", head: true }).eq("demand_id", demand.id as string);
    client = {
      demandId: demand.id,
      name: demand.client_name ?? null,
      active: demand.is_active !== false,
      stage: clientStage(demand, !!pending?.length),
      subscription: { status: state.status, endsAt: state.endsAt, unlimited: state.unlimited === true, neverActivated: neverActivated(demand) },
      pendingPayment: pending?.[0] ?? null,
      criteria: {
        typeOffre: demand.filter_type_offre ?? [],
        typeBien: demand.filter_type_bien ?? [],
        prixMin: demand.filter_prix_min ?? null,
        prixMax: demand.filter_prix_max ?? null,
        chambresMin: demand.filter_nb_chambres_min ?? null,
        quartiers: demand.filter_quartiers ?? [],
        ville: demand.filter_ville ?? null,
        exigences: demand.exigences ?? null,
      },
      sends: sends ?? 0,
      spaceLink: typeof demand.access_token === "string" && demand.access_token ? clientLink(demand.access_token) : null,
    };
  }

  const { data: pinRow } = await service.from("wa_settings").select("value").eq("key", pinsKey(me.id)).maybeSingle();
  const owner = await ownerUserId();
  const base = publicBaseUrl();
  return NextResponse.json({
    conversation: {
      id: conv.id,
      chatId: conv.chat_id,
      name: (conv.name as string | null) || (demand?.client_name as string | null) || null,
      phone: conv.phone ?? null,
      status: conv.status,
      unread: conv.unread_count ?? 0,
      assignedTo: conv.assigned_to ?? null,
      assignedName: conv.assigned_name ?? null,
      note: conv.note ?? null,
      botPaused: botPaused(conv),
      pinned: sanitizePins(pinRow?.value).includes(id),
    },
    messages,
    client,
    plans: SUBSCRIPTION_PLANS,
    links: [
      ...(client?.spaceLink ? [{ label: "Espace personnel du client", url: client.spaceLink }] : []),
      ...(owner && base ? [{ label: "Créer une alerte (inscription)", url: `${base}/demande/${owner}` }] : []),
      ...(base ? [{ label: "Site Mi Casa Gabon", url: base }] : []),
    ],
    synced,
  });
}

export async function PATCH(request: Request, props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const me = await inboxIdentity();
  if (!me) return NextResponse.json({ error: "Non autorisé" }, { status: 401 });
  const body = ((await request.json().catch(() => null)) || {}) as Row;
  const service = createServiceClient();
  const now = new Date().toISOString();

  if (body.action === "pin" || body.action === "unpin") {
    const { data: row } = await service.from("wa_settings").select("value").eq("key", pinsKey(me.id)).maybeSingle();
    const current = sanitizePins(row?.value).filter((p) => p !== id);
    if (body.action === "pin" && current.length >= MAX_PINS) return NextResponse.json({ error: `${MAX_PINS} épingles au plus : retirez-en une.` }, { status: 409 });
    const value = sanitizePins(body.action === "pin" ? [id, ...current] : current);
    const { error } = await service.from("wa_settings").upsert({ key: pinsKey(me.id), value, updated_at: now }, { onConflict: "key" });
    if (error) return NextResponse.json({ error: "Épingle non enregistrée" }, { status: 500 });
    return NextResponse.json({ success: true, pinned: body.action === "pin" });
  }

  // L'assistant ne prend, ne libère ni ne ferme une conversation suivie par un membre de l'équipe.
  // Il peut toujours y laisser une note (un brouillon de réponse, par exemple).
  if (me.machine && body.action !== "note") {
    const { data: held } = await service.from("wa_conversations").select("assigned_to").eq("id", id).maybeSingle();
    if (held && heldByOther(held)) return NextResponse.json({ error: "Conversation suivie par un membre de l'équipe : seule la note est permise." }, { status: 403 });
  }

  const patch: Row = { updated_at: now };
  switch (body.action) {
    case "assign":
      Object.assign(patch, { assigned_to: me.id, assigned_name: me.name, assigned_at: now });
      break;
    case "release":
      Object.assign(patch, { assigned_to: null, assigned_name: null, assigned_at: null });
      break;
    case "close":
      Object.assign(patch, { status: "closed", unread_count: 0, closed_at: now });
      break;
    case "reopen":
      Object.assign(patch, { status: "open", closed_at: null });
      break;
    case "note":
      patch.note = typeof body.note === "string" && body.note.trim() ? body.note.trim().slice(0, 2000) : null;
      break;
    case "bot_pause":
      patch.bot_paused_until = "2099-01-01T00:00:00.000Z";
      break;
    case "bot_resume":
      patch.bot_paused_until = null;
      break;
    default:
      return NextResponse.json({ error: "Action invalide" }, { status: 400 });
  }
  const { data, error } = await service.from("wa_conversations").update(patch).eq("id", id).select("id").maybeSingle();
  if (error) return NextResponse.json({ error: isMissingTable(error) ? INBOX_MISSING : "Enregistrement impossible" }, { status: 500 });
  if (!data) return NextResponse.json({ error: "Conversation introuvable" }, { status: 404 });
  return NextResponse.json({ success: true });
}
