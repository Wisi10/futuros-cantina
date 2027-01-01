// Versionado: bumpear cada deploy para invalidar cache viejo.
const CACHE_VERSION = 'v8-venta-rapida';
const CACHE_NAME = `futuros-cantina-${CACHE_VERSION}`;
const SHELL = ['/', '/pos'];

// Guarda las páginas y los JS/CSS que usan, para que la versión nueva abra
// completa aunque el internet falle justo después de actualizar.
async function precache() {
  const cache = await caches.open(CACHE_NAME);
  const assets = new Set();
  for (const page of SHELL) {
    const res = await fetch(page, { cache: 'no-store' });
    if (!res.ok) throw new Error(`${page}: HTTP ${res.status}`);
    await cache.put(page, res.clone());
    for (const m of (await res.text()).matchAll(/\/_next\/static\/[^"'\\\s)]+\.(?:js|css)/g)) assets.add(m[0]);
  }
  await cache.addAll([...assets]);
}

self.addEventListener('install', (event) => {
  event.waitUntil(precache());
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const old = (await caches.keys()).filter((k) => k.startsWith('futuros-cantina-') && k !== CACHE_NAME);
    await Promise.all(old.map((k) => caches.delete(k)));
    await self.clients.claim();
    // Solo al salir de v5: esa versión se creía sin internet y no subía las
    // ventas. Recargar la app abierta la actualiza sin que el staff haga nada
    // (el carrito, la sesión y la cola de ventas sobreviven a la recarga).
    if (old.includes('futuros-cantina-v5-offline')) {
      const windows = await self.clients.matchAll({ type: 'window' });
      windows.forEach((c) => c.navigate(c.url).catch(() => {}));
    }
  })());
});

// Estrategia: stale-while-revalidate para assets estáticos (JS, CSS, fuentes,
// imágenes, manifest, HTML). Para datos dinámicos (Supabase REST, RPC) usamos
// network-only para no servir stale data crítica como stock o pagos.
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  // Solo GETs y mismo origen para SWR — el resto va directo a red.
  if (event.request.method !== 'GET') return;

  // Supabase / APIs externas → network-only (no queremos stale)
  if (url.hostname.includes('supabase.') || url.hostname.includes('vercel.app/api')) {
    return; // dejar pasar al fetch normal del navegador
  }

  // Assets estáticos: SWR — sirve cache instant + refresca atrás
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(event.request);
    const networkPromise = fetch(event.request).then((response) => {
      // Solo cachear respuestas válidas
      if (response && response.status === 200 && response.type !== 'opaque') {
        cache.put(event.request, response.clone()).catch(() => {});
      }
      return response;
    }).catch(() => null);

    return cached || (await networkPromise) || new Response('Sin conexión', { status: 503 });
  })());
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});
