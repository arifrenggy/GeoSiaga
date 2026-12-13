/**
 * Persistent Client-side API Cache with TTL (Time To Live)
 * Uses in-memory Map + localStorage for instant offline & cross-session use.
 *
 * Dua jalur baca yang sengaja dibedakan:
 * - get(key): hanya data segar (belum melewati TTL), selain itu null.
 * - getStale(key): data terakhir apa adanya beserta cachedAt, untuk fallback
 *   jujur saat sumber gagal. Pemanggil WAJIB menandainya stale di UI.
 * Entri kedaluwarsa tidak dihapus oleh get(), supaya fallback masih bisa
 * memakainya; entri rusak/tidak valid yang dibersihkan.
 */

const memoryCache = new Map();
const DEFAULT_TTL_MS = 60 * 1000; // 1 menit, agar data ikut segar tiap penyegaran otomatis
const PREFIX = 'geosiaga_cache_';

function isValidEntry(item) {
  return Boolean(
    item &&
    typeof item === 'object' &&
    'data' in item &&
    Number.isFinite(item.expiry)
  );
}

function readLocal(key) {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = localStorage.getItem(PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!isValidEntry(parsed)) {
      localStorage.removeItem(PREFIX + key);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function readEntry(key) {
  const memItem = memoryCache.get(key);
  if (isValidEntry(memItem)) return memItem;
  if (memItem) memoryCache.delete(key);
  const local = readLocal(key);
  if (local) memoryCache.set(key, local);
  return local;
}

export const apiCache = {
  /** Entri mentah { data, expiry, cachedAt } atau null. */
  getEntry(key) {
    return readEntry(key);
  },

  /** Hanya data segar; data kedaluwarsa dikembalikan sebagai null (tidak dihapus). */
  get(key) {
    const entry = readEntry(key);
    if (!entry) return null;
    return Date.now() < entry.expiry ? entry.data : null;
  },

  /**
   * Data terakhir beserta umur cache, untuk fallback saat sumber gagal.
   * @returns {{data: any, cachedAt: string|null, expiry: number, stale: boolean}|null}
   */
  getStale(key, { maxAgeMs = 24 * 3600 * 1000 } = {}) {
    const entry = readEntry(key);
    if (!entry) return null;
    const cachedAtMs = entry.cachedAt ? Date.parse(entry.cachedAt) : NaN;
    if (Number.isFinite(cachedAtMs) && Date.now() - cachedAtMs > maxAgeMs) return null;
    return {
      data: entry.data,
      cachedAt: entry.cachedAt || null,
      expiry: entry.expiry,
      stale: Date.now() >= entry.expiry
    };
  },

  set(key, data, ttlMs = DEFAULT_TTL_MS) {
    if (data === null || data === undefined) return;
    const item = {
      data,
      expiry: Date.now() + ttlMs,
      cachedAt: new Date().toISOString()
    };

    memoryCache.set(key, item);

    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        localStorage.setItem(PREFIX + key, JSON.stringify(item));
      }
    } catch {
      // Auto-cleanup oldest cache items if quota exceeded
      try {
        if (typeof window !== 'undefined' && window.localStorage) {
          const keys = Object.keys(localStorage).filter((k) => k.startsWith(PREFIX));
          keys.slice(0, 10).forEach((k) => localStorage.removeItem(k));
          localStorage.setItem(PREFIX + key, JSON.stringify(item));
        }
      } catch { /* cache bersifat pelengkap */ }
    }
  },

  clear() {
    memoryCache.clear();
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const keys = Object.keys(localStorage).filter((k) => k.startsWith(PREFIX));
        keys.forEach((k) => localStorage.removeItem(k));
      }
    } catch { /* abaikan */ }
  }
};
