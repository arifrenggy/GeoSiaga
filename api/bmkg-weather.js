/**
 * Prakiraan cuaca BMKG per kelurahan/desa sebagai pembanding resmi
 * kartu cuaca GeoSiaga.
 *
 * Alur: koordinat -> reverse geocoding Nominatim (nama kelurahan/
 * kecamatan/kabupaten) -> kode wilayah Kemendagri tingkat IV (adm4)
 * dari data lokal server/wilayah/wilayah-adm4.json.gz -> API publik BMKG
 * https://api.bmkg.go.id/publik/prakiraan-cuaca?adm4=...
 *
 * Jujur: bila kelurahan tidak terpetakan atau BMKG gagal, respons
 * available=false dengan alasan; tidak ada angka karangan dan tidak
 * ada penggantian diam-diam ke kota lain.
 *
 * Data kode wilayah: cahyadsn/wilayah (MIT, Cahya DSN), mengikuti
 * Kepmendagri No 300.2.2-2138 Tahun 2025. Lihat server/wilayah/README.md.
 */

import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const CACHE_TTL_MS = 30 * 60 * 1000;
const cache = new Map();
let wilayahIndex = null;

export function normalizeWilayahName(value) {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\b(kelurahan|desa|kecamatan|kabupaten|kota administrasi|kota|kab\.?|kec\.?)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function loadWilayahIndex() {
  if (wilayahIndex) return wilayahIndex;
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    join(here, '..', 'server', 'wilayah', 'wilayah-adm4.json.gz'),
    join(process.cwd(), 'server', 'wilayah', 'wilayah-adm4.json.gz')
  ];
  for (const path of candidates) {
    try {
      wilayahIndex = JSON.parse(gunzipSync(readFileSync(path)).toString('utf8'));
      return wilayahIndex;
    } catch {
      // coba kandidat berikutnya
    }
  }
  wilayahIndex = {};
  return wilayahIndex;
}

/**
 * Petakan alamat Nominatim ke kode adm4. Mengembalikan null bila
 * kelurahan/kecamatan/kabupaten tidak cocok persis di data wilayah;
 * tidak menebak kode.
 */
export function resolveAdm4FromAddress(address, index = loadWilayahIndex()) {
  const addr = address && typeof address === 'object' ? address : {};
  const village = normalizeWilayahName(
    addr.village || addr.suburb || addr.neighbourhood || addr.hamlet || addr.town || ''
  );
  const district = normalizeWilayahName(
    addr.municipality || addr.district || addr.subdistrict || addr.city_district || ''
  );
  const regency = normalizeWilayahName(addr.county || addr.regency || addr.region || '');
  if (!village || !district || !regency) return null;
  const entry = index[`${district}|${regency}`];
  if (!entry) return null;
  const [adm3, villages] = entry;
  const suffix = villages?.[village];
  if (!suffix) return null;
  return `${adm3}.${suffix}`;
}

/** Slot prakiraan BMKG yang sedang berlaku / terdekat berikutnya. */
export function pickBmkgSlot(payload, now = new Date()) {
  const groups = payload?.data?.[0]?.cuaca;
  if (!Array.isArray(groups)) return null;
  const slots = groups.flat().filter((s) => s && s.datetime);
  if (!slots.length) return null;
  const nowMs = now.getTime();
  const sorted = [...slots].sort((a, b) => Date.parse(a.datetime) - Date.parse(b.datetime));
  // Slot berlaku: yang terakhir dimulai <= sekarang; bila semua di masa
  // depan, slot pertama. Slot 3-jam BMKG dimulai pada jam slotnya.
  let chosen = sorted[0];
  for (const slot of sorted) {
    if (Date.parse(slot.datetime) <= nowMs) chosen = slot;
  }
  return chosen;
}

export function formatBmkgPayload(payload, adm4, now = new Date()) {
  const lokasi = payload?.lokasi || payload?.data?.[0]?.lokasi || {};
  const slot = pickBmkgSlot(payload, now);
  if (!slot || !Number.isFinite(Number(slot.t))) return null;
  return {
    available: true,
    source: 'BMKG (prakiraan cuaca per kelurahan/desa)',
    adm4,
    location: {
      desa: lokasi.desa || null,
      kecamatan: lokasi.kecamatan || null,
      kotkab: lokasi.kotkab || null,
      provinsi: lokasi.provinsi || null,
      lat: Number.isFinite(Number(lokasi.lat)) ? Number(lokasi.lat) : null,
      lon: Number.isFinite(Number(lokasi.lon)) ? Number(lokasi.lon) : null,
      timezone: lokasi.timezone || null
    },
    temp: Number(slot.t),
    humidity: Number.isFinite(Number(slot.hu)) ? Number(slot.hu) : null,
    weatherDesc: slot.weather_desc || null,
    windSpeed: Number.isFinite(Number(slot.ws)) ? Number(slot.ws) : null,
    slotLocal: slot.local_datetime || null,
    slotUtc: slot.datetime || null,
    analysisDate: slot.analysis_date || null,
    fetchedAt: now.toISOString()
  };
}

function json(body, status = 200, cacheControl = 'no-store') {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': cacheControl,
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS'
    }
  });
}

function timeoutSignal(ms) {
  return typeof AbortSignal !== 'undefined' && AbortSignal.timeout
    ? AbortSignal.timeout(ms)
    : undefined;
}

async function reverseAddress(lat, lon) {
  const url =
    'https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1&zoom=14' +
    `&accept-language=id&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`;
  const res = await fetch(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'GeoSiaga/1.2 (geosiaga-app.arifrenggy.site)' },
    signal: timeoutSignal(6000)
  });
  if (!res.ok) throw new Error(`Nominatim status ${res.status}`);
  const data = await res.json();
  return data?.address || null;
}

export default async function handler(request) {
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS'
      }
    });
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return json({ available: false, error: 'Metode tidak didukung' }, 405);
  }

  const { searchParams } = new URL(request.url);
  const adm4Param = (searchParams.get('adm4') || '').trim();
  const lat = Number(searchParams.get('lat'));
  const lon = Number(searchParams.get('lon'));
  const hasCoords =
    searchParams.get('lat') !== null &&
    searchParams.get('lon') !== null &&
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= -12 && lat <= 7 && lon >= 93 && lon <= 142;
  const hasAdm4 = /^\d{2}\.\d{2}\.\d{2}\.\d{4}$/.test(adm4Param);
  if (!hasAdm4 && !hasCoords) {
    return json(
      { available: false, error: 'Koordinat tidak valid atau di luar wilayah Indonesia; data BMKG tidak ditampilkan.' },
      400
    );
  }

  const cacheKey = hasAdm4 ? `adm4:${adm4Param}` : `ll:${lat.toFixed(3)},${lon.toFixed(3)}`;
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
    return json({ ...cached.body, cached: true }, 200, 'public, max-age=1800');
  }

  try {
    let adm4 = hasAdm4 ? adm4Param : null;
    if (!adm4) {
      const address = await reverseAddress(lat, lon);
      adm4 = resolveAdm4FromAddress(address);
      if (!adm4) {
        return json({
          available: false,
          source: 'BMKG (prakiraan cuaca per kelurahan/desa)',
          error:
            'Kelurahan/desa pada titik ini belum terpetakan ke kode wilayah BMKG, jadi prakiraan BMKG tidak ditampilkan agar tidak salah wilayah.'
        });
      }
    }

    const res = await fetch(
      `https://api.bmkg.go.id/publik/prakiraan-cuaca?adm4=${encodeURIComponent(adm4)}`,
      { headers: { Accept: 'application/json' }, signal: timeoutSignal(8000) }
    );
    if (!res.ok) throw new Error(`BMKG status ${res.status}`);
    const payload = await res.json();
    const body = formatBmkgPayload(payload, adm4);
    if (!body) {
      return json({
        available: false,
        source: 'BMKG (prakiraan cuaca per kelurahan/desa)',
        adm4,
        error: 'BMKG tidak mengembalikan slot prakiraan untuk wilayah ini.'
      });
    }
    cache.set(cacheKey, { at: Date.now(), body });
    return json(body, 200, 'public, max-age=1800, stale-while-revalidate=3600');
  } catch (error) {
    return json(
      {
        available: false,
        source: 'BMKG (prakiraan cuaca per kelurahan/desa)',
        error: `Prakiraan BMKG belum bisa dimuat (${error.message}).`
      },
      502
    );
  }
}
