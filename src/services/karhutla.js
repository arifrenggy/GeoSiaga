import { apiCache } from '../utils/apiCache.js';
import { calculateFdrs, getNearbyHotspots } from '../utils/karhutla.js';
import { combineMeta, makeMeta, withMeta } from '../utils/dataMeta.js';
import { freshCached, staleFallback, validLatLon } from './shared.js';

export const KARHUTLA_SOURCE = 'NASA FIRMS';

/**
 * Layanan data Karhutla (Kebakaran Hutan & Lahan)
 * - Estimasi kerawanan dari cuaca lokal (Open-Meteo), bukan FDRS resmi BMKG.
 * - Hotspot satelit NASA FIRMS via /api/hotspots, metadata stale/fetchedAt
 *   dari server diteruskan apa adanya ke UI.
 */
export async function fetchKarhutlaData(lat, lon, weatherData, forceRefresh = false) {
  const { lat: safeLat, lon: safeLon } = validLatLon(lat, lon);
  const cacheKey = `karhutla_${safeLat.toFixed(2)}_${safeLon.toFixed(2)}`;

  if (!forceRefresh) {
    const cached = freshCached(cacheKey, KARHUTLA_SOURCE);
    if (cached) {
      // Estimasi kerawanan mengikuti cuaca terbaru, bukan cuaca saat cache dibuat.
      return { ...cached, fdrs: calculateFdrs(weatherData) };
    }
  }

  const fdrs = calculateFdrs(weatherData);
  let satellite = {
    available: false,
    hotspots: [],
    totalDetected: 0,
    error: null,
    meta: makeMeta({ source: KARHUTLA_SOURCE, error: 'Data hotspot satelit belum dimuat' })
  };

  try {
    const res = await fetch('/api/hotspots', {
      headers: { Accept: 'application/json' },
      signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(10000) : undefined
    });
    const data = await res.json().catch(() => null);
    if (res.ok && data?.available && Array.isArray(data.hotspots)) {
      let hotspots = data.hotspots;
      if (data.v === 2) {
        const sats = data.satellites || [];
        hotspots = data.hotspots
          .filter((row) => Array.isArray(row))
          .map(([hLat, hLon, acqDate, acqTime, satIdx, conf, frpMw, brightnessK]) => ({
            lat: Number(hLat),
            lon: Number(hLon),
            acqDate,
            acqTime,
            satellite: sats[satIdx] || 'VIIRS SNPP',
            confidenceRaw: conf === 2 ? 'h' : conf === 1 ? 'n' : 'l',
            confidence: conf === 2 ? 'Tinggi' : conf === 1 ? 'Sedang' : 'Rendah',
            frpMw,
            brightnessK
          }));
      }
      satellite = {
        available: true,
        hotspots,
        // Satu definisi: jumlah titik yang benar-benar dikirim ke klien.
        totalDetected: hotspots.length,
        totalMentah: Number.isFinite(data.totalMentah) ? data.totalMentah : null,
        error: null,
        meta: makeMeta({
          source: data.source ? `NASA FIRMS (${data.source})` : KARHUTLA_SOURCE,
          fetchedAt: data.fetchedAt || null,
          stale: Boolean(data.stale),
          partial: Boolean(data.partial),
          note: data.catatan || null,
          error: data.stale ? (data.catatan || 'Menampilkan data satelit terakhir yang tersimpan') : null
        })
      };
    } else {
      throw new Error(data?.error || `Endpoint hotspot merespons status ${res.status}`);
    }
  } catch (err) {
    // Sumber gagal: pakai hasil satelit terakhir dari cache, ditandai stale.
    const fallback = staleFallback(cacheKey, KARHUTLA_SOURCE, err);
    if (fallback?.available) {
      return { ...fallback, fdrs };
    }
    satellite.error = err.message;
    satellite.meta = makeMeta({ source: KARHUTLA_SOURCE, error: err.message });
  }

  const hotspotInfo = getNearbyHotspots(satellite.hotspots, safeLat, safeLon);
  const meta = combineMeta(
    [satellite.meta, weatherData?.meta].filter(Boolean),
    KARHUTLA_SOURCE
  );
  // Waktu kesegaran kartu karhutla adalah waktu data satelit, bukan cuaca.
  meta.fetchedAt = satellite.meta.fetchedAt;
  meta.stale = satellite.meta.stale;
  meta.partial = satellite.meta.partial;
  meta.error = satellite.meta.error;

  const result = withMeta({
    available: satellite.available,
    error: satellite.error,
    totalDetected: satellite.totalDetected,
    totalMentah: satellite.totalMentah ?? null,
    // Kompatibilitas lama: lastSync kini waktu pengambilan data dari server.
    lastSync: satellite.meta.fetchedAt,
    fdrs,
    nearest: hotspotInfo.nearest,
    nearbyList: hotspotInfo.nearbyList,
    allHotspots: hotspotInfo.allHotspots,
    totalInIndo: hotspotInfo.totalInIndo
  }, meta);

  // Hasil gagal tidak di-cache sebagai segar, agar pemulihan tidak tertunda.
  if (satellite.available && !satellite.meta.stale) {
    apiCache.set(cacheKey, result, 60 * 1000);
  }
  return result;
}
