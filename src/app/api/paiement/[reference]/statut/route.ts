import { NextResponse } from "next/server";
import { isOnlineReference, publicStatus } from "@/lib/mobile-money";
import { confirmPayment } from "@/lib/payment-confirm";
import { checkRateLimit, getClientIp } from "@/lib/request-limit";
import { createServiceClient } from "@/lib/supabase/server";

// Statut d'un paiement en ligne pour la page de retour de l'abonné (interrogée toutes les 3 s).
// Route PUBLIQUE : la référence, imprévisible, fait office de clé. Elle ne renvoie qu'un mot
// (pending, success, failed, expired, a_verifier), aucune donnée de l'abonné.

export const dynamic = "force-dynamic";

/**
 * Le portail n'est interrogé qu'une fois toutes les 15 secondes par référence.
 * WHY: le portail a un anti-robot ; 12 appels par minute et par abonné en attente (toutes les
 * 5 secondes) risquaient de faire bloquer l'adresse du serveur. La page continue d'interroger
 * le site toutes les 3 secondes, qui répond entre-temps avec le dernier statut connu.
 */
const CHECK_EVERY_MS = 15_000;
const lastCheck = new Map<string, number>();

export async function GET(request: Request, props: { params: Promise<{ reference: string }> }) {
  const { reference } = await props.params;
  if (!isOnlineReference(reference)) return NextResponse.json({ error: "Référence inconnue" }, { status: 404 });

  const ip = checkRateLimit(`paystatus:${getClientIp(request)}`, 240, 10 * 60_000);
  if (!ip.allowed) return NextResponse.json({ error: "Trop de requêtes" }, { status: 429 });

  const service = createServiceClient();
  const now = Date.now();
  if (now - (lastCheck.get(reference) ?? 0) >= CHECK_EVERY_MS) {
    lastCheck.set(reference, now);
    if (lastCheck.size > 2_000) lastCheck.clear();
    const result = await confirmPayment(service, reference);
    if (!result) return NextResponse.json({ error: "Référence inconnue" }, { status: 404 });
    return NextResponse.json({ status: result.status });
  }

  // Entre deux vérifications : dernier statut connu, sans appel au portail.
  const { data } = await service.from("subscription_payments").select("status").eq("reference", reference).eq("provider", "portal").maybeSingle();
  if (!data) return NextResponse.json({ error: "Référence inconnue" }, { status: 404 });
  return NextResponse.json({ status: publicStatus(data.status as string) });
}
