// Car Log service worker. Lives at /car-log/ and covers every home page under it,
// so the Car Log is a separate app from the maintenance form.
// Network-first: updates show straight away; the saved copy is used only when there is no signal.
// Webhook calls (n8n) are never cached.
const CACHE_VERSION = 'hhl-carlog-v5';
const HOMES = ['aurora', 'cygnus', 'leo', 'lynx', 'lyra', 'orion'];
const SHELL = ['./', './app.js', './app.css', './icon-192.png', './icon-512.png']
  .concat(HOMES.map(function (h) { return './' + h + '/'; }))
  .concat(HOMES.map(function (h) { return './' + h + '/manifest.json'; }));

self.addEventListener('install', function (event) {
  event.waitUntil(caches.open(CACHE_VERSION).then(function (c) { return c.addAll(SHELL); }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (event) {
  event.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k.indexOf('hhl-carlog-') === 0 && k !== CACHE_VERSION; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener('fetch', function (event) {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith(
    fetch(event.request).then(function (res) {
      if (res && res.status === 200) { const copy = res.clone(); caches.open(CACHE_VERSION).then(function (c) { c.put(event.request, copy); }); }
      return res;
    }).catch(function () {
      return caches.match(event.request, { ignoreSearch: true }).then(function (hit) {
        if (hit) return hit;
        // Offline and not cached: fall back to this home's page if we can tell which one.
        const m = url.pathname.match(/\/car-log\/([a-z]+)\//);
        return caches.match(m ? './' + m[1] + '/' : './');
      });
    })
  );
});

// Phone alerts (web push) from the Car Log, e.g. "car left without being signed out".
self.addEventListener('push', function (event) {
  var d = {};
  try { d = event.data ? event.data.json() : {}; } catch (e) { d = { body: event.data ? event.data.text() : '' }; }
  event.waitUntil(self.registration.showNotification(d.title || 'Car Log', {
    body: d.body || '', tag: d.tag || undefined, renotify: !!d.tag, requireInteraction: true,
    icon: './icon-192.png', badge: './icon-192.png', data: { url: d.url || './' }
  }));
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  var url = (event.notification.data && event.notification.data.url) || './';
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
    for (var i = 0; i < list.length; i++) { if (list[i].url.indexOf(url) === 0 && 'focus' in list[i]) return list[i].focus(); }
    return self.clients.openWindow ? self.clients.openWindow(url) : null;
  }));
});
