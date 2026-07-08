/* ============================================================
   KALAN — Service Worker (v2 — hors-ligne renforcé)
   ------------------------------------------------------------
   - App shell précaché à l'installation (marche hors-ligne
     dès la 1ère visite en ligne, même sans jamais revisiter
     certaines pages).
   - Polices Google Fonts mises en cache séparément (longue durée
     de vie, elles ne changent jamais).
   - Toute page HTML retombe automatiquement sur index.html en
     cache si le réseau est indisponible (fonctionne même si
     l'app est ouverte via un raccourci/URL légèrement différente).
   - Nettoyage automatique des anciennes versions de cache.
   ============================================================ */

const SW_VERSION        = 'v2';
const SHELL_CACHE       = `kalan-shell-${SW_VERSION}`;
const RUNTIME_CACHE     = `kalan-runtime-${SW_VERSION}`;
const FONT_CACHE        = `kalan-fonts-${SW_VERSION}`;
const ALL_CACHES        = [SHELL_CACHE, RUNTIME_CACHE, FONT_CACHE];

/* Fichiers indispensables au fonctionnement complet hors-ligne */
const APP_SHELL = [
  './',
  './index.html',
  './manifest.json',
  './logo.png',
  './membre3.jpg'
];

const OFFLINE_FALLBACK = './index.html';
const MAX_RUNTIME_ENTRIES = 80;

/* ---------------------------------------------------------------
   INSTALL — précache l'app shell. Un fichier manquant (ex: logo
   pas encore uploadé) ne doit jamais empêcher l'installation.
--------------------------------------------------------------- */
self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) =>
      Promise.all(
        APP_SHELL.map((url) =>
          fetch(url, { cache: 'reload' })
            .then((res) => { if (res && res.ok) return cache.put(url, res); })
            .catch((err) => console.warn('[SW] Précache impossible :', url, err))
        )
      )
    )
  );
});

/* ---------------------------------------------------------------
   ACTIVATE — supprime les anciens caches et prend le contrôle
   immédiatement (pas besoin de recharger 2 fois après mise à jour).
--------------------------------------------------------------- */
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => !ALL_CACHES.includes(k)).map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

/* ---------------------------------------------------------------
   Utilitaire : limite la taille d'un cache runtime pour éviter
   qu'il ne grossisse indéfiniment sur les appareils avec peu
   de stockage.
--------------------------------------------------------------- */
async function trimCache(cacheName, maxEntries) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  if (keys.length > maxEntries) {
    await cache.delete(keys[0]);
    await trimCache(cacheName, maxEntries);
  }
}

/* ---------------------------------------------------------------
   FETCH — plusieurs stratégies selon le type de ressource :

   1) Navigation (ouverture/rechargement de page)
      → réseau en priorité, sinon cache, sinon index.html en secours
        (garantit que l'app s'ouvre TOUJOURS, même hors-ligne, même
        si l'URL exacte n'a jamais été mise en cache).

   2) Polices Google Fonts
      → cache-first (elles ne changent jamais, gain de vitesse).

   3) Autres ressources (JS/CSS/images internes)
      → cache-first avec mise à jour silencieuse en arrière-plan.
--------------------------------------------------------------- */
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  /* --- 1) Requêtes de navigation (chargement de page) --- */
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((networkResponse) => {
          caches.open(SHELL_CACHE).then((cache) => cache.put(OFFLINE_FALLBACK, networkResponse.clone()));
          return networkResponse;
        })
        .catch(() =>
          caches.match(req).then((cached) => cached || caches.match(OFFLINE_FALLBACK))
        )
    );
    return;
  }

  /* --- 2) Polices (fonts.googleapis.com / fonts.gstatic.com) --- */
  if (url.hostname.includes('fonts.googleapis.com') || url.hostname.includes('fonts.gstatic.com')) {
    event.respondWith(
      caches.open(FONT_CACHE).then((cache) =>
        cache.match(req).then((cached) => {
          if (cached) return cached;
          return fetch(req).then((networkResponse) => {
            if (networkResponse && networkResponse.status === 200) {
              cache.put(req, networkResponse.clone());
            }
            return networkResponse;
          }).catch(() => cached);
        })
      )
    );
    return;
  }

  /* --- 3) Tout le reste : app shell + assets internes --- */
  event.respondWith(
    caches.match(req).then((cached) => {
      const networkFetch = fetch(req)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200 &&
              (networkResponse.type === 'basic' || networkResponse.type === 'opaque')) {
            const clone = networkResponse.clone();
            caches.open(RUNTIME_CACHE).then((cache) => {
              cache.put(req, clone);
              trimCache(RUNTIME_CACHE, MAX_RUNTIME_ENTRIES);
            });
          }
          return networkResponse;
        })
        .catch(() => cached);

      // Réponse immédiate depuis le cache si dispo (rapide + hors-ligne),
      // sinon on attend le réseau.
      return cached || networkFetch;
    })
  );
});

/* ---------------------------------------------------------------
   Messages depuis la page (ex: forcer l'activation d'une mise
   à jour sans attendre la fermeture de tous les onglets).
--------------------------------------------------------------- */
self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});

/* ---------------------------------------------------------------
   Détection de connexion retrouvée : re-précache l'app shell pour
   s'assurer que la version hors-ligne reste à jour.
--------------------------------------------------------------- */
self.addEventListener('sync', (event) => {
  if (event.tag === 'kalan-refresh-shell') {
    event.waitUntil(
      caches.open(SHELL_CACHE).then((cache) =>
        Promise.all(APP_SHELL.map((url) =>
          fetch(url, { cache: 'reload' }).then((res) => res.ok && cache.put(url, res)).catch(() => {})
        ))
      )
    );
  }
});
