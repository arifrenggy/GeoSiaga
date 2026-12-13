export const config = {
  runtime: 'edge'
};

/**
 * Proxy fasilitas terdekat: rumah sakit, pemadam kebakaran, polisi, dan
 * titik kumpul evakuasi/pos tanggap bencana (hanya bila tag OSM-nya ada)
 * dari OpenStreetMap lewat Overpass API.
 *
 * Kenapa proxy server, bukan langsung dari klien (keputusan batch 5):
 * - Rate-limit Overpass: satu query gabungan radius 10 km per titik
 *   bulat, hasil di-cache bersama 12 jam di server, permintaan serentak
 *   ke titik sama digabung (in-flight dedupe), dan endpoint ini dibatasi
 *   per IP di server/rateLimit.mjs. Pengguna sekota tidak membebani
 *   Overpass berulang-ulang.
 * - Keamanan: klien hanya mengirim lat/lon; query Overpass adalah
 *   templat tetap server (buildOverpassQuery) dengan koordinat hasil
 *   validasi wilayah Indonesia, jadi endpoint ini bukan proxy bebas.
 * - Identifikasi: server mengirim User-Agent GeoSiaga ke Overpass
 *   sesuai etika pemakaian; peramban tidak bisa mengubah header itu.
 * - CORS: klien memanggil same-origin /api/facilities.
 *
 * Privasi: koordinat yang diterima sudah dibulatkan klien ke 3 angka
 * desimal (±100 m) dan dibulatkan lagi di sini. Koordinat tidak dicatat
 * ke log dan tidak disimpan; cache hanya berisi hasil fasilitas per
 * titik bulat. UI menjelaskan pengiriman ini sebelum pengguna menekan
 * tombol cari.
 *
 * Kejujuran: kegagalan Overpass dikembalikan sebagai error apa adanya
 * (atau cache lama berlabel stale + waktu ambil asli), hasil kosong
 * ditegaskan bukan berarti tidak ada fasilitas sungguhan.
 */

import {
  FACILITIES_CACHE_TTL_MS,
  FACILITIES_COMPLETENESS_NOTE,
  FACILITIES_RADIUS_M,
  FACILITIES_SOURCE,
  FACILITIES_SOURCE_URL,
  buildOverpassQuery,
  facilitiesCacheKey,
  normalizeFacilitiesCenter,
  parseOverpassFacilities
} from '../src/utils/facilities.js';

export const DEFAULT_OVERPASS_URL = 'https://overpass-api.de/api/interpreter';
// Cermin publik Overpass sebagai cadangan bila server utama penuh (502/429)
// atau timeout. Dicoba berurutan, hasil sukses pertama yang dipakai dan
// di-cache 12 jam, jadi beban tambahan ke cermin sangat kecil.
export const OVERPASS_MIRROR_URLS = [
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter'
];
const OVERPASS_TIMEOUT_MS = 15000;
const MAX_CACHE_ENTRIES = 500;

/** URL Overpass dari env bila valid (https), selain itu bawaan publik. */
export function resolveOverpassUrl(envValue) {
  if (typeof envValue === 'string' && envValue.trim()) {
    try {
      const url = new URL(envValue.trim());
      if (url.protocol === 'https:') return url.toString();
    } catch {
      // Env rusak: pakai bawaan, jangan gagalkan fitur.
    }
  }
  return DEFAULT_OVERPASS_URL;
}

function json(body, status = 200, cacheControl = 'no-store') {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Cache-Control': cacheControl
    }
  });
}

function successBody(entry, { cached }) {
  return {
    available: true,
    source: FACILITIES_SOURCE,
    sourceUrl: FACILITIES_SOURCE_URL,
    fetchedAt: entry.fetchedAt,
    center: entry.center,
    radiusM: entry.radiusM,
    stale: entry.stale === true,
    cached,
    facilities: entry.facilities,
    note: FACILITIES_COMPLETENESS_NOTE
  };
}

/**
 * Buat handler fasilitas. fetchImpl/now/cache bisa disuntik untuk
 * pengujian tanpa jaringan sungguhan.
 */
export function createFacilitiesHandler({
  fetchImpl,
  now = () => Date.now(),
  cache = new Map(),
  overpassUrl
} = {}) {
  const inFlight = new Map();
  const configuredUrl =
    overpassUrl ||
    (typeof process !== 'undefined' ? process.env?.OVERPASS_API_URL : undefined);
  // Env eksplisit dihormati sebagai satu-satunya endpoint; tanpa env, coba
  // server utama lalu cermin publik berurutan.
  const endpoints = configuredUrl
    ? [resolveOverpassUrl(configuredUrl)]
    : [DEFAULT_OVERPASS_URL, ...OVERPASS_MIRROR_URLS];

  function pruneCache() {
    if (cache.size <= MAX_CACHE_ENTRIES) return;
    const nowMs = now();
    for (const [key, entry] of cache) {
      if (nowMs - Date.parse(entry.fetchedAt) >= FACILITIES_CACHE_TTL_MS) cache.delete(key);
    }
    while (cache.size > MAX_CACHE_ENTRIES) {
      cache.delete(cache.keys().next().value);
    }
  }

  async function queryOverpass(center) {
    let last = null;
    for (const endpoint of endpoints) {
      const result = await queryOverpassOnce(endpoint, center);
      if (result.ok) return result;
      last = result;
      // Hanya kegagalan ketersediaan yang layak dicoba ke cermin berikutnya.
      if (![502, 503, 504].includes(result.status)) return result;
    }
    return last;
  }

  async function queryOverpassOnce(endpoint, center) {
    const query = buildOverpassQuery(center.lat, center.lon, FACILITIES_RADIUS_M);
    const doFetch = fetchImpl || fetch;
    let response;
    try {
      response = await doFetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8',
          Accept: 'application/json',
          'User-Agent': 'GeoSiaga/1.2 (aplikasi kesiapsiagaan bencana Indonesia; fasilitas terdekat)'
        },
        body: `data=${encodeURIComponent(query)}`,
        signal:
          typeof AbortSignal !== 'undefined' && AbortSignal.timeout
            ? AbortSignal.timeout(OVERPASS_TIMEOUT_MS)
            : undefined
      });
    } catch (error) {
      const timeout = error?.name === 'TimeoutError' || error?.name === 'AbortError';
      return {
        ok: false,
        status: timeout ? 504 : 502,
        error: timeout
          ? 'Pencarian fasilitas ke OpenStreetMap/Overpass kehabisan waktu (timeout). Ini bukan berarti tidak ada fasilitas; coba lagi nanti.'
          : 'OpenStreetMap/Overpass tidak bisa dihubungi dari server GeoSiaga. Ini bukan berarti tidak ada fasilitas; coba lagi nanti.'
      };
    }

    if (response.status === 429) {
      return {
        ok: false,
        status: 503,
        error:
          'Layanan OpenStreetMap/Overpass sedang membatasi permintaan (rate limit). Tunggu beberapa menit lalu coba lagi; ini bukan berarti tidak ada fasilitas.'
      };
    }
    if (!response.ok) {
      return {
        ok: false,
        status: 502,
        error: `OpenStreetMap/Overpass mengembalikan status ${response.status}. Ini bukan berarti tidak ada fasilitas; coba lagi nanti.`
      };
    }

    let payload;
    try {
      payload = await response.json();
    } catch {
      return {
        ok: false,
        status: 502,
        error:
          'Respons OpenStreetMap/Overpass tidak bisa dibaca. Data tidak ditampilkan agar tidak menyesatkan; coba lagi nanti.'
      };
    }

    const facilities = parseOverpassFacilities(payload, center);
    if (!facilities) {
      return {
        ok: false,
        status: 502,
        error:
          'Format data OpenStreetMap/Overpass tidak dikenali. Data tidak ditampilkan agar tidak menyesatkan; coba lagi nanti.'
      };
    }
    // Overpass bisa mengembalikan hasil parsial dengan remark timeout.
    const remark = typeof payload.remark === 'string' ? payload.remark : '';
    if (/timed out|timeout/i.test(remark) && facilities.length === 0) {
      return {
        ok: false,
        status: 504,
        error:
          'Pencarian fasilitas ke OpenStreetMap/Overpass kehabisan waktu (timeout). Ini bukan berarti tidak ada fasilitas; coba lagi nanti.'
      };
    }

    return {
      ok: true,
      entry: {
        key: facilitiesCacheKey(center.lat, center.lon),
        center,
        radiusM: FACILITIES_RADIUS_M,
        fetchedAt: new Date(now()).toISOString(),
        stale: false,
        facilities
      },
      partial: /timed out|timeout/i.test(remark)
    };
  }

  return async function facilitiesHandler(request) {
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, OPTIONS'
        }
      });
    }
    if (request.method !== 'GET') {
      return json({ available: false, error: 'Metode tidak didukung' }, 405);
    }

    const url = new URL(request.url);
    const center = normalizeFacilitiesCenter(
      url.searchParams.get('lat'),
      url.searchParams.get('lon')
    );
    if (!center) {
      return json(
        {
          available: false,
          error:
            'Koordinat tidak valid atau berada di luar wilayah Indonesia. Fasilitas terdekat hanya dicari untuk lokasi di Indonesia.'
        },
        400
      );
    }

    const key = facilitiesCacheKey(center.lat, center.lon);
    const cachedEntry = cache.get(key);
    const cacheAgeMs = cachedEntry ? now() - Date.parse(cachedEntry.fetchedAt) : Infinity;
    if (cachedEntry && cacheAgeMs >= 0 && cacheAgeMs < FACILITIES_CACHE_TTL_MS) {
      return json(successBody(cachedEntry, { cached: true }), 200, 'public, max-age=900');
    }

    // Gabungkan permintaan serentak ke titik yang sama menjadi satu
    // query Overpass, agar lonjakan pengguna tidak menembus rate limit.
    if (!inFlight.has(key)) {
      inFlight.set(
        key,
        queryOverpass(center).finally(() => inFlight.delete(key))
      );
    }
    const result = await inFlight.get(key);

    if (!result.ok) {
      // Cache lama lebih baik daripada kosong, asal jujur: stale=true dan
      // fetchedAt asli, tidak pernah disajikan sebagai data segar.
      if (cachedEntry) {
        return json(
          {
            ...successBody({ ...cachedEntry, stale: true }, { cached: true }),
            note:
              `Sumber OpenStreetMap/Overpass sedang tidak bisa dihubungi (${result.error}) ` +
              `Menampilkan hasil tersimpan dari ${cachedEntry.fetchedAt}; fasilitas bisa sudah berubah. ` +
              FACILITIES_COMPLETENESS_NOTE
          },
          200,
          'no-store'
        );
      }
      return json({ available: false, error: result.error }, result.status);
    }

    cache.set(key, result.entry);
    pruneCache();
    const body = successBody(result.entry, { cached: false });
    if (result.partial) {
      body.note =
        'Pencarian ke OpenStreetMap/Overpass kehabisan waktu di tengah jalan, jadi daftar ini mungkin belum lengkap. ' +
        FACILITIES_COMPLETENESS_NOTE;
    }
    return json(body, 200, 'public, max-age=900');
  };
}

export default createFacilitiesHandler();
