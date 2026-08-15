/* Service worker — mode hors-ligne.
   Stratégie : network-first pour l'API (les modifs admin arrivent dès qu'on est en ligne),
   puis cache pour le hors-ligne. Les ressources statiques sont en cache-first.
   À chaque mise à jour du serveur, les clients installés reçoivent les nouvelles données
   lorsqu'ils sont reconnectés (impact direct des changements admin sur toutes les apps). */
const CACHE = 'molievre-v1';
const ASSETS = [
  '/',
  '/manifest.webmanifest',
  '/static/index.html',
  '/static/styles.css',
  '/static/app.js',
  '/static/socket.io.min.js',
  '/static/img/fp_salutations.png',
  '/static/img/fp_conte_lievre.png',
  '/static/img/icon-192.png',
  '/static/img/icon-512.png'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys =>
    Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))
  ).then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);

  // Ne jamais mettre en cache les grosses vidéos/audio (quota)
  if (url.pathname.startsWith('/static/video/') || url.pathname.startsWith('/static/uploads/')) {
    e.respondWith(fetch(e.request));
    return;
  }

  // API : network-first (fraîcheur admin), fallback cache
  if (url.pathname.startsWith('/api/')) {
    e.respondWith(
      fetch(e.request)
        .then(res => {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(e.request, copy));
          return res;
        })
        .catch(() => caches.match(e.request))
    );
    return;
  }

  // Autres requêtes : cache-first, puis réseau
  e.respondWith(
    caches.match(e.request).then(cached =>
      cached || fetch(e.request).then(res => {
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put(e.request, copy));
        return res;
      })
    )
  );
});
