import { NextResponse } from "next/server";
import { confirmPayment } from "@/lib/payment-confirm";
import { createClient, createServiceClient } from "@/lib/supabase/server";

// Bouton « Revérifier » de l'écran Paiements : l'agent relance la vérification d'un paiement en
// ligne sur le portail (paiement « à contrôler », ou tentative close que l'abonné dit avoir payée).

export const dynamic = "force-dynamic";

export async function POST(_request: Request, props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Non autorisé" }, { status: 401 });

  // SECURITY: lecture avec la session de l'agent (RLS + user_id) avant d'agir avec la clé service.
  const { data: payment } = await supabase.from("subscription_payments").select("reference, provider").eq("id", id).eq("user_id", user.id).maybeSingle();
  if (!payment || payment.provider !== "portal" || !payment.reference) return NextResponse.json({ error: "Paiement en ligne introuvable" }, { status: 404 });

  const result = await confirmPayment(createServiceClient(), payment.reference as string, { force: true });
  if (!result) return NextResponse.json({ error: "Paiement en ligne introuvable" }, { status: 404 });
  return NextResponse.json({ success: true, status: result.status, portalDown: result.portalDown === true });
}
