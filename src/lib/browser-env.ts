// Navigateur intégré d'une application (Facebook, TikTok, Instagram…). Fonctions pures.
// WHY: ces navigateurs ne permettent ni d'installer Mi Casa ni de recevoir ses notifications, et
// l'espace de l'abonné est lié au navigateur de l'inscription. On propose donc Chrome ou Safari
// AVANT de s'inscrire, puisque nos visiteurs viennent surtout de Facebook et de TikTok.

const IN_APP = /FBAN|FBAV|FB_IAB|Instagram|musical_ly|TikTok|BytedanceWebview|Snapchat|; wv\)/i;

/**
 * La page est-elle ouverte dans le navigateur intégré d'une application ?
 *
 * @example isInAppBrowser(navigator.userAgent)
 */
export function isInAppBrowser(userAgent: string): boolean {
  return IN_APP.test(userAgent);
}

/** Adresse qui rouvre la page dans Chrome. Null hors Android : iPhone ne le permet pas. */
export function openInChromeUrl(userAgent: string, href: string): string | null {
  if (!/Android/i.test(userAgent)) return null;
  const url = new URL(href);
  if (url.protocol !== "https:") return null;
  return `intent://${url.host}${url.pathname}${url.search}#Intent;scheme=https;package=com.android.chrome;end`;
}
