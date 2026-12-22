const C = "marcas-v10";
const SHELL = ["./", "./index.html", "./manifest.json", "./icon-192.png"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(C).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== C).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", e => {
  const r = e.request;
  if (r.method !== "GET") return;
  const u = new URL(r.url);
  const ok = u.origin === location.origin || ["www.gstatic.com", "fonts.gstatic.com", "fonts.googleapis.com"].includes(u.hostname);
  if (!ok) return;
  e.respondWith(
    fetch(r)
      .then(res => {
        if (res.ok) { const cp = res.clone(); caches.open(C).then(c => c.put(r, cp)).catch(() => {}); }
        return res;
      })
      .catch(() => caches.match(r, { ignoreSearch: true }).then(m => m || caches.match("./index.html")))
  );
});

self.addEventListener("push", e => {
  let d = {};
  try { d = e.data.json(); } catch (_) { d = { title: "Lista de compras", body: e.data ? e.data.text() : "" }; }
  e.waitUntil(self.registration.showNotification(d.title || "Lista de compras", {
    body: d.body || "",
    icon: "icon-192.png",
    badge: "icon-192.png",
    tag: "lista-compras-" + (d.itemId || ""),
    renotify: true,
    data: { itemId: d.itemId || "", listId: d.listId || "" },
    actions: [
      { action: "ver", title: "Ver lista" },
      { action: "comprei", title: "Já comprei" }
    ]
  }));
});

self.addEventListener("notificationclick", e => {
  e.notification.close();
  const d = e.notification.data || {};
  const q = new URLSearchParams({ aba: "shop" });
  if (d.listId) q.set("lista", d.listId);
  if (e.action === "comprei" && d.itemId) q.set("comprei", d.itemId);
  const url = "./?" + q.toString();
  e.waitUntil(clients.matchAll({ type: "window", includeUncontrolled: true }).then(cs => {
    for (const c of cs) {
      if (new URL(c.url).origin === location.origin) {
        c.navigate(url).catch(() => {});
        return c.focus();
      }
    }
    return clients.openWindow(url);
  }));
});
