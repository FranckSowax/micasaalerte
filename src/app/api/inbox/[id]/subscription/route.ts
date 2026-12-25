import { NextResponse } from "next/server";
import { clientLink, generateAccessToken } from "@/lib/client-access";
import { findDemand, inboxIdentity, machineSendRefusal } from "@/lib/inbox-store";
import { formatDeadline, neverActivated, planOffer, subscriptionState, SUBSCRIPTION_PLANS } from "@/lib/subscription";
import { createServiceClient } from "@/lib/supabase/server";
import { formatAccessEndedMessage, sendWhatsAppMessage } from "@/lib/whatsapp";

// Abonnement depuis la conversation : envoie au client le lien de son espace, où il active ou
// renouvelle son accès par Mobile Money. L'activation manuelle et la validation d'un paiement
// déclaré restent sur la route existante /api/demands/<id>/subscription.
// POST /api/inbox/<id>/subscription

export const dynamic = "force-dynamic";

type Row = Record<string, unknown>;

export async function POST(_request: Request, props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const me = await inboxIdentity();
  if (!me) return NextResponse.json({ error: "Non autorisé" }, { status: 401 });
  const service = createServiceClient();
  const { data: conv } = await service.from("wa_conversations").select("*").eq("id", id).maybeSingle();
  if (!conv) return NextResponse.json({ error: "Conversation introuvable" }, { status: 404 });
  const refusal = machineSendRefusal(me, conv as Row);
  if (refusal) return NextResponse.json({ error: refusal.error }, { status: refusal.status });
  const demand = await findDemand(service, conv as Row);
  if (!demand) return NextResponse.json({ error: "Ce contact n'a pas encore d'alerte : envoyez-lui d'abord le lien d'inscription." }, { status: 409 });

  let token = typeof demand.access_token === "string" && demand.access_token ? demand.access_token : null;
  if (!token) {
    token = generateAccessToken();
    const { error } = await service.from("client_demands").update({ access_token: token }).eq("id", demand.id as string);
    if (error) return NextResponse.json({ error: "Lien de l'espace indisponible : relancez supabase_schema.sql dans Supabase." }, { status: 500 });
  }
  const link = clientLink(token);
  const name = (demand.client_name as string | null) ?? null;
  const state = subscriptionState(demand);
  const text =
    state.status === "expired"
      ? formatAccessEndedMessage({ name, trial: false, link, offers: SUBSCRIPTION_PLANS.map(planOffer), neverActive: neverActivated(demand) })
      : [
          "*Mi Casa Gabon*",
          "",
          name ? `Bonjour ${name},` : "Bonjour,",
          state.endsAt ? `Votre accès est actif jusqu'au ${formatDeadline(state.endsAt)}.` : "Votre accès est actif.",
          "Pour le prolonger :",
          ...SUBSCRIPTION_PLANS.map((p) => `• ${planOffer(p)}`),
          "",
          "Depuis votre espace :",
          link,
        ].join("\n");

  const result = await sendWhatsAppMessage(conv.chat_id as string, text, { author: { id: me.id, name: me.name }, inboxReply: true });
  if (!result.success) return NextResponse.json({ error: `Envoi impossible : ${result.error || "erreur inconnue"}` }, { status: 502 });
  return NextResponse.json({ success: true });
}
