import { NextResponse } from "next/server";
import { z } from "zod";
import { authorizeClient, withDeviceCookie } from "@/lib/client-auth";
import { publicBaseUrl } from "@/lib/client-access";
import { createBill, MAX_AMOUNT, MIN_AMOUNT, newReference, portalConfig, PortalUnavailableError, REUSE_WINDOW_MS } from "@/lib/mobile-money";
import { checkRateLimit } from "@/lib/request-limit";
import { findPlan, PLAN_IDS } from "@/lib/subscription";

// L'abonné lance un paiement Mobile Money en ligne (Airtel Money, Moov Money) pour une formule.
// Le serveur calcule le montant, enregistre la tentative, l'inscrit sur le portail et crée la
// facture ; le navigateur est ensuite envoyé vers la page de paiement E-Billing.
// SECURITY: le montant vient de la formule, jamais du navigateur. Rien n'est activé ici.

export const dynamic = "force-dynamic";

const PER_LINK = 8; // lancements par heure et par abonné
const HOUR_MS = 60 * 60_000;
const UNAVAILABLE = "Paiement Mobile Money momentanément indisponible. Réessayez dans un instant.";

const PaySchema = z.object({ plan: z.enum(PLAN_IDS).default("day") });

export async function POST(request: Request, props: { params: Promise<{ token: string }> }) {
  const params = await props.params;
  const auth = await authorizeClient(request, params.token);
  if (auth.error) return auth.error;
  const { supabase, demand, newDeviceId } = auth;
  const reply = (body: Record<string, unknown>, status = 200) => withDeviceCookie(NextResponse.json(body, { status }), newDeviceId);

  const parsed = PaySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return reply({ error: "Formule invalide" }, 400);
  const plan = findPlan(parsed.data.plan);
  if (plan.price < MIN_AMOUNT || plan.price > MAX_AMOUNT) return reply({ error: UNAVAILABLE }, 503);

  const demandId = demand.id as string;
  const now = new Date();

  // Double clic : une tentative récente du même montant, dont la facture existe déjà, est réutilisée.
  const { data: recent, error: readError } = await supabase
    .from("subscription_payments")
    .select("reference, bill_id, created_at")
    .eq("demand_id", demandId)
    .eq("provider", "portal")
    .eq("status", "initiated")
    .eq("amount", plan.price)
    .gte("created_at", new Date(now.getTime() - REUSE_WINDOW_MS).toISOString())
    .not("bill_id", "is", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (readError) {
    // Colonnes du paiement en ligne absentes : le script SQL n'a pas été exécuté.
    console.error("Online payment unavailable (migration?):", readError.message);
    return reply({ error: UNAVAILABLE }, 503);
  }
  if (recent?.reference) return reply({ success: true, redirect: `/paiement/${recent.reference}/portail` });

  const limit = checkRateLimit(`pay:${demandId}`, PER_LINK, HOUR_MS);
  if (!limit.allowed) return reply({ error: "Trop de tentatives de paiement. Réessayez plus tard." }, 429);

  // La tentative est enregistrée avant tout appel au portail.
  const reference = newReference(now);
  const { data: created, error: insertError } = await supabase
    .from("subscription_payments")
    .insert({
      demand_id: demandId,
      user_id: demand.user_id as string,
      amount: plan.price,
      days: plan.days,
      plan: plan.id,
      reference,
      provider: "portal",
      status: "initiated",
    })
    .select("id")
    .single();
  if (insertError || !created) {
    console.error("Online payment insert failed:", insertError?.message);
    return reply({ error: UNAVAILABLE }, 503);
  }

  try {
    const bill = await createBill(portalConfig(publicBaseUrl()), {
      reference,
      amount: plan.price,
      phone: demand.client_phone as string,
      name: demand.client_name as string | null,
      description: `Mi Casa Gabon - ${plan.label}`,
      userId: demandId,
    });
    const { error: saveError } = await supabase.from("subscription_payments").update({ bill_id: bill.billId, post_url: bill.postUrl }).eq("id", created.id);
    if (saveError) throw new Error(saveError.message);
  } catch (error) {
    // Facture non créée : la tentative est close, l'abonné peut relancer (nouvelle référence).
    console.error("Online payment start failed:", error instanceof PortalUnavailableError ? `portail : ${error.message}` : error instanceof Error ? error.message : error);
    await supabase.from("subscription_payments").update({ status: "failed" }).eq("id", created.id);
    return reply({ error: UNAVAILABLE }, 503);
  }

  return reply({ success: true, redirect: `/paiement/${reference}/portail` });
}
