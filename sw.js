// Tiene sul telefono i file dell'app, cosi' si apre anche senza segnale.
// VERSIONE deve coincidere con il numero ?v= in index.html e admin.html.
const VERSIONE = '7';
const CACHE = `fantaugo-${VERSIONE}`;
const FILE = [
  './',
  `css/stile.css?v=${VERSIONE}`,
  `js/config.js?v=${VERSIONE}`,
  `js/comune.js?v=${VERSIONE}`,
  `js/gioco.js?v=${VERSIONE}`,
  'fonts/jost.woff2',
  'img/cometa.svg',
  'img/icona.svg',
];

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILE.map((f) => new Request(f, { cache: 'reload' })))));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((nomi) => Promise.all(nomi.filter((n) => n.startsWith('fantaugo-') && n !== CACHE).map((n) => caches.delete(n))))
    .then(() => self.clients.claim()));
});

// La pagina si prende dalla rete, per avere sempre l'ultima versione; se la
// rete non risponde entro 4 secondi si usa la copia salvata.
async function pagina() {
  try {
    const r = await fetch('./', { cache: 'no-cache', signal: AbortSignal.timeout?.(4000) });
    if (r.ok) return r;
  } catch { /* senza rete */ }
  return (await caches.match('./', { cacheName: CACHE })) || Response.error();
}

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  const base = new URL('./', self.location).pathname;
  // Il database e la pagina admin passano sempre dalla rete.
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (e.request.mode === 'navigate') {
    if (url.pathname === base || url.pathname === `${base}index.html`) e.respondWith(pagina());
    return;
  }
  e.respondWith(caches.match(e.request, { cacheName: CACHE }).then((r) => r || fetch(e.request)));
});
