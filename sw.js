'use strict';
/* Fa funzionare l'app anche senza internet: tiene una copia dei file dell'app e delle librerie.
   - File dell'app: prima provo internet (così ricevi subito gli aggiornamenti), se manca uso la copia.
   - Librerie (pdf.js, riconoscimento testo, ecc.): uso la copia, che non cambia mai. */

const CACHE = 'studio-v8';
const APP = ['./', 'index.html', 'styles.css', 'glass.css', 'files.js', 'pdfview.js', 'stile.js', 'ai.js', 'app.js', 'sync.js', 'timer.js', 'theme.js', 'notes.js',
  'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
const LIBS = [
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/mammoth/1.6.0/mammoth.browser.min.js',
  'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.min.js'
];

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await c.addAll(APP);
    await Promise.all(LIBS.map(u => c.add(u).catch(() => {}))); // se una libreria non arriva, la prendo più tardi
    self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Dati personali e AI: sempre da internet, mai in copia.
  if (url.hostname.endsWith('supabase.co') || url.hostname.endsWith('anthropic.com')) return;

  if (url.origin === self.location.origin && url.pathname.startsWith('/ponte/')) return; // ponte: mai in copia
  if (url.origin === self.location.origin) {
    e.respondWith((async () => {
      const c = await caches.open(CACHE);
      try {
        const res = await fetch(req.mode === 'navigate' ? req.url : req, { cache: 'no-cache' }); // controllo sempre se c'è una versione nuova
        if (res.ok) c.put(req, res.clone());
        return res;
      } catch (err) {
        return (await c.match(req, { ignoreSearch: true })) ||
          (req.mode === 'navigate' ? await c.match('index.html') : undefined) ||
          Response.error();
      }
    })());
    return;
  }

  // Librerie esterne (versioni fisse): prima la copia, altrimenti internet e ne salvo una copia.
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    const hit = await c.match(req);
    if (hit) return hit;
    const res = await fetch(req);
    if (res.ok || res.type === 'opaque') c.put(req, res.clone());
    return res;
  })());
});
