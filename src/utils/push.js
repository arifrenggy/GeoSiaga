/**
 * Pendaftaran Web Push GeoSiaga — notifikasi peringatan dini berbasis daerah.
 * Dipanggil setelah warga mengizinkan notifikasi; kirim juga kota warga
 * supaya server hanya menyiram peringatan yang relevan dengan daerahnya.
 *
 * Kontrak server:
 * - POST /api/push/subscribe { subscription, city, locations (maks 5), preferences }
 * - POST /api/push/history { endpoint } -> { ok, history: [...] }
 * - POST /api/push/subscription-health { endpoint } -> { ok, health }
 * - POST /api/push/self-test { endpoint } -> uji alarm ke perangkat ini saja
 */

import {
  normalizeFavoriteLocations,
  normalizeNotificationPreferences
} from './notificationPrefs.js';

function timeoutSignal(ms = 8000) {
  return typeof AbortSignal !== 'undefined' && AbortSignal.timeout
    ? AbortSignal.timeout(ms)
    : undefined;
}

export function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) outputArray[i] = rawData.charCodeAt(i);
  return outputArray;
}

/** Bandingkan kunci VAPID server (base64url) dengan applicationServerKey subscription. */
export function isSameApplicationServerKey(subscription, publicKey) {
  try {
    const current = subscription?.options?.applicationServerKey;
    if (!current || !publicKey) return false;
    const expected = urlBase64ToUint8Array(publicKey);
    const actual = new Uint8Array(current);
    if (actual.length !== expected.length) return false;
    return actual.every((byte, i) => byte === expected[i]);
  } catch {
    return false;
  }
}

async function getServerPublicKey() {
  try {
    const res = await fetch('/api/push/public-key', { signal: timeoutSignal() });
    if (!res.ok) return null;
    const data = await res.json();
    return data.publicKey || null;
  } catch {
    return null;
  }
}

/**
 * Mendaftarkan perangkat ini ke server peringatan dini.
 * @param {Object} city { name, province, lat, lon } lokasi saat ini
 * @param {Object} [options]
 * @param {Array} [options.locations] lokasi favorit (maks 5) selain kota saat ini
 * @param {Object} [options.preferences] { types, quietHours } — lihat notificationPrefs.js
 * @returns {Promise<{ok: boolean, reason?: string}>}
 */
export async function registerDisasterPush(city, options = {}) {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator) || !('PushManager' in window)) {
    return { ok: false, reason: 'unsupported' };
  }
  if (!city || !Number.isFinite(city.lat) || !Number.isFinite(city.lon)) {
    return { ok: false, reason: 'no-city' };
  }

  const publicKey = await getServerPublicKey();
  if (!publicKey) {
    return { ok: false, reason: 'server-off' };
  }

  try {
    const registration = await navigator.serviceWorker.register('/sw.js');
    await navigator.serviceWorker.ready;

    let sub = await registration.pushManager.getSubscription();

    // Hanya daftar ulang bila kunci server benar-benar berganti.
    if (sub && !isSameApplicationServerKey(sub, publicKey)) {
      await sub.unsubscribe();
      sub = null;
    }

    if (!sub) {
      sub = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey)
      });
    }

    const payload = {
      subscription: sub.toJSON(),
      city: { name: city.name, province: city.province || '', lat: city.lat, lon: city.lon }
    };
    // Hanya sertakan bila pemanggil memberikannya, agar pemanggil lama tetap
    // mengirim bentuk lama persis; nilai selalu dinormalisasi ke kontrak.
    if (options && options.locations !== undefined) {
      payload.locations = normalizeFavoriteLocations(options.locations);
    }
    if (options && options.preferences !== undefined) {
      payload.preferences = normalizeNotificationPreferences(options.preferences);
    }

    const res = await fetch('/api/push/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: timeoutSignal()
    });
    if (!res.ok) return { ok: false, reason: 'server-error' };
    rememberEndpointFingerprint(sub.endpoint);
    return { ok: true };
  } catch (err) {
    console.warn('Push register gagal:', err.message);
    return { ok: false, reason: 'error' };
  }
}

export async function unregisterDisasterPush() {
  try {
    const registration = await navigator.serviceWorker.ready;
    const sub = await registration.pushManager.getSubscription();
    if (sub) {
      await fetch('/api/push/unsubscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ endpoint: sub.endpoint })
      });
      await sub.unsubscribe();
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Endpoint push perangkat ini, atau null bila belum terdaftar/tidak didukung.
 * Memakai getRegistration (bukan serviceWorker.ready) agar tidak menggantung
 * bila service worker belum terdaftar.
 */
export async function getPushEndpoint() {
  try {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator) || !('PushManager' in window)) {
      return null;
    }
    const registration = await navigator.serviceWorker.getRegistration();
    if (!registration?.pushManager) return null;
    const sub = await registration.pushManager.getSubscription();
    return sub?.endpoint || null;
  } catch {
    return null;
  }
}

/** Bersihkan riwayat dari server: hanya field kontrak, sebagai teks. */
export function normalizeAlertHistory(input) {
  if (!Array.isArray(input)) return [];
  const text = (value) => (typeof value === 'string' ? value : value == null ? '' : String(value));
  return input
    .filter((item) => item && typeof item === 'object')
    .map((item) => ({
      id: item.id == null ? null : text(item.id),
      type: text(item.type),
      title: text(item.title),
      body: text(item.body),
      city: text(item.city),
      source: text(item.source),
      reason: text(item.reason),
      createdAt: text(item.createdAt)
    }));
}

/**
 * Riwayat peringatan yang pernah dikirim ke perangkat ini.
 * @param {string} [endpoint] bila kosong, diambil dari subscription perangkat ini
 * @returns {Promise<{ok: boolean, reason?: string, history: Array}>}
 *   reason: 'no-subscription' | 'server-error' | 'network'
 */
export async function fetchAlertHistory(endpoint) {
  const target = endpoint || (await getPushEndpoint());
  if (!target) return { ok: false, reason: 'no-subscription', history: [] };
  try {
    const res = await fetch('/api/push/history', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint: target }),
      signal: timeoutSignal()
    });
    if (!res.ok) return { ok: false, reason: 'server-error', status: res.status, history: [] };
    const data = await res.json().catch(() => null);
    if (!data || data.ok !== true || !Array.isArray(data.history)) {
      return { ok: false, reason: 'server-error', status: res.status, history: [] };
    }
    return { ok: true, history: normalizeAlertHistory(data.history) };
  } catch {
    return { ok: false, reason: 'network', history: [] };
  }
}

// --- Kesehatan langganan & uji alarm mandiri (batch 3) ---

const ENDPOINT_FINGERPRINT_KEY = 'geosiaga-push-endpoint-fp';

/**
 * Sidik jari endpoint (cyrb53 ganda, bukan endpoint aslinya) untuk
 * mendeteksi endpoint berubah karena browser merotasi langganan.
 * Disimpan lokal di perangkat ini saja.
 */
export function endpointFingerprint(endpoint) {
  if (typeof endpoint !== 'string' || !endpoint) return null;
  const hash = (seed) => {
    let h1 = 0xdeadbeef ^ seed;
    let h2 = 0x41c6ce57 ^ seed;
    for (let i = 0; i < endpoint.length; i++) {
      const ch = endpoint.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
  };
  return hash(0) + hash(1);
}

export function rememberEndpointFingerprint(endpoint) {
  const fingerprint = endpointFingerprint(endpoint);
  if (!fingerprint) return null;
  try {
    localStorage.setItem(ENDPOINT_FINGERPRINT_KEY, fingerprint);
  } catch { /* penyimpanan lokal tidak tersedia: deteksi perubahan dilewati */ }
  return fingerprint;
}

export function storedEndpointFingerprint() {
  try {
    return localStorage.getItem(ENDPOINT_FINGERPRINT_KEY) || null;
  } catch {
    return null;
  }
}

/**
 * 'same' | 'changed' | 'unknown' (belum ada sidik jari tersimpan, mis.
 * pengguna lama sebelum fitur ini — jangan menuduh berubah).
 */
export function detectEndpointChange(endpoint, storedFingerprint) {
  const current = endpointFingerprint(endpoint);
  if (!current || !storedFingerprint) return 'unknown';
  return current === storedFingerprint ? 'same' : 'changed';
}

/** Bersihkan kesehatan langganan dari server: hanya field kontrak. */
export function normalizeSubscriptionHealth(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const timeOrNull = (v) =>
    typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : null;
  return {
    registered: input.registered === true,
    lastDeliveredAt: timeOrNull(input.lastDeliveredAt),
    lastDeliveryKind: typeof input.lastDeliveryKind === 'string' ? input.lastDeliveryKind : null,
    cityName: typeof input.city?.name === 'string' ? input.city.name : null,
    locationsCount: Number.isFinite(input.locationsCount) ? input.locationsCount : 0,
    updatedAt: timeOrNull(input.updatedAt)
  };
}

/**
 * Kesehatan langganan perangkat ini dari server.
 * @returns {Promise<{ok: boolean, reason?: string, health: Object|null, endpoint: string|null}>}
 */
export async function fetchSubscriptionHealth(endpoint) {
  const target = endpoint || (await getPushEndpoint());
  if (!target) return { ok: false, reason: 'no-subscription', health: null, endpoint: null };
  try {
    const res = await fetch('/api/push/subscription-health', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint: target }),
      signal: timeoutSignal()
    });
    if (!res.ok) return { ok: false, reason: 'server-error', status: res.status, health: null, endpoint: target };
    const data = await res.json().catch(() => null);
    const health = normalizeSubscriptionHealth(data?.health);
    if (!data || data.ok !== true || !health) {
      return { ok: false, reason: 'server-error', status: res.status, health: null, endpoint: target };
    }
    return { ok: true, health, endpoint: target };
  } catch {
    return { ok: false, reason: 'network', health: null, endpoint: target };
  }
}

/**
 * Minta server mengirim satu uji alarm berlabel UJI ke perangkat ini saja.
 * Server membatasi ketat (3/jam per perangkat); respons 429 membawa retryAfter.
 */
export async function requestSelfTestAlarm(endpoint) {
  const target = endpoint || (await getPushEndpoint());
  if (!target) return { ok: false, reason: 'no-subscription' };
  try {
    const res = await fetch('/api/push/self-test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint: target }),
      signal: timeoutSignal(15000)
    });
    const data = await res.json().catch(() => null);
    if (res.ok && data?.ok === true) return { ok: true, sentAt: data.sentAt || null };
    return {
      ok: false,
      reason: res.status === 429 ? 'rate-limited' : res.status === 404 ? 'not-registered' : 'server-error',
      status: res.status,
      retryAfter: Number.isFinite(data?.retryAfter) ? data.retryAfter : null,
      message: typeof data?.error === 'string' ? data.error : null
    };
  } catch {
    return { ok: false, reason: 'network' };
  }
}
