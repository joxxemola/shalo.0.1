/* Service Worker para Shalo — Web Push en segundo plano */
self.addEventListener("install", (event) => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", (event) => {
  let payload = {};
  if (event.data) {
    try {
      payload = event.data.json();
    } catch (_) {
      payload = { body: event.data.text() };
    }
  }

  const title = payload.title || "Shalo · Nuevo aviso";
  const targetUrl = typeof payload.url === "string" && payload.url.startsWith("/")
    ? payload.url
    : "/";

  const options = {
    body: payload.body || "Tienes una sorpresa esperando en tu rincón.",
    icon: payload.icon || "/assets/icon-192.png",
    badge: payload.badge || "/assets/icon-192.png",
    tag: payload.tag || "shalo-aviso",
    renotify: true,
    vibrate: [120, 60, 120],
    data: { url: targetUrl }
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || "/";
  const fullUrl = new URL(targetUrl, self.location.origin).href;

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if (client.url.startsWith(self.location.origin) && "focus" in client) {
          return client.navigate(fullUrl).then(() => client.focus()).catch(() => client.focus());
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(fullUrl);
      }
      return undefined;
    })
  );
});
