import { NextResponse } from "next/server";
import { clientLink } from "@/lib/client-access";
import { inboxIdentity } from "@/lib/inbox-store";
import { RELANCE_MAX_RECIPIENTS, relancePauseMs, runRelance } from "@/lib/relance";
import { cleanUnpaidTemplate, fillUnpaidMessage, selectUnpaid, UNPAID_WINDOW_DAYS, type UnpaidRow } from "@/lib/relance-unpaid";
import { checkRateLimit } from "@/lib/request-limit";
import { createServiceClient } from "@/lib/supabase/server";
import { messagingChannel, sendWhatsAppMessage } from "@/lib/whatsapp";

// Relance des inscrits sans paiement (page Admin › Relance) : « list » montre qui recevrait le
// message, « send » l'envoie aux personnes cochées, avec leur prénom et le lien de leur espace.
// Sans WhatsApp, le message part en notification de l'application, sinon par e-mail.
// Mêmes garde-fous que la relance par numéros : compte principal seulement, 10 personnes par envoi,
// une pause entre chacune (20 s sur WhatsApp), arrêt au premier frein de WhatsApp, 3 envois par
// heure (compteur commun).

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const SENDS_PER_HOUR = 3;

export async function POST(request: Request) {
  const me = await inboxIdentity();
  if (!me || me.machine) return NextResponse.json({ error: "Non autorisé" }, { status: 401 });
  if (!me.isOwner) return NextResponse.json({ error: "Seul le compte principal peut envoyer une relance." }, { status: 403 });

  const body = ((await request.json().catch(() => null)) || {}) as Record<string, unknown>;
  const service = createServiceClient();
  const channel = messagingChannel();

  const since = new Date(Date.now() - UNPAID_WINDOW_DAYS * 86_400_000).toISOString();
  const { data: demands, error } = await service
    .from("client_demands")
    .select("id, client_name, client_phone, access_token, trial_ends_at, paid_until, created_at, is_active")
    .eq("user_id", me.id)
    .is("paid_until", null)
    .gte("created_at", since)
    .limit(500);
  if (error) return NextResponse.json({ error: "Lecture des inscrits impossible." }, { status: 500 });

  const rows = (demands ?? []) as unknown as UnpaidRow[];
  const ids = rows.map((r) => r.id);
  const { data: payments } = ids.length
    ? await service.from("subscription_payments").select("demand_id").in("demand_id", ids)
    : { data: [] };
  const attempted = new Set((payments ?? []).map((p) => String(p.demand_id)));
  const entries = selectUnpaid(rows.map((r) => ({ ...r, attempted: attempted.has(r.id) })));

  if (body.action !== "send") return NextResponse.json({ entries, channel });

  const template = cleanUnpaidTemplate(body.message);
  if (!template) return NextResponse.json({ entries, error: "Message vide, trop long ou sans {lien}." }, { status: 400 });

  const wanted = new Set(Array.isArray(body.ids) ? body.ids.map(String) : []);
  const recipients = entries.filter((e) => wanted.has(e.id));
  if (!recipients.length) return NextResponse.json({ entries, error: "Cochez au moins une personne." }, { status: 400 });
  if (recipients.length > RELANCE_MAX_RECIPIENTS) {
    return NextResponse.json({ entries, error: `${RELANCE_MAX_RECIPIENTS} personnes au plus par envoi.` }, { status: 400 });
  }
  const limit = checkRateLimit("relance-send", SENDS_PER_HOUR, 60 * 60_000);
  if (!limit.allowed) return NextResponse.json({ entries, error: `Trop d'envois : réessayez dans ${limit.retryAfterSeconds} s.` }, { status: 429 });

  const tokens = new Map(rows.map((r) => [r.id, r.access_token as string]));
  const messages = new Map(recipients.map((e) => [e.phone, fillUnpaidMessage(template, { name: e.name, link: clientLink(tokens.get(e.id) as string) })]));

  const results = await runRelance(
    recipients.map((e) => e.phone),
    (phone) => sendWhatsAppMessage(phone, messages.get(phone) as string, { author: { id: me.id, name: me.name }, emailFallback: true }),
    () => new Promise((resolve) => setTimeout(resolve, relancePauseMs(channel)))
  );
  const names = new Map(recipients.map((e) => [e.phone, e.name]));
  return NextResponse.json({ entries, results: results.map((r) => ({ ...r, name: names.get(r.phone) || "" })) });
}
