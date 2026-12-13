const CACHE_NAME = 'geosiaga-v113-kepercayaan-data';
const TILE_CACHE = 'geosiaga-tiles-v1';
const TILE_CACHE_MAX = 300;
const STATIC_ASSETS = [
  '/',
  '/index.html',
  '/leaf.svg',
  '/manifest.webmanifest'
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.map((k) => {
          if (k !== CACHE_NAME && k !== TILE_CACHE) {
            console.log('[SW] Cleared old cache:', k);
            return caches.delete(k);
          }
        })
      )
    )
  );
  self.clients.claim();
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
          return caches.match('/index.html');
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
    icon: '/leaf.svg',
    badge: '/leaf.svg',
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
