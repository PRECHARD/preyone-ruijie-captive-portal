const CACHE = "mywifi-v1";
const APP_ORIGIN = "https://mywifi.preyone.com";

self.addEventListener("install", (event) => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener("push", (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { body: event.data ? event.data.text() : "" }; }
  const title = data.title || "Preyone My WiFi";
  const body = data.body || "You have a new update.";
  const tag = data.tag || "mywifi";
  const action = data.action || "view_card";
  const options = {
    body,
    tag,
    data: { url: data.url || "/", action },
    icon: "/icon-192.png",
    badge: "/icon-192.png",
    actions: [
      { action: "redeem_now", title: "Redeem now" },
      { action: "view_card", title: "View card" },
      { action: "buy_prelite", title: "Buy PreLite" },
      { action: "renew_streak", title: "Renew streak" }
    ]
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

function routeForAction(action) {
  switch (action) {
    case "redeem_now": return "/";
    case "view_card": return "/";
    case "buy_prelite": return "/buy?package=PreLite";
    case "renew_streak": return "/buy";
    default: return "/";
  }
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const action = event.action || (event.notification.data && event.notification.data.action) || "view_card";
  const path = routeForAction(action);
  const target = new URL(path, APP_ORIGIN).href;
  event.waitUntil((async () => {
    const all = await clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of all) {
      if (client.url.startsWith(APP_ORIGIN) && "focus" in client) {
        await client.focus();
        if ("navigate" in client) { try { await client.navigate(target); } catch {} }
        return;
      }
    }
    await clients.openWindow(target);
  })());
});
