import { NextResponse } from "next/server";
import { z } from "zod";
import { authorizeClient, withDeviceCookie } from "@/lib/client-auth";
import { clientLink } from "@/lib/client-access";
import { pushConfig, pushToDemand, webPushSender } from "@/lib/push";
import { isAllowedPushEndpoint, welcomeNotification } from "@/lib/push-payload";
import { checkRateLimit } from "@/lib/request-limit";

// Notifications de l'application, depuis l'espace client :
// GET    → les notifications sont-elles disponibles, clé publique, appareil déjà abonné ?
// POST   → enregistre l'abonnement de cet appareil et envoie une notification de confirmation ;
// DELETE → retire l'abonnement de cet appareil (les alertes repartent par WhatsApp).
// SECURITY: même contrôle que le reste de l'espace (jeton + appareil). L'adresse d'abonnement
// doit appartenir à un service de notification connu : le serveur ne poste jamais ailleurs.

export const dynamic = "force-dynamic";

const MAX_DEVICES = 3; // abonnements gardés par abonné : les plus anciens sont retirés
const PER_HOUR = 10;
const HOUR_MS = 60 * 60_000;

const SubscribeSchema = z.object({
  endpoint: z.string().url().max(1000).refine(isAllowedPushEndpoint, "Service de notification inconnu"),
  keys: z.object({ p256dh: z.string().min(20).max(300), auth: z.string().min(8).max(100) }),
});
const UnsubscribeSchema = z.object({ endpoint: z.string().url().max(1000) });

type Props = { params: Promise<{ token: string }> };

export async function GET(request: Request, props: Props) {
  const { token } = await props.params;
  const auth = await authorizeClient(request, token);
  if (auth.error) return auth.error;
  const config = pushConfig();
  if (!config) return withDeviceCookie(NextResponse.json({ enabled: false }), auth.newDeviceId);

  const { data, error } = await auth.supabase.from("push_subscriptions").select("endpoint").eq("demand_id", auth.demand.id as string);
  // Table absente : le script SQL n'a pas été exécuté, la fonction reste masquée.
  if (error) return withDeviceCookie(NextResponse.json({ enabled: false }), auth.newDeviceId);
  return withDeviceCookie(
    NextResponse.json({ enabled: true, publicKey: config.publicKey, endpoints: (data || []).map((row) => row.endpoint as string) }),
    auth.newDeviceId
  );
}

export async function POST(request: Request, props: Props) {
  const { token } = await props.params;
  const auth = await authorizeClient(request, token);
  if (auth.error) return auth.error;
  const { supabase, demand, newDeviceId } = auth;
  const reply = (body: Record<string, unknown>, status = 200) => withDeviceCookie(NextResponse.json(body, { status }), newDeviceId);

  const config = pushConfig();
  if (!config) return reply({ error: "Notifications indisponibles" }, 503);
  const parsed = SubscribeSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return reply({ error: "Abonnement invalide" }, 400);
  const demandId = demand.id as string;
  if (!checkRateLimit(`push:${demandId}`, PER_HOUR, HOUR_MS).allowed) return reply({ error: "Trop de tentatives. Réessayez plus tard." }, 429);

  const { endpoint, keys } = parsed.data;
  const { error } = await supabase.from("push_subscriptions").upsert(
    {
      demand_id: demandId,
      endpoint,
      p256dh: keys.p256dh,
      auth: keys.auth,
      user_agent: (request.headers.get("user-agent") || "").slice(0, 300) || null,
      failures: 0,
    },
    { onConflict: "endpoint" }
  );
  if (error) {
    console.error("Push subscribe failed:", error.message);
    return reply({ error: "Notifications indisponibles" }, 503);
  }

  // Un abonné garde ses appareils les plus récents.
  const { data: all } = await supabase.from("push_subscriptions").select("id").eq("demand_id", demandId).order("created_at", { ascending: false });
  const extra = (all || []).slice(MAX_DEVICES).map((row) => row.id as string);
  if (extra.length) await supabase.from("push_subscriptions").delete().in("id", extra);

  // Confirmation immédiate : l'abonné voit que les notifications arrivent bien sur son téléphone.
  const sent = await webPushSender(config)({ id: "", endpoint, p256dh: keys.p256dh, auth: keys.auth }, welcomeNotification(clientLink(token)));
  return reply({ success: true, tested: sent >= 200 && sent < 300 });
}

export async function DELETE(request: Request, props: Props) {
  const { token } = await props.params;
  const auth = await authorizeClient(request, token);
  if (auth.error) return auth.error;
  const parsed = UnsubscribeSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return withDeviceCookie(NextResponse.json({ error: "Abonnement invalide" }, { status: 400 }), auth.newDeviceId);
  // Limité aux abonnements de cet abonné : on ne retire jamais celui d'un autre.
  await auth.supabase.from("push_subscriptions").delete().eq("demand_id", auth.demand.id as string).eq("endpoint", parsed.data.endpoint);
  return withDeviceCookie(NextResponse.json({ success: true }), auth.newDeviceId);
}
