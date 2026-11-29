import { publicBaseUrl } from "@/lib/client-access";
import { isOnlineReference, returnUrl } from "@/lib/mobile-money";
import { createServiceClient } from "@/lib/supabase/server";

// Page de redirection vers E-Billing : elle poste la facture déjà créée (bill_id) vers post_url.
// WHY: relue en base à chaque ouverture, l'abonné peut rouvrir son paiement sans qu'une seconde
// facture soit créée. La référence, imprévisible, fait office de clé d'accès.

export const dynamic = "force-dynamic";

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);

function page(body: string, status = 200): Response {
  const html = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Paiement Mobile Money · Mi Casa Gabon</title><style>body{font-family:system-ui,sans-serif;background:#FAF8F5;color:#2D2420;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;padding:24px;text-align:center}main{max-width:420px}button,a.btn{display:inline-block;margin-top:16px;padding:14px 24px;border-radius:999px;border:0;background:#4A6741;color:#FAF8F5;font-size:16px;font-weight:700;text-decoration:none;cursor:pointer}</style></head><body><main>${body}</main></body></html>`;
  return new Response(html, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

export async function GET(_request: Request, props: { params: Promise<{ reference: string }> }) {
  const { reference } = await props.params;
  if (!isOnlineReference(reference)) return page("<h1>Lien de paiement invalide</h1>", 404);

  const { data } = await createServiceClient()
    .from("subscription_payments")
    .select("status, bill_id, post_url")
    .eq("reference", reference)
    .eq("provider", "portal")
    .maybeSingle();
  if (!data) return page("<h1>Lien de paiement invalide</h1>", 404);

  const back = returnUrl({ site: publicBaseUrl() }, reference);
  const postUrl = typeof data.post_url === "string" ? data.post_url : "";
  if (data.status !== "initiated" || !data.bill_id || !/^https:\/\//i.test(postUrl)) {
    // Paiement déjà traité ou clos : la page de vérification dit où il en est.
    return page(`<h1>Ce paiement n'est plus en cours</h1><a class="btn" href="${escapeHtml(back)}">Voir où il en est</a>`);
  }

  return page(
    `<form id="f" method="post" action="${escapeHtml(postUrl)}">` +
      `<input type="hidden" name="invoice_number" value="${escapeHtml(String(data.bill_id))}">` +
      `<input type="hidden" name="eb_callbackurl" value="${escapeHtml(back)}">` +
      `<h1>Redirection vers le paiement Mobile Money…</h1><p>Airtel Money ou Moov Money, sur la page sécurisée E-Billing.</p>` +
      `<button type="submit">Continuer</button></form>` +
      `<script>document.getElementById("f").submit()</script>`
  );
}
