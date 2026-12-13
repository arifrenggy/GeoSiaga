/**
 * Pendaftaran Web Push GeoSiaga — notifikasi peringatan dini berbasis daerah.
 * Dipanggil setelah warga mengizinkan notifikasi; kirim juga kota warga
 * supaya server hanya menyiram peringatan yang relevan dengan daerahnya.
 *
 * Kontrak server:
 * - POST /api/push/subscribe { subscription, city, locations (maks 5), preferences }
 * - POST /api/push/history { endpoint } -> { ok, history: [...] }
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
