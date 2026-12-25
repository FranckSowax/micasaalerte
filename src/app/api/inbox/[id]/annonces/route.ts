import { NextResponse } from "next/server";
import { isExpired } from "@/lib/annonce-lifetime";
import { clientLink, generateAccessToken, publicBaseUrl } from "@/lib/client-access";
import { formatAnnonceCard, formatSelectionRecap, type CardSource } from "@/lib/inbox";
import { findDemand, inboxIdentity, machineSendRefusal } from "@/lib/inbox-store";
import { matchDemand } from "@/lib/matching";
import { ownerUserId } from "@/lib/owner";
import { recordSelection } from "@/lib/selection";
import { planOffer, subscriptionState, SUBSCRIPTION_PLANS } from "@/lib/subscription";
import { createServiceClient } from "@/lib/supabase/server";
import { sendWhatsAppMessage } from "@/lib/whatsapp";
import type { Annonce, ClientDemand } from "@/types/database";

// Annonces envoyées dans une conversation (l'équivalent du « panier » : ici, le produit est l'annonce).
// GET  /api/inbox/<id>/annonces?q=…  — annonces en cours, classées selon les critères du client.
// POST /api/inbox/<id>/annonces { annonceIds, withContact, intro? } — une fiche par annonce, puis
//      un récapitulatif avec le lien de l'espace du client. Résultat détaillé, message par message.

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const RECENT = 250;
const SHOWN = 40;
const MAX_SELECTION = 8;
// WHY: une rafale d'envois se fait limiter par WhatsApp, et le client reçoit un fil illisible.
const PAUSE_MS = 1500;

type Row = Record<string, unknown>;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function firstImage(annonce: Row): string | null {
  const images = Array.isArray(annonce.raw_images) ? (annonce.raw_images as unknown[]) : [];
  return (images.find((u) => typeof u === "string" && u.startsWith("https://")) as string | undefined) ?? null;
}

async function load(id: string) {
  const me = await inboxIdentity();
  if (!me) return { error: NextResponse.json({ error: "Non autorisé" }, { status: 401 }) };
  const service = createServiceClient();
  const { data: conv } = await service.from("wa_conversations").select("*").eq("id", id).maybeSingle();
  if (!conv) return { error: NextResponse.json({ error: "Conversation introuvable" }, { status: 404 }) };
  const demand = await findDemand(service, conv as Row);
  const ownerId = (demand?.user_id as string | undefined) ?? (await ownerUserId());
  return { me, service, conv: conv as Row, demand, ownerId };
}

export async function GET(request: Request, props: { params: Promise<{ id: string }> }) {
  const ctx = await load((await props.params).id);
  if (ctx.error) return ctx.error;
  const { service, demand, ownerId } = ctx;
  if (!ownerId) return NextResponse.json({ annonces: [] });
  const q = (new URL(request.url).searchParams.get("q") || "").trim().toLowerCase().slice(0, 60);

  const [{ data: rows }, { data: sends }] = await Promise.all([
    service.from("annonces").select("*").eq("user_id", ownerId).eq("ai_is_real_estate", true).neq("status", "archived").order("created_at", { ascending: false }).limit(RECENT),
    demand ? service.from("client_demand_sends").select("annonce_id").eq("demand_id", demand.id as string) : Promise.resolve({ data: [] as Row[] }),
  ]);
  const already = new Set(((sends || []) as Row[]).map((s) => s.annonce_id as string));
  const now = new Date();
  const items = ((rows || []) as unknown as Annonce[])
    .filter((a) => !isExpired(a, now))
    .filter((a) => !q || `${a.quartier || ""} ${a.ville || ""} ${a.type_bien || ""} ${a.type_offre || ""} ${a.ai_summary || ""}`.toLowerCase().includes(q))
    .map((a) => {
      const match = demand ? matchDemand(a, demand as unknown as ClientDemand) : null;
      return {
        id: a.id,
        typeOffre: a.type_offre,
        typeBien: a.type_bien,
        // Prix inconnu : null, affiché « à confirmer » — jamais 0.
        prix: a.prix ?? null,
        devise: a.devise,
        quartier: a.quartier,
        ville: a.ville,
        chambres: a.nb_chambres ?? null,
        image: firstImage(a as unknown as Row),
        publishedAt: a.fb_posted_at ?? a.created_at,
        score: match ? Math.round(match.score) : null,
        eligible: match ? match.eligible : null,
        alreadySent: already.has(a.id),
      };
    })
    .sort((x, y) => (y.score ?? -1) - (x.score ?? -1))
    .slice(0, SHOWN);
  return NextResponse.json({ annonces: items, hasDemand: !!demand, accessActive: demand ? subscriptionState(demand).status !== "expired" : false });
}

export async function POST(request: Request, props: { params: Promise<{ id: string }> }) {
  const ctx = await load((await props.params).id);
  if (ctx.error) return ctx.error;
  const { me, service, conv, demand, ownerId } = ctx;
  const refusal = machineSendRefusal(me, conv);
  if (refusal) return NextResponse.json({ error: refusal.error }, { status: refusal.status });
  const body = ((await request.json().catch(() => null)) || {}) as Row;
  const ids = Array.isArray(body.annonceIds) ? Array.from(new Set(body.annonceIds.filter((v): v is string => typeof v === "string"))) : [];
  if (!ids.length) return NextResponse.json({ error: "Choisissez au moins une annonce." }, { status: 400 });
  if (ids.length > MAX_SELECTION) return NextResponse.json({ error: `${MAX_SELECTION} annonces au plus par envoi.` }, { status: 400 });
  if (!ownerId) return NextResponse.json({ error: "Compte principal introuvable." }, { status: 500 });
  // SECURITY: l'assistant ne choisit pas de donner le contact de l'annonceur — il part seulement si l'accès du client est actif.
  const withContact = me.machine ? !!demand && subscriptionState(demand).status !== "expired" : body.withContact === true;
  const intro = typeof body.intro === "string" ? body.intro.trim().slice(0, 600) : "";

  const { data: rows } = await service.from("annonces").select("*").eq("user_id", ownerId).in("id", ids);
  const byId = new Map(((rows || []) as Row[]).map((a) => [a.id as string, a]));
  const annonces = ids.map((id) => byId.get(id)).filter((a): a is Row => !!a);
  if (!annonces.length) return NextResponse.json({ error: "Annonces introuvables." }, { status: 404 });

  // Lien du récapitulatif : l'espace du client s'il a une alerte, sinon la page d'inscription.
  let link: string | null = null;
  if (demand) {
    let token = typeof demand.access_token === "string" && demand.access_token ? demand.access_token : null;
    if (!token) {
      token = generateAccessToken();
      const { error } = await service.from("client_demands").update({ access_token: token }).eq("id", demand.id as string);
      if (error) token = null;
    }
    link = token ? clientLink(token) : null;
  } else {
    const base = publicBaseUrl();
    link = base ? `${base}/demande/${ownerId}` : null;
  }

  const author = { id: me.id, name: me.name };
  const chatId = conv.chat_id as string;
  const steps: { label: string; ok: boolean; error?: string; warning?: string }[] = [];
  const delivered: Row[] = [];

  if (intro) {
    const r = await sendWhatsAppMessage(chatId, intro, { author, inboxReply: true });
    steps.push({ label: "Mot d'accueil", ok: r.success, error: r.error });
    await pause(PAUSE_MS);
  }
  for (let i = 0; i < annonces.length; i++) {
    const a = annonces[i];
    const text = formatAnnonceCard(a as unknown as CardSource, { index: i + 1, total: annonces.length, withContact });
    const r = await sendWhatsAppMessage(chatId, text, { image: firstImage(a), author, inboxReply: true });
    steps.push({ label: `Annonce ${i + 1}`, ok: r.success, error: r.error, warning: r.imageError ? "photo refusée, texte parti seul" : undefined });
    if (r.success) delivered.push(a);
    await pause(PAUSE_MS);
  }
  if (delivered.length) {
    const recap = formatSelectionRecap({ count: delivered.length, link, withContact, hasSpace: !!demand, offers: SUBSCRIPTION_PLANS.map(planOffer) });
    const r = await sendWhatsAppMessage(chatId, recap, { author, inboxReply: true });
    steps.push({ label: "Récapitulatif", ok: r.success, error: r.error });
  }

  // Les annonces parties rejoignent l'espace du client (sans doublon) : il les y retrouve avec leurs photos.
  let added = 0;
  if (demand && delivered.length) {
    const { data: sends } = await service.from("client_demand_sends").select("annonce_id").eq("demand_id", demand.id as string).in("annonce_id", delivered.map((a) => a.id as string));
    const known = new Set(((sends || []) as Row[]).map((s) => s.annonce_id as string));
    added = await recordSelection(service, demand as unknown as ClientDemand, delivered.filter((a) => !known.has(a.id as string)) as unknown as Annonce[], "messagerie");
  }

  const sent = steps.filter((s) => s.ok).length;
  return NextResponse.json({ success: sent === steps.length, sent, total: steps.length, steps, addedToSpace: added });
}
