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

import { LOCAL_FACILITY_PACKS } from './facilities-local.js';
import {
  FACILITIES_CACHE_TTL_MS,
  FACILITIES_COMPLETENESS_NOTE,
  FACILITIES_RADIUS_M,
  FACILITIES_SOURCE,
  FACILITIES_SOURCE_URL,
  buildOverpassQuery,
  facilitiesCacheKey,
  haversineKm,
  normalizeFacilitiesCenter,
  parseOverpassFacilities
} from '../src/utils/facilities.js';

export const DEFAULT_OVERPASS_URL = 'https://overpass-api.de/api/interpreter';
// Cermin publik Overpass GLOBAL sebagai cadangan bila server utama penuh
// (502/429), timeout, atau membalas halaman error bukan JSON. Dicoba
// berurutan dalam satu anggaran waktu total, hasil sukses pertama yang
// dipakai dan di-cache 12 jam, jadi beban tambahan ke cermin sangat kecil.
// Catatan 2026-12-16: overpass-api.de penuh (502 teks), kumi.systems dan
// private.coffee membalas HTTP 200 berisi halaman error HTML (basis data
// cermin rusak), sedangkan overpass.openstreetmap.fr sehat dan global.
// Cermin ekstrak regional (mis. osm.ch, atownsend, maprva) SENGAJA tidak
// dipakai: mereka membalas daftar kosong untuk Indonesia, yang akan
// menyamar sebagai "tidak ada fasilitas".
export const OVERPASS_MIRROR_URLS = [
  'https://overpass.openstreetmap.fr/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter'
];
// Anggaran waktu: klien menyerah pada 30 detik, jadi total semua cermin
// dibatasi 24 detik dan tiap percobaan maks 8 detik. Timeout query
// Overpass selalu di bawah batas fetch percobaan itu.
export const OVERPASS_TOTAL_BUDGET_MS = 24000;
export const OVERPASS_ATTEMPT_TIMEOUT_MS = 8000;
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
    source: entry.source || FACILITIES_SOURCE,
    sourceUrl: entry.sourceUrl || FACILITIES_SOURCE_URL,
    fetchedAt: entry.fetchedAt,
    center: entry.center,
    radiusM: entry.radiusM,
    stale: entry.stale === true,
    cached,
    localFallback: entry.localFallback === true,
    facilities: entry.facilities,
    note: entry.note || FACILITIES_COMPLETENESS_NOTE
  };
}

/**
 * Fallback paket lokal wilayah uji (mis. Waingapu) bila semua cermin
 * gagal dan tidak ada cache. Berlabel jelas: source menyebut paket
 * lokal dan fetchedAt adalah tanggal data paket diambil, bukan waktu
 * permintaan. Hanya dipakai bila titik pengguna cukup dekat ke pusat
 * paket agar daftar radius 10 km-nya tetap masuk akal.
 */
export function localPackEntry(center, packs = LOCAL_FACILITY_PACKS) {
  for (const pack of packs) {
    const jarakPusatKm = haversineKm(center.lat, center.lon, pack.center.lat, pack.center.lon);
    if (jarakPusatKm * 1000 > pack.coverageRadiusM) continue;
    const facilities = parseOverpassFacilities({ elements: pack.elements }, center)
      ?.filter((f) => f.distanceKm * 1000 <= FACILITIES_RADIUS_M);
    if (!facilities) continue;
    return {
      key: facilitiesCacheKey(center.lat, center.lon),
      center,
      radiusM: FACILITIES_RADIUS_M,
      fetchedAt: pack.fetchedAt,
      stale: true,
      localFallback: true,
      source: pack.source,
      sourceUrl: FACILITIES_SOURCE_URL,
      note:
        `Layanan OpenStreetMap/Overpass sedang tidak bisa dihubungi, jadi daftar ini ` +
        `memakai paket data lokal wilayah ${pack.label} yang disimpan GeoSiaga ` +
        `(diambil ${pack.fetchedAt.slice(0, 10)}, lisensi ${pack.license}). ` +
        `Fasilitas bisa sudah berubah; perbarui pencarian bila layanan pulih. ` +
        FACILITIES_COMPLETENESS_NOTE,
      facilities
    };
  }
  return null;
}

/**
 * Buat handler fasilitas. fetchImpl/now/cache bisa disuntik untuk
 * pengujian tanpa jaringan sungguhan.
 */
export function createFacilitiesHandler({
  fetchImpl,
  now = () => Date.now(),
  cache = new Map(),
  overpassUrl,
  logger = console,
  localPacks = LOCAL_FACILITY_PACKS
} = {}) {
  const inFlight = new Map();
  const configuredUrl =
    overpassUrl ||
    (typeof process !== 'undefined' ? process.env?.OVERPASS_API_URL : undefined);
  // Env eksplisit dihormati sebagai endpoint pertama, tetapi cermin publik
  // tetap dicoba sesudahnya: env yang mengarah ke endpoint rusak tidak
  // boleh mematikan fallback (dugaan kegagalan lama).
  const endpoints = configuredUrl
    ? [...new Set([resolveOverpassUrl(configuredUrl), ...OVERPASS_MIRROR_URLS])]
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

  // Log per cermin untuk diagnosis: host, status, jenis kegagalan, durasi.
  // Koordinat pengguna TIDAK pernah dicatat.
  function logAttempt(endpoint, outcome) {
    try {
      const host = new URL(endpoint).host;
      logger.warn?.(
        `[facilities] overpass host=${host} hasil=${outcome.kind}` +
          `${outcome.httpStatus ? ` http=${outcome.httpStatus}` : ''} durasiMs=${outcome.durationMs}`
      );
    } catch {
      // Logging tidak boleh menggagalkan fitur.
    }
  }

  async function queryOverpass(center) {
    const deadline = now() + OVERPASS_TOTAL_BUDGET_MS;
    let last = null;
    let rateLimited = null;
    for (const endpoint of endpoints) {
      const remainingMs = deadline - now();
      if (remainingMs < 1500) break;
      const attemptMs = Math.min(OVERPASS_ATTEMPT_TIMEOUT_MS, remainingMs);
      const result = await queryOverpassOnce(endpoint, center, attemptMs);
      logAttempt(endpoint, result);
      if (result.ok) return result;
      if (result.kind === 'rate-limited') {
        // Hormati batas layanan itu: jangan tembak ulang endpoint yang
        // sama. Cermin lain adalah layanan berbeda, boleh dicoba; bila
        // semuanya gagal, pesan rate limit yang disampaikan ke pengguna.
        rateLimited = result;
        last = result;
        continue;
      }
      last = result;
      if (!result.retryable) return result;
    }
    return rateLimited || last;
  }

  async function queryOverpassOnce(endpoint, center, attemptMs) {
    const startedAt = now();
    const done = (result) => ({ ...result, durationMs: Math.max(0, now() - startedAt) });
    const queryTimeoutSec = Math.max(3, Math.floor(attemptMs / 1000) - 1);
    const query = buildOverpassQuery(center.lat, center.lon, FACILITIES_RADIUS_M, queryTimeoutSec);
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
            ? AbortSignal.timeout(attemptMs)
            : undefined
      });
    } catch (error) {
      const timeout = error?.name === 'TimeoutError' || error?.name === 'AbortError';
      return done({
        ok: false,
        retryable: true,
        kind: timeout ? 'timeout' : 'network',
        status: timeout ? 504 : 502,
        error: timeout
          ? 'Pencarian fasilitas ke OpenStreetMap/Overpass kehabisan waktu (timeout). Ini bukan berarti tidak ada fasilitas; coba lagi nanti.'
          : 'OpenStreetMap/Overpass tidak bisa dihubungi dari server GeoSiaga. Ini bukan berarti tidak ada fasilitas; coba lagi nanti.'
      });
    }

    if (response.status === 429) {
      return done({
        ok: false,
        retryable: false,
        kind: 'rate-limited',
        httpStatus: 429,
        status: 503,
        error:
          'Layanan OpenStreetMap/Overpass sedang membatasi permintaan (rate limit). Tunggu beberapa menit lalu coba lagi; ini bukan berarti tidak ada fasilitas.'
      });
    }
    if (!response.ok) {
      return done({
        ok: false,
        retryable: true,
        kind: 'http-error',
        httpStatus: response.status,
        status: 502,
        error: `OpenStreetMap/Overpass mengembalikan status ${response.status}. Ini bukan berarti tidak ada fasilitas; coba lagi nanti.`
      });
    }

    // Cermin rusak bisa membalas HTTP 200 berisi halaman error HTML.
    // Baca sebagai teks dulu: bukan JSON = kegagalan cermin ini, lanjut
    // ke cermin berikutnya, jangan langsung menyerah.
    let payload;
    try {
      payload =
        typeof response.text === 'function'
          ? JSON.parse(await response.text())
          : await response.json();
    } catch {
      return done({
        ok: false,
        retryable: true,
        kind: 'non-json',
        httpStatus: response.status,
        status: 502,
        error:
          'Respons OpenStreetMap/Overpass tidak bisa dibaca. Data tidak ditampilkan agar tidak menyesatkan; coba lagi nanti.'
      });
    }

    const facilities = parseOverpassFacilities(payload, center);
    if (!facilities) {
      return done({
        ok: false,
        retryable: true,
        kind: 'invalid-format',
        httpStatus: response.status,
        status: 502,
        error:
          'Format data OpenStreetMap/Overpass tidak dikenali. Data tidak ditampilkan agar tidak menyesatkan; coba lagi nanti.'
      });
    }
    // Overpass bisa mengembalikan hasil parsial dengan remark timeout.
    const remark = typeof payload.remark === 'string' ? payload.remark : '';
    if (/timed out|timeout/i.test(remark) && facilities.length === 0) {
      return done({
        ok: false,
        retryable: true,
        kind: 'upstream-timeout',
        httpStatus: response.status,
        status: 504,
        error:
          'Pencarian fasilitas ke OpenStreetMap/Overpass kehabisan waktu (timeout). Ini bukan berarti tidak ada fasilitas; coba lagi nanti.'
      });
    }

    return done({
      ok: true,
      kind: 'ok',
      httpStatus: response.status,
      entry: {
        key: facilitiesCacheKey(center.lat, center.lon),
        center,
        radiusM: FACILITIES_RADIUS_M,
        fetchedAt: new Date(now()).toISOString(),
        stale: false,
        source: FACILITIES_SOURCE,
        facilities
      },
      partial: /timed out|timeout/i.test(remark)
    });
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
      const localEntry = localPackEntry(center, localPacks);
      if (localEntry) {
        return json(successBody(localEntry, { cached: false }), 200, 'no-store');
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
