import { apiCache } from '../utils/apiCache.js';

export const BMKG_WEATHER_SOURCE = 'BMKG (prakiraan cuaca per kelurahan/desa)';

/**
 * Pembanding resmi kartu cuaca: prakiraan BMKG per kelurahan/desa
 * lewat endpoint GeoSiaga /api/bmkg-weather (server memetakan
 * koordinat ke kode wilayah adm4 lalu memanggil API publik BMKG).
 * Gagal/tidak terpetakan -> { available:false, error } jujur,
 * tidak ada angka pengganti.
 */
export async function fetchBmkgWeather(lat, lon, forceRefresh = false) {
  const nLat = Number(lat);
  const nLon = Number(lon);
  if (!Number.isFinite(nLat) || !Number.isFinite(nLon)) {
    return { available: false, source: BMKG_WEATHER_SOURCE, error: 'Koordinat lokasi tidak valid.' };
  }
  const cacheKey = `bmkg_weather_${nLat.toFixed(3)}_${nLon.toFixed(3)}`;
  if (!forceRefresh) {
    const entry = apiCache.getEntry(cacheKey);
    if (entry && Date.now() < entry.expiry) return entry.data;
  }
  try {
    const res = await fetch(`/api/bmkg-weather?lat=${nLat}&lon=${nLon}`, {
      headers: { Accept: 'application/json' },
      signal:
        typeof AbortSignal !== 'undefined' && AbortSignal.timeout
          ? AbortSignal.timeout(10000)
          : undefined
    });
    const data = await res.json().catch(() => null);
    if (!data || typeof data !== 'object') {
      return { available: false, source: BMKG_WEATHER_SOURCE, error: 'Respons BMKG tidak bisa dibaca.' };
    }
    // Cache hanya hasil tersedia; kegagalan boleh dicoba lagi lebih cepat.
    if (data.available) apiCache.set(cacheKey, data, 30 * 60 * 1000);
    return data;
  } catch (error) {
    return {
      available: false,
      source: BMKG_WEATHER_SOURCE,
      error: `Prakiraan BMKG belum bisa dimuat (${error.message}).`
    };
  }
}
