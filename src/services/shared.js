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
    error: error?.message || String(error || 'Sumber tidak terhubung')
  });
  return withMeta(entry.data, meta);
}

export function validLatLon(lat, lon, fallbackLat = -6.2088, fallbackLon = 106.8456) {
  const nLat = Number(lat);
  const nLon = Number(lon);
  return {
    lat: Number.isFinite(nLat) && nLat >= -90 && nLat <= 90 ? nLat : fallbackLat,
    lon: Number.isFinite(nLon) && nLon >= -180 && nLon <= 180 ? nLon : fallbackLon
  };
}
