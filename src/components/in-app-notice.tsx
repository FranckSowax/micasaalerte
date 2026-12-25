"use client";

import { useEffect, useState } from "react";
import { isInAppBrowser, openInChromeUrl } from "@/lib/browser-env";

/**
 * Invite à rouvrir la page dans Chrome ou Safari, seulement dans le navigateur d'une application.
 *
 * @example <InAppNotice />
 */
export function InAppNotice() {
  const [state, setState] = useState<{ chrome: string | null } | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (isInAppBrowser(navigator.userAgent)) setState({ chrome: openInChromeUrl(navigator.userAgent, window.location.href) });
  }, []);

  if (!state) return null;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
    } catch {
      // Presse-papiers refusé : le menu de l'application permet toujours d'ouvrir le navigateur.
    }
  };
  const action = "mt-3 inline-flex min-h-[48px] w-full items-center justify-center rounded-xl bg-primary px-4 text-base font-bold text-primary-foreground";

  return (
    <aside className="rounded-2xl border-2 border-primary bg-card p-4 text-left text-base">
      <p className="font-bold">Continuez dans {state.chrome ? "Chrome" : "Safari"} pour recevoir vos alertes</p>
      <p className="mt-1 text-muted-foreground">
        {state.chrome
          ? "Les notifications ne marchent pas dans le navigateur de Facebook ou TikTok."
          : "Les notifications ne marchent pas dans ce navigateur. Ouvrez le menu (•••), puis « Ouvrir dans le navigateur », ou copiez l'adresse dans Safari."}
      </p>
      {state.chrome ? (
        <a href={state.chrome} className={action}>Ouvrir dans Chrome</a>
      ) : (
        <button type="button" onClick={copy} className={action}>{copied ? "Adresse copiée" : "Copier l'adresse"}</button>
      )}
    </aside>
  );
}
