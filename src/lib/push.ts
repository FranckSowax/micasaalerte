import webpush from "web-push";
import { publicBaseUrl } from "@/lib/client-access";
import type { PushPayload } from "@/lib/push-payload";
import type { createServiceClient } from "@/lib/supabase/server";

// Envoi des notifications à l'application de l'abonné (Web Push, clés VAPID).
// Sans les deux clés VAPID, tout est désactivé : les alertes partent par WhatsApp comme avant.

type Service = ReturnType<typeof createServiceClient>;

export interface PushConfig {
  publicKey: string;
  privateKey: string;
  /** Contact transmis aux services de notification : adresse du site ou mailto:. */
  subject: string;
}

/** Configuration des notifications, ou null si les clés VAPID manquent. */
export function pushConfig(env: Record<string, string | undefined> = process.env): PushConfig | null {
  const publicKey = (env.VAPID_PUBLIC_KEY || "").trim();
  const privateKey = (env.VAPID_PRIVATE_KEY || "").trim();
  if (!publicKey || !privateKey) return null;
  return { publicKey, privateKey, subject: (env.VAPID_SUBJECT || "").trim() || publicBaseUrl() };
}

export interface StoredSubscription {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  failures?: number | null;
}

/** Envoie une notification et renvoie le code HTTP du service (201 = acceptée ; 0 = pas de réponse). */
export type PushSender = (subscription: StoredSubscription, payload: PushPayload) => Promise<number>;

/** Durée pendant laquelle le service garde la notification si le téléphone est éteint. */
const TTL_SECONDS = 12 * 60 * 60;

export function webPushSender(config: PushConfig): PushSender {
  return async (subscription, payload) => {
    try {
      const res = await webpush.sendNotification(
        { endpoint: subscription.endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth } },
        JSON.stringify(payload),
        {
          vapidDetails: { subject: config.subject, publicKey: config.publicKey, privateKey: config.privateKey },
          TTL: TTL_SECONDS,
          urgency: "high",
          timeout: 10_000,
        }
      );
      return res.statusCode;
    } catch (error) {
      const status = (error as { statusCode?: unknown }).statusCode;
      return typeof status === "number" ? status : 0;
    }
  };
}

export interface PushResult {
  /** Appareils abonnés au moment de l'envoi. */
  devices: number;
  /** Au moins un appareil a accepté au moins une notification. */
  delivered: boolean;
}

const isAccepted = (status: number) => status >= 200 && status < 300;
/** Abonnement supprimé côté téléphone (désinstallation, notifications coupées) : inutile de le garder. */
const isGone = (status: number) => status === 404 || status === 410;

/**
 * Envoie les notifications à tous les appareils d'un abonné.
 * WHY: `delivered` faux (aucun appareil, ou tous en échec) dit à l'appelant de passer par WhatsApp.
 * Un abonnement disparu est supprimé ; une erreur passagère est seulement comptée.
 *
 * @example const { delivered } = await pushToDemand(service, demand.id, planNotifications(picked, link), webPushSender(config))
 */
export async function pushToDemand(service: Service, demandId: string, payloads: PushPayload[], send: PushSender): Promise<PushResult> {
  if (!payloads.length) return { devices: 0, delivered: false };
  const { data, error } = await service.from("push_subscriptions").select("id, endpoint, p256dh, auth, failures").eq("demand_id", demandId);
  // Table absente (script SQL pas encore exécuté) : comme si personne n'était abonné.
  if (error || !data?.length) return { devices: 0, delivered: false };

  let delivered = false;
  for (const subscription of data as StoredSubscription[]) {
    let accepted = 0;
    let gone = false;
    for (const payload of payloads) {
      const status = await send(subscription, payload);
      if (isAccepted(status)) accepted++;
      else if (isGone(status)) {
        gone = true;
        break;
      } else break; // Service injoignable ou refus : inutile d'insister sur cet appareil.
    }
    if (gone) {
      await service.from("push_subscriptions").delete().eq("id", subscription.id);
    } else if (accepted) {
      delivered = true;
      await service.from("push_subscriptions").update({ last_success_at: new Date().toISOString(), failures: 0 }).eq("id", subscription.id);
    } else {
      await service.from("push_subscriptions").update({ failures: (subscription.failures ?? 0) + 1 }).eq("id", subscription.id);
    }
  }
  return { devices: data.length, delivered };
}

/**
 * Retire tous les abonnements d'un abonné, quand son lien n'est plus lié à l'appareil
 * (déconnexion, nouveau lien, connexion par code).
 * SECURITY: un téléphone déconnecté ne doit plus recevoir les annonces de l'abonné.
 *
 * @example await forgetPushDevices(service, demand.id)
 */
export async function forgetPushDevices(service: Service, demandId: string): Promise<void> {
  // Table absente (script SQL pas encore exécuté) : rien à retirer.
  const { error } = await service.from("push_subscriptions").delete().eq("demand_id", demandId);
  if (error && !/push_subscriptions/.test(error.message)) console.error("Push cleanup failed:", error.message);
}
