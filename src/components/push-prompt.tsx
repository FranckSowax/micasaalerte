"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { isInAppBrowser } from "@/lib/browser-env";
import { Bell, BellRing, Download, Loader2, Share } from "lucide-react";

// Application et notifications de l'espace abonné : installation sur l'écran d'accueil, et
// abonnement de l'appareil aux notifications d'annonces (seul canal qui prévient l'abonné).

/** Clé de la mémoire du navigateur lue par /espace, la porte d'entrée de l'application installée. */
const STORE_KEY = "mca_space_token";

interface PushInfo {
  enabled: boolean;
  publicKey?: string;
  endpoints?: string[];
}

/** Événement d'installation de Chrome (absent des types standards). */
interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
}

type Support = "ok" | "ios-install" | "in-app" | "none";

/** Clé VAPID (base64 pour adresse) au format attendu par le navigateur. */
function toKey(base64Url: string): BufferSource {
  const base64 = (base64Url + "=".repeat((4 - (base64Url.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(base64);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes as unknown as BufferSource;
}

function detectSupport(): Support {
  if ("serviceWorker" in navigator && "PushManager" in window && "Notification" in window) return "ok";
  if (isInAppBrowser(navigator.userAgent)) return "in-app";
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent);
  const standalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
  // WHY: sur iPhone, les notifications n'existent que dans l'application ajoutée à l'écran d'accueil.
  return ios && !standalone ? "ios-install" : "none";
}

/**
 * Bloc « application et notifications » de l'espace abonné.
 *
 * @example <PushPrompt token={params.token} />
 */
export function PushPrompt({ token }: { token: string }) {
  const [info, setInfo] = useState<PushInfo | null>(null);
  const [support, setSupport] = useState<Support>("none");
  const [subscribed, setSubscribed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [installer, setInstaller] = useState<InstallPromptEvent | null>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch(`/api/client/${token}/push`, { cache: "no-store" });
      const data = (res.ok ? await res.json() : { enabled: false }) as PushInfo;
      setInfo(data);
      const kind = detectSupport();
      setSupport(kind);
      if (!data.enabled || kind !== "ok") return;
      const registration = await navigator.serviceWorker.register("/sw.js");
      const current = await registration.pushManager.getSubscription();
      setSubscribed(!!current && Notification.permission === "granted" && (data.endpoints || []).includes(current.endpoint));
    } catch {
      setInfo({ enabled: false });
    }
  }, [token]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORE_KEY, token);
    } catch {
      // Mémoire du navigateur indisponible : l'application installée gardera le lien de son installation.
    }
    void refresh();
  }, [token, refresh]);

  useEffect(() => {
    const onPrompt = (event: Event) => {
      event.preventDefault();
      setInstaller(event as InstallPromptEvent);
    };
    const onInstalled = () => setInstaller(null);
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  const enable = async () => {
    if (!info?.publicKey) return;
    setBusy(true);
    setMessage(null);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setMessage({ ok: false, text: "Notifications refusées. Autorisez-les dans les réglages de votre navigateur, puis réessayez." });
        return;
      }
      const registration = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
      const options = { userVisibleOnly: true, applicationServerKey: toKey(info.publicKey) };
      let subscription = await registration.pushManager.getSubscription();
      if (!subscription) {
        subscription = await registration.pushManager.subscribe(options);
      }
      let res = await fetch(`/api/client/${token}/push`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(subscription.toJSON()) });
      let data = (await res.json().catch(() => ({}))) as { tested?: boolean; error?: string };
      if (res.ok && data.tested === false) {
        // Ancien abonnement créé avec d'autres clés : on le refait une fois.
        await subscription.unsubscribe();
        subscription = await registration.pushManager.subscribe(options);
        res = await fetch(`/api/client/${token}/push`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(subscription.toJSON()) });
        data = (await res.json().catch(() => ({}))) as { tested?: boolean; error?: string };
      }
      if (!res.ok) {
        setMessage({ ok: false, text: data.error || "Activation impossible. Réessayez." });
        return;
      }
      setSubscribed(true);
      setMessage(
        data.tested === false
          ? { ok: false, text: "Notifications activées, mais la notification d'essai n'est pas partie. Réessayez dans quelques minutes." }
          : { ok: true, text: "C'est activé : une notification d'essai vient de partir." }
      );
    } catch {
      setMessage({ ok: false, text: "Activation impossible sur cet appareil." });
    } finally {
      setBusy(false);
    }
  };

  const disable = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const registration = await navigator.serviceWorker.getRegistration("/sw.js");
      const subscription = await registration?.pushManager.getSubscription();
      if (subscription) {
        await fetch(`/api/client/${token}/push`, { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ endpoint: subscription.endpoint }) });
        await subscription.unsubscribe();
      }
      setSubscribed(false);
      setMessage({ ok: true, text: "Notifications désactivées. Vous ne serez plus prévenu de vos nouvelles annonces : elles restent visibles dans votre espace." });
    } catch {
      setMessage({ ok: false, text: "Désactivation impossible. Réessayez." });
    } finally {
      setBusy(false);
    }
  };

  const install = async () => {
    if (!installer) return;
    await installer.prompt();
    setInstaller(null);
  };

  const manifest = <link rel="manifest" href={`/c/${token}/manifest.webmanifest`} />;
  const showPush = info?.enabled && support === "ok";
  const showIos = info?.enabled && support === "ios-install";
  const showInApp = info?.enabled && support === "in-app";
  if (!showPush && !showIos && !showInApp && !installer) return manifest;

  return (
    <>
      {manifest}
      <Card className="rounded-[24px]">
        <CardContent className="p-[18px] space-y-3">
          <div className="flex items-start gap-3">
            {subscribed ? <BellRing className="h-5 w-5 text-primary shrink-0 mt-0.5" /> : <Bell className="h-5 w-5 text-primary shrink-0 mt-0.5" />}
            <div className="space-y-1 min-w-0">
              <p className="font-semibold">{subscribed ? "Notifications activées" : "Recevez vos annonces en notification"}</p>
              <p className="text-sm text-muted-foreground">
                {subscribed
                  ? "Chaque nouvelle annonce arrive sur ce téléphone, avec son prix et son quartier."
                  : showInApp
                    ? "Les notifications ne marchent pas dans le navigateur de Facebook ou TikTok. Ouvrez www.micasagabon.com/login dans Chrome (ou Safari sur iPhone) et connectez-vous avec le code reçu par e-mail."
                  : showIos
                    ? "Sur iPhone, ajoutez d'abord Mi Casa à votre écran d'accueil."
                    : "Sans les notifications, vous n'êtes pas prévenu de vos nouvelles annonces. Activez-les pour les recevoir sur ce téléphone, avec leur prix et leur quartier."}
              </p>
            </div>
          </div>

          {showIos && (
            <ol className="text-sm space-y-1 list-decimal pl-5">
              <li>
                Touchez <Share className="inline h-4 w-4 align-text-bottom" aria-label="Partager" /> en bas de Safari.
              </li>
              <li>Choisissez « Sur l&apos;écran d&apos;accueil ».</li>
              <li>Ouvrez Mi Casa depuis l&apos;écran d&apos;accueil, puis activez les notifications.</li>
            </ol>
          )}

          <div className="flex flex-wrap gap-2">
            {showPush && !subscribed && (
              <Button onClick={enable} disabled={busy}>
                {busy ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Bell className="h-4 w-4 mr-2" />} Activer les notifications
              </Button>
            )}
            {showPush && subscribed && (
              <Button variant="outline" size="sm" onClick={disable} disabled={busy}>
                {busy ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null} Désactiver
              </Button>
            )}
            {installer && (
              <Button variant="outline" onClick={install}>
                <Download className="h-4 w-4 mr-2" /> Installer l&apos;application
              </Button>
            )}
          </div>

          {message && <p className={`text-sm ${message.ok ? "text-primary" : "text-destructive"}`}>{message.text}</p>}
        </CardContent>
      </Card>
    </>
  );
}
