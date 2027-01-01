import { NextResponse } from "next/server";
import { inboxIdentity } from "@/lib/inbox-store";
import {
  cleanRelanceMessage,
  markClients,
  parseRelanceNumbers,
  RELANCE_MAX_RECIPIENTS,
  RELANCE_PAUSE_MS,
  relanceLookupVariants,
  runRelance,
} from "@/lib/relance";
import { checkRateLimit } from "@/lib/request-limit";
import { createServiceClient } from "@/lib/supabase/server";
import { messagingChannel, sendWhatsAppMessage } from "@/lib/whatsapp";

// Relance ponctuelle (page Admin › Relance) : « check » montre la liste telle qu'elle partirait,
// « send » envoie (10 personnes, 20 s entre chacune). Réservée au compte principal ; jamais à l'assistant connecté par clé.

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const SENDS_PER_HOUR = 3;

export async function POST(request: Request) {
  const me = await inboxIdentity();
  if (!me || me.machine) return NextResponse.json({ error: "Non autorisé" }, { status: 401 });
  if (!me.isOwner) return NextResponse.json({ error: "Seul le compte principal peut envoyer une relance." }, { status: 403 });

  // WHY: cette liste ne garde que des personnes NON inscrites ; sans WhatsApp, ni l'application ni
  // l'e-mail ne peuvent les joindre. Mieux vaut le dire que d'afficher dix échecs.
  if (messagingChannel() !== "whatsapp") {
    return NextResponse.json({ error: "WhatsApp n'est pas en service : les personnes non inscrites ne peuvent pas être jointes depuis cette page." }, { status: 409 });
  }

  const body = ((await request.json().catch(() => null)) || {}) as Record<string, unknown>;
  const send = body.action === "send";
  const parsed = parseRelanceNumbers(typeof body.numbers === "string" ? body.numbers : "");
  if (!parsed.length) return NextResponse.json({ error: "Collez au moins un numéro." }, { status: 400 });

  // Déjà inscrits : retirés de la relance, ils s'activent depuis Clients.
  const variants = Array.from(new Set(parsed.filter((e) => e.status === "send").flatMap((e) => relanceLookupVariants(e.phone))));
  const service = createServiceClient();
  const { data: rows, error } = variants.length
    ? await service.from("client_demands").select("client_phone").in("client_phone", variants)
    : { data: [], error: null };
  if (error) return NextResponse.json({ error: "Lecture des clients impossible." }, { status: 500 });
  const entries = markClients(parsed, new Set((rows ?? []).map((r) => String(r.client_phone ?? ""))));
  const recipients = entries.filter((e) => e.status === "send");

  if (recipients.length > RELANCE_MAX_RECIPIENTS) {
    return NextResponse.json({ entries, error: `${RELANCE_MAX_RECIPIENTS} destinataires au plus par envoi.` }, { status: 400 });
  }
  if (!send) return NextResponse.json({ entries });

  const message = cleanRelanceMessage(body.message);
  if (!message) return NextResponse.json({ entries, error: "Message vide ou trop long." }, { status: 400 });
  if (!recipients.length) return NextResponse.json({ entries, error: "Personne à relancer dans cette liste." }, { status: 400 });
  const limit = checkRateLimit("relance-send", SENDS_PER_HOUR, 60 * 60_000);
  if (!limit.allowed) return NextResponse.json({ entries, error: `Trop d'envois : réessayez dans ${limit.retryAfterSeconds} s.` }, { status: 429 });

  // L'envoi essaie aussi l'ancienne numérotation si WhatsApp ne connaît pas le numéro ; la
  // relance s'arrête au premier frein de WhatsApp.
  const results = await runRelance(
    recipients.map((e) => e.phone),
    (phone) => sendWhatsAppMessage(phone, message, { author: { id: me.id, name: me.name } }),
    () => new Promise((resolve) => setTimeout(resolve, RELANCE_PAUSE_MS))
  );
  return NextResponse.json({ entries, results });
}
