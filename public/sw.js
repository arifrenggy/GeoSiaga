// Versi cache dan daftar precache di bawah disuntikkan plugin Vite saat
// build (lihat vite.config.js + src/utils/precacheManifest.js). Di dev /
// sebelum build, penandanya tetap ada dan SW memakai fallback shell saja.
// Naikkan awalan v114 bila strategi cache berubah secara manual.
const CACHE_VERSION = '__GEOSIAGA_CACHE_VERSION__';
const CACHE_NAME = CACHE_VERSION.startsWith('__')
  ? 'geosiaga-v114-dev'
  : `geosiaga-v114-${CACHE_VERSION}`;
const TILE_CACHE = 'geosiaga-tiles-v1';
const TILE_CACHE_MAX = 300;
// Aset hasil build (JS/CSS hash, termasuk chunk panduan darurat) agar
// aplikasi + kontak darurat bisa dibuka offline setelah kunjungan pertama.
// Daftar ini tidak pernah berisi respons API, jadi data lama tidak tersaji
// seolah segar (handler fetch API tetap network-only).
const PRECACHE_URLS = /*__GEOSIAGA_PRECACHE_URLS__*/[];
const STATIC_ASSETS = [
  '/',
  '/index.html',
  '/logo.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/favicon.svg',
  '/manifest.webmanifest',
  '/widget.json'
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const urls = [...new Set([...STATIC_ASSETS, ...PRECACHE_URLS])];
      // Toleran: satu aset gagal (jaringan putus sesaat, 404 sesaat saat
      // deploy) tidak boleh menggagalkan seluruh install. Aset yang gagal
      // akan diambil lewat handler fetch saat online berikutnya.
      const results = await Promise.allSettled(
        urls.map((url) => cache.add(new Request(url, { cache: 'reload' })))
      );
      const failed = results.filter((r) => r.status === 'rejected').length;
      if (failed > 0) {
        console.log(`[SW] Precache: ${urls.length - failed}/${urls.length} aset tersimpan, ${failed} gagal (akan dicoba lagi saat online).`);
      }
      await self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    (async () => {
      // Hapus cache versi lama (termasuk aset hash lama di dalamnya).
      const keys = await caches.keys();
      await Promise.all(
        keys.map((k) => {
          if (k !== CACHE_NAME && k !== TILE_CACHE) {
            console.log('[SW] Cleared old cache:', k);
            return caches.delete(k);
          }
          return undefined;
        })
      );
      // Bersihkan juga aset hash lama yang mungkin tertinggal di cache
      // aktif (mis. tersimpan runtime sebelum versi ini), supaya tidak
      // menumpuk dan tidak tersaji lagi.
      const keep = new Set([...STATIC_ASSETS, ...PRECACHE_URLS]);
      const cache = await caches.open(CACHE_NAME);
      const requests = await cache.keys();
      await Promise.all(
        requests.map((request) => {
          const { pathname } = new URL(request.url);
          if (pathname.startsWith('/assets/') && !keep.has(pathname)) {
            return cache.delete(request);
          }
          return undefined;
        })
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  const url = new URL(event.request.url);

  // 1. Navigation / Document: Network First, fallback to cached index.html
  if (event.request.mode === 'navigate' || event.request.destination === 'document') {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          if (response.status === 200) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
          }
          return response;
        })
        .catch(async () => {
          const cached = await caches.match(event.request);
          if (cached) return cached;
          const shell = await caches.match('/index.html');
          if (shell) return shell;
          // Shell belum sempat ter-precache (mis. kunjungan pertama langsung
          // offline): tampilkan kontak darurat dasar, bukan halaman error
          // peramban. Halaman ini tidak di-cache sebagai index.
          return new Response(
            '<!doctype html><html lang="id"><head><meta charset="utf-8">' +
              '<meta name="viewport" content="width=device-width, initial-scale=1">' +
              '<title>GeoSiaga — Offline</title></head><body style="font-family:system-ui,sans-serif;padding:1.5rem;line-height:1.6">' +
              '<h1>Anda sedang offline</h1>' +
              '<p>Aplikasi GeoSiaga belum tersimpan di perangkat ini. Untuk keadaan darurat, hubungi:</p>' +
              '<ul><li><a href="tel:112">112</a> — Panggilan Darurat Nasional</li>' +
              '<li><a href="tel:115">115</a> — BASARNAS</li>' +
              '<li><a href="tel:119">119</a> — Ambulans &amp; Kemenkes</li>' +
              '<li><a href="tel:113">113</a> — Pemadam Kebakaran</li>' +
              '<li><a href="tel:110">110</a> — Kepolisian RI</li></ul>' +
              '<p>Buka GeoSiaga sekali saat online agar panduan darurat tersimpan dan bisa dibuka offline.</p>' +
              '</body></html>',
            { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
          );
        })
    );
    return;
  }

  // 2. Ubin peta: cache terpisah dengan batas jumlah agar tidak membengkak.
  if (url.hostname.includes('tile.openstreetmap.org')) {
    event.respondWith(
      caches.open(TILE_CACHE).then(async (cache) => {
        const cached = await cache.match(event.request);
        if (cached) return cached;
        const response = await fetch(event.request);
        if (response && (response.status === 200 || response.type === 'opaque')) {
          await cache.put(event.request, response.clone());
          const keys = await cache.keys();
          if (keys.length > TILE_CACHE_MAX) {
            await Promise.all(keys.slice(0, keys.length - TILE_CACHE_MAX).map((k) => cache.delete(k)));
          }
        }
        return response;
      })
    );
    return;
  }

  // 3. API data (same-origin /api/* dan sumber eksternal): HANYA jaringan.
  // Fallback data lama ditangani aplikasi dengan penanda "data lama" yang
  // jujur; service worker tidak boleh menyajikan respons lama seolah segar.
  if (
    (url.origin === self.location.origin && url.pathname.startsWith('/api/')) ||
    url.hostname.includes('open-meteo.com') ||
    url.hostname.includes('data.bmkg.go.id') ||
    url.hostname.includes('earthquake.usgs.gov') ||
    url.hostname.includes('seismicportal.eu')
  ) {
    event.respondWith(fetch(event.request));
    return;
  }

  // 4. Aset statis same-origin: Cache First. Cross-origin lain: jaringan.
  if (url.origin !== self.location.origin) return;
  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) return cached;
      return fetch(event.request).then((response) => {
        if (response && response.status === 200 && response.type === 'basic') {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        }
        return response;
      });
    })
  );
});


// PWA Widget Lifecycle Handlers for Android
self.addEventListener('widgetinstall', (event) => {
  event.waitUntil(updateWidgetData(event.widget));
});

self.addEventListener('widgetresume', (event) => {
  event.waitUntil(updateWidgetData(event.widget));
});

self.addEventListener('widgetclick', (event) => {
  if (event.action === 'refresh') {
    event.waitUntil(updateWidgetData(event.widget));
  } else {
    event.waitUntil(clients.openWindow('/'));
  }
});

async function updateWidgetData(widget) {
  try {
    const template = await (await fetch('/widget.json')).text();
    const data = await (await fetch('/api/widget')).text();
    if (self.widgets && self.widgets.updateByTag) {
      await self.widgets.updateByTag('geosiaga-widget', { template, data });
    }
  } catch (e) {
    console.log('[SW] Widget update notice:', e);
  }
}


// ===== Penyegaran data otomatis (mode siaga terbatas) =====
// Dipicu: (1) koneksi kembali saat aplikasi tertutup (Background Sync),
// (2) PWA terpasang + Chrome (Periodic Background Sync),
// (3) setiap push peringatan dini masuk.
async function refreshLiveApiCache() {
  // Data API tidak lagi di-cache service worker (lihat handler fetch);
  // penyegaran data dilakukan aplikasi saat dibuka / menerima push.
  return;
}

self.addEventListener('sync', (event) => {
  if (event.tag === 'geosiaga-refresh') {
    event.waitUntil(refreshLiveApiCache());
  }
});

self.addEventListener('periodicsync', (event) => {
  if (event.tag === 'geosiaga-refresh') {
    event.waitUntil(refreshLiveApiCache());
  }
});

// ===== Web Push: Peringatan Dini GeoSiaga =====
self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (e) {
    data = { title: 'GeoSiaga', body: event.data ? event.data.text() : '' };
  }

  const isUrgent = data.urgent === true;
  const isDaily = data.daily === true;
  const title = data.title || '🚨 GeoSiaga';
  const options = {
    body: data.body || '',
    icon: '/logo.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
    badge: '/logo.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
    tag: data.tag,
    silent: false, // biarkan sistem memutar suara notifikasi (alarm perangkat)
    requireInteraction: isUrgent ? true : data.requireInteraction === true,
    vibrate: isUrgent
      ? [500, 200, 500, 200, 500, 200, 500, 200, 500, 200, 500, 200, 500, 200, 500, 200, 500, 200, 500, 200, 500, 200, 500, 200, 500, 200, 500, 200, 500, 200, 500, 200, 500]
      : (data.vibrate || [200, 100, 200]),
    renotify: !!data.tag && (isUrgent || data.renotify === true),
    data: { url: data.url || '/', urgent: isUrgent }
  };

  event.waitUntil(
    Promise.all([
      self.registration.showNotification(title, options),
      refreshLiveApiCache(),
      // Halaman yang sedang terbuka langsung membunyikan alarm bila darurat
      isUrgent
        ? self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
            list.forEach((client) => client.postMessage({ type: 'geosiaga-urgent', payload: data }));
          })
        : Promise.resolve()
    ])
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = event.notification.data && event.notification.data.url ? event.notification.data.url : '/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const client of list) {
        if ('focus' in client) {
          client.navigate && client.navigate(url);
          return client.focus();
        }
      }
      return self.clients.openWindow(url);
    })
  );
});
