import { activateDemand } from "@/lib/activation";
import { publicBaseUrl } from "@/lib/client-access";
import { ATTEMPT_EXPIRY_MS, checkStatus, isOnlineReference, portalConfig, PortalUnavailableError, publicStatus, type PublicStatus } from "@/lib/mobile-money";
import type { createServiceClient } from "@/lib/supabase/server";
import { formatOnlinePaymentMessage, isWahaConfigured, sendWhatsAppMessage } from "@/lib/whatsapp";

// Confirmation d'un paiement Mobile Money en ligne. Une seule fonction, appelée par la page de
// retour de l'abonné, par la tâche de fond et par le bouton « Revérifier » de l'agent.
// SECURITY: le retour de l'abonné sur le site ne prouve rien. L'accès n'est ouvert que si le
// portail annonce un paiement terminé d'un montant au moins égal à celui de la formule, et une
// seule fois : la ligne est « réservée » par une mise à jour conditionnelle avant la livraison.

type Service = ReturnType<typeof createServiceClient>;
type Row = Record<string, unknown>;

export interface ConfirmResult {
  status: PublicStatus;
  /** Le portail n'a pas répondu : le paiement reste en attente, à revérifier plus tard. */
  portalDown?: boolean;
}

/** Statuts qu'une vérification peut encore faire évoluer. */
const OPEN = ["initiated", "a_verifier"];
const REOPENABLE = ["initiated", "a_verifier", "failed", "expired"];

async function notifyAgent(service: Service, payment: Row, demand: Row | null, kind: "paid" | "review", paidAmount: number | null): Promise<void> {
  if (!isWahaConfigured()) return;
  try {
    const { data: agent } = await service.from("profiles").select("whatsapp_phone").eq("id", payment.user_id as string).maybeSingle();
    const phone = (agent?.whatsapp_phone as string | null) || null;
    if (!phone) return;
    const client = demand ? `${(demand.client_name as string | null) || "Un abonné"} (${demand.client_phone as string})` : "Un abonné";
    await sendWhatsAppMessage(
      phone,
      formatOnlinePaymentMessage({
        kind,
        client,
        amount: payment.amount as number,
        paidAmount,
        days: payment.days as number,
        reference: payment.reference as string,
        link: `${publicBaseUrl()}/admin/paiements`,
      })
    );
  } catch (err) {
    console.error("Agent online payment notice failed:", err instanceof Error ? err.message : err);
  }
}

/**
 * Vérifie une référence sur le portail et, si elle est payée, ouvre l'accès de l'abonné une seule fois.
 * `force` (agent) : revérifie aussi une tentative déjà classée échouée ou expirée.
 * Renvoie null si la référence est inconnue.
 *
 * @example const result = await confirmPayment(service, "MICAS_1764410000000_A1B2C3D4E5F6")
 */
export async function confirmPayment(service: Service, reference: string, options: { force?: boolean; now?: Date } = {}): Promise<ConfirmResult | null> {
  if (!isOnlineReference(reference)) return null;
  const now = options.now ?? new Date();

  const { data } = await service.from("subscription_payments").select("*").eq("reference", reference).eq("provider", "portal").maybeSingle();
  const payment = data as Row | null;
  if (!payment) return null;

  const status = payment.status as string;
  if (status === "confirmed") return { status: "success" };
  // Sans demande de l'agent, une tentative close n'est plus interrogée.
  if (!(options.force ? REOPENABLE : ["initiated"]).includes(status)) return { status: publicStatus(status) };

  const expected = payment.amount as number;
  let check;
  try {
    check = await checkStatus(portalConfig(publicBaseUrl()), reference, expected);
  } catch (error) {
    // Portail injoignable ou bloqué : jamais un échec, on revérifiera.
    if (!(error instanceof PortalUnavailableError)) console.error("Payment check failed:", error instanceof Error ? error.message : error);
    return { status: publicStatus(status), portalDown: true };
  }

  const nowIso = now.toISOString();
  const trace = { verified_at: nowIso, raw: check.raw, paid_amount: check.paidAmount, transaction_id: check.transactionId, payment_system: check.paymentSystem };
  const paymentId = payment.id as string;

  if (check.outcome === "success") {
    // Réservation : seul l'appel qui fait passer la ligne à « confirmed » livre. La page de retour
    // et la tâche de fond peuvent vérifier en même temps sans double livraison.
    const { data: claimed } = await service
      .from("subscription_payments")
      .update({ ...trace, status: "confirmed", confirmed_at: nowIso })
      .eq("id", paymentId)
      .in("status", REOPENABLE)
      .select("id");
    if (!claimed?.length) return { status: "success" };

    const { data: demand } = await service.from("client_demands").select("*").eq("id", payment.demand_id as string).maybeSingle();
    const delivered = demand ? await activateDemand(service, demand as Row, payment.days as number, now) : null;
    if (!delivered?.ok) {
      // Payé mais accès non ouvert : on ne laisse pas la ligne « confirmed », l'agent est prévenu.
      console.error("Paid online but activation failed:", reference);
      await service.from("subscription_payments").update({ status: "a_verifier", confirmed_at: null }).eq("id", paymentId);
      await notifyAgent(service, payment, demand as Row | null, "review", check.paidAmount);
      return { status: "a_verifier" };
    }
    await notifyAgent(service, payment, demand as Row, "paid", check.paidAmount);
    return { status: "success" };
  }

  if (check.outcome === "a_verifier") {
    // Payé, mais moins que le prix de la formule : rien n'est livré, l'agent contrôle.
    const { data: flagged } = await service
      .from("subscription_payments")
      .update({ ...trace, status: "a_verifier" })
      .eq("id", paymentId)
      .in("status", ["initiated", "failed", "expired"])
      .select("id");
    if (flagged?.length) {
      const { data: demand } = await service.from("client_demands").select("client_name, client_phone").eq("id", payment.demand_id as string).maybeSingle();
      await notifyAgent(service, payment, demand as Row | null, "review", check.paidAmount);
    }
    return { status: "a_verifier" };
  }

  if (check.outcome === "failed") {
    await service.from("subscription_payments").update({ verified_at: nowIso, raw: check.raw, status: "failed" }).eq("id", paymentId).eq("status", "initiated");
    return { status: status === "initiated" ? "failed" : publicStatus(status) };
  }

  // Toujours en attente. Facture périmée depuis 30 minutes : dernière vérification faite, on clôt.
  const created = Date.parse(payment.created_at as string);
  if (status === "initiated" && Number.isFinite(created) && now.getTime() - created > ATTEMPT_EXPIRY_MS) {
    await service.from("subscription_payments").update({ verified_at: nowIso, raw: check.raw, status: "expired" }).eq("id", paymentId).eq("status", "initiated");
    return { status: "expired" };
  }
  await service.from("subscription_payments").update({ verified_at: nowIso }).eq("id", paymentId).in("status", OPEN);
  return { status: publicStatus(status) };
}

const SWEEP_LIMIT = 20;

/**
 * Tâche de fond : revérifie les paiements en ligne en cours. Elle ouvre l'accès de ceux qui ont
 * payé après avoir fermé la page, et clôt les tentatives abandonnées.
 * WHY: sans clé E-Billing, le site ne reçoit aucune notification : c'est le portail qui la reçoit.
 *
 * @example const stats = await sweepOnlinePayments(service) // { checked: 3, confirmed: 1, … }
 */
export async function sweepOnlinePayments(service: Service, now: Date = new Date()): Promise<Record<string, number | boolean>> {
  const stats: Record<string, number | boolean> = { checked: 0, success: 0, failed: 0, expired: 0, a_verifier: 0, pending: 0 };
  const { data, error } = await service
    .from("subscription_payments")
    .select("reference")
    .eq("provider", "portal")
    .eq("status", "initiated")
    .order("created_at", { ascending: true })
    .limit(SWEEP_LIMIT);
  // Colonne provider absente : le script SQL du paiement en ligne n'a pas été exécuté.
  if (error) return { ...stats, migrationNeeded: true };

  for (const row of (data || []) as Row[]) {
    const result = await confirmPayment(service, row.reference as string, { now });
    if (!result) continue;
    stats.checked = (stats.checked as number) + 1;
    stats[result.status] = ((stats[result.status] as number) || 0) + 1;
    // Portail injoignable : inutile d'enchaîner les autres appels (20 s d'attente chacun).
    if (result.portalDown) {
      stats.portalDown = true;
      break;
    }
  }
  return stats;
}
