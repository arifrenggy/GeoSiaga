/**
 * Pendaftaran Web Push GeoSiaga — notifikasi peringatan dini berbasis daerah.
 * Dipanggil setelah warga mengizinkan notifikasi; kirim juga kota warga
 * supaya server hanya menyiram peringatan yang relevan dengan daerahnya.
 */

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
    const res = await fetch('/api/push/public-key', {
      signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(8000) : undefined
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data.publicKey || null;
  } catch {
    return null;
  }
}

/**
 * Mendaftarkan perangkat ini ke server peringatan dini.
 * @param {Object} city { name, province, lat, lon }
 * @returns {Promise<{ok: boolean, reason?: string}>}
 */
export async function registerDisasterPush(city) {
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

    const res = await fetch('/api/push/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subscription: sub.toJSON(),
        city: { name: city.name, province: city.province || '', lat: city.lat, lon: city.lon }
      }),
      signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(8000) : undefined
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
