import { apiCache } from '../utils/apiCache.js';
import { makeMeta, withMeta } from '../utils/dataMeta.js';

/** Data cache segar dengan metadata aslinya, atau null bila tidak ada/kedaluwarsa. */
export function freshCached(cacheKey, source) {
  const entry = apiCache.getEntry(cacheKey);
  if (!entry || Date.now() >= entry.expiry) return null;
  const meta = makeMeta({
    ...(entry.data?.meta || {}),
    source: entry.data?.meta?.source || source,
    fetchedAt: entry.data?.meta?.fetchedAt || entry.cachedAt,
    stale: false,
    error: null
  });
  return withMeta(entry.data, meta);
}

/**
 * Fallback jujur saat sumber gagal: data terakhir dari cache ditandai stale
 * (bila sudah melewati TTL) beserta waktu terakhir berhasil diambil.
 * Mengembalikan null bila tidak pernah ada data.
 */
export function staleFallback(cacheKey, source, error) {
  const entry = apiCache.getStale(cacheKey);
  if (!entry) return null;
  const meta = makeMeta({
    ...(entry.data?.meta || {}),
    source: entry.data?.meta?.source || source,
    fetchedAt: entry.data?.meta?.fetchedAt || entry.cachedAt,
    stale: entry.stale,
    error: error?.message || String(error || 'Sumber data tidak terhubung')
  });
  return withMeta(entry.data, meta);
}

/**
 * Koordinat valid sebagai { lat, lon }, atau null bila tidak valid.
 * Sengaja TIDAK ada fallback ke kota lain (dulu Jakarta): data kota lain
 * yang tampil seolah data lokasi pengguna lebih menyesatkan daripada
 * status "lokasi belum valid". Pemanggil wajib menangani null.
 * null/undefined/string kosong/boolean ditolak (Number(null) === 0 dan
 * Number('') === 0 bukan koordinat yang diberikan pengguna).
 */
export function validLatLon(lat, lon) {
  const parse = (value) => {
    if (value === null || value === undefined || typeof value === 'boolean') return NaN;
    if (typeof value === 'string' && value.trim() === '') return NaN;
    return Number(value);
  };
  const nLat = parse(lat);
  const nLon = parse(lon);
  if (!Number.isFinite(nLat) || nLat < -90 || nLat > 90) return null;
  if (!Number.isFinite(nLon) || nLon < -180 || nLon > 180) return null;
  return { lat: nLat, lon: nLon };
}
