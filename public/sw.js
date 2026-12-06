// Service worker de l'application Mi Casa Gabon : affiche les notifications d'annonces et ouvre
// l'espace de l'abonné au clic. Aucune mise en cache : le site reste servi normalement.

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

/** Adresse à ouvrir : toujours une page de ce site, jamais une adresse externe. */
function safeUrl(value) {
  try {
    const url = new URL(value || "/espace", self.location.origin);
    return url.origin === self.location.origin ? url.href : new URL("/espace", self.location.origin).href;
  } catch {
    return new URL("/espace", self.location.origin).href;
  }
}

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  const options = {
    body: typeof data.body === "string" ? data.body : "",
    icon: "/icon-192.png",
    badge: "/icon-64.png",
    data: { url: safeUrl(data.url) },
  };
  if (typeof data.tag === "string") options.tag = data.tag;
  if (typeof data.image === "string" && data.image.startsWith("https://")) options.image = data.image;
  event.waitUntil(self.registration.showNotification(typeof data.title === "string" ? data.title : "Mi Casa Gabon", options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = safeUrl(event.notification.data && event.notification.data.url);
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      // Espace déjà ouvert : on le remet au premier plan et on le recharge sur les nouvelles annonces.
      const open = windows.find((w) => w.url.split("#")[0].split("?")[0] === url.split("#")[0].split("?")[0]);
      if (open) return open.focus().then((w) => (w && "navigate" in w ? w.navigate(url) : undefined));
      return self.clients.openWindow(url);
    })
  );
});
