import { apiCache } from '../utils/apiCache.js';
import { makeMeta, withMeta } from '../utils/dataMeta.js';
import { freshCached, staleFallback } from './shared.js';

export const BMKG_SOURCE = 'BMKG';
export const POTENSI_TIDAK_DIKETAHUI = 'Potensi tsunami belum diketahui';

const BULAN = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const ZONE_OFFSET_HOURS = { WIB: 7, WITA: 8, WIT: 9, UTC: 0, GMT: 0 };

/** "18 Nov 2026" + "11:41:32 WIB" -> epoch. Sufiks zona dibaca, bukan diasumsikan. */
export function parseBmkgEpoch(tanggal, jam) {
  const t = String(tanggal || '').trim().split(/\s+/);
  const jamText = String(jam || '').trim();
  const j = jamText.split(':');
  if (t.length < 3 || j.length < 2) return null;
  const bulan = BULAN.indexOf(t[1]);
  if (bulan < 0) return null;
  const hari = Number.parseInt(t[0], 10);
  const tahun = Number.parseInt(t[2], 10);
  const jamN = Number.parseInt(j[0], 10);
  const menitN = Number.parseInt(j[1], 10);
  const detikN = Number.parseInt(j[2], 10) || 0;
  if (!hari || !tahun || !Number.isFinite(jamN) || !Number.isFinite(menitN)) return null;
  const zoneMatch = jamText.match(/\b(WIB|WITA|WIT|UTC|GMT)\b/i);
  const offset = zoneMatch ? ZONE_OFFSET_HOURS[zoneMatch[1].toUpperCase()] : 7;
  return Date.UTC(tahun, bulan, hari, jamN - offset, menitN, detikN);
}

function epochKeWib(epoch) {
  if (!Number.isFinite(epoch)) return { tanggal: '', jam: '' };
  const d = new Date(epoch + 7 * 3600 * 1000);
  const tanggal = `${d.getUTCDate()} ${BULAN[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  const jam = `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
  return { tanggal, jam: `${jam} WIB` };
}

function jarakKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Gempa hanya diterima bila koordinat & magnitudo masuk akal untuk wilayah Indonesia. */
export function isValidQuake(q) {
  return Boolean(
    q &&
    Number.isFinite(q.lat) && q.lat >= -12 && q.lat <= 7 &&
    Number.isFinite(q.lon) && q.lon >= 93 && q.lon <= 142 &&
    Number.isFinite(q.magnitude) && q.magnitude > 0 && q.magnitude <= 10
  );
}

/**
 * URL shakemap HANYA dari field "Shakemap" yang benar-benar ada di umpan
 * BMKG. Pemeriksaan umpan publik (13 Des 2026): autogempa.json memuat
 * Shakemap (mis. "20261212182316.mmi.jpg") + Dirasakan; gempaterkini.json
 * tidak memuat keduanya; gempadirasakan.json memuat Dirasakan tanpa
 * Shakemap. Nama berkas divalidasi ketat (basename gambar saja) agar
 * nilai umpan yang rusak/jahat tidak menjadi URL sembarang; field
 * kosong/tidak dikenal -> null, dan UI menyatakan shakemap tidak
 * tersedia, bukan menebak URL.
 */
export function shakemapUrl(value) {
  if (typeof value !== 'string') return null;
  const filename = value.trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*\.(jpg|jpeg|png)$/i.test(filename)) return null;
  if (filename.includes('..')) return null;
  return `https://data.bmkg.go.id/DataMKG/TEWS/${filename}`;
}

function parseCoordinates(value) {
  const [latStr, lonStr] = String(value || '').split(',');
  return { lat: Number.parseFloat(latStr), lon: Number.parseFloat(lonStr) };
}

function formatBmkgQuake(g, idx, prefix) {
  const { lat, lon } = parseCoordinates(g?.Coordinates);
  const epoch = parseBmkgEpoch(g?.Tanggal, g?.Jam);
  const quake = {
    ...(prefix ? { id: `${prefix}-${idx}-${g?.Tanggal}-${g?.Jam}` } : {}),
    date: g?.Tanggal || '',
    time: g?.Jam || '',
    dateTime: `${g?.Tanggal || ''} ${g?.Jam || ''}`.trim(),
    epoch,
    lat,
    lon,
    magnitude: Number.parseFloat(g?.Magnitude),
    depth: g?.Kedalaman || '-',
    wilayah: g?.Wilayah || 'Indonesia',
    // Ketiadaan field Potensi BUKAN berarti aman.
    potensi: g?.Potensi || POTENSI_TIDAK_DIKETAHUI,
    // Dirasakan kosong ("" di autogempa) bukan laporan resmi apa pun.
    dirasakan: typeof g?.Dirasakan === 'string' && g.Dirasakan.trim() ? g.Dirasakan.trim() : '-',
    shakemap: shakemapUrl(g?.Shakemap),
    sumber: 'BMKG'
  };
  return isValidQuake(quake) ? quake : null;
}

async function fetchJson(url, timeoutMs) {
  const res = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(timeoutMs) : undefined
  });
  if (!res.ok) throw new Error(`status ${res.status}`);
  return res.json();
}

function metaSegar(source, observedEpoch = null) {
  return makeMeta({
    source,
    fetchedAt: new Date().toISOString(),
    observedAt: observedEpoch ? new Date(observedEpoch).toISOString() : null,
    timezone: 'Asia/Jakarta'
  });
}

export async function fetchLatestEarthquake(forceRefresh = false) {
  const cacheKey = 'bmkg_autogempa';
  if (!forceRefresh) {
    const cached = freshCached(cacheKey, BMKG_SOURCE);
    if (cached) return cached;
  }
  try {
    const data = await fetchJson('https://data.bmkg.go.id/DataMKG/TEWS/autogempa.json', 5000);
    const gempa = data?.Infogempa?.gempa;
    if (!gempa) throw new Error('Data gempa BMKG belum tersedia');
    const formatted = formatBmkgQuake(gempa, 0, null);
    if (!formatted) throw new Error('Data gempa BMKG tidak bisa dibaca');
    const result = withMeta(formatted, metaSegar(BMKG_SOURCE, formatted.epoch));
    apiCache.set(cacheKey, result, 60 * 1000);
    return result;
  } catch (error) {
    console.warn('Gagal memuat gempa terkini BMKG:', error.message);
    return staleFallback(cacheKey, BMKG_SOURCE, error);
  }
}

async function fetchBmkgList({ cacheKey, url, prefix, ttlMs, forceRefresh }) {
  if (!forceRefresh) {
    const cached = freshCached(cacheKey, BMKG_SOURCE);
    if (cached) return cached;
  }
  try {
    const data = await fetchJson(url, 8000);
    const list = data?.Infogempa?.gempa;
    if (!Array.isArray(list)) throw new Error('Daftar gempa BMKG tidak bisa dibaca');
    const formatted = list.map((g, idx) => formatBmkgQuake(g, idx, prefix)).filter(Boolean);
    const result = withMeta(formatted, metaSegar(BMKG_SOURCE));
    apiCache.set(cacheKey, result, ttlMs);
    return result;
  } catch (error) {
    console.warn('Gagal memuat daftar gempa BMKG:', error.message);
    return staleFallback(cacheKey, BMKG_SOURCE, error) || withMeta([], makeMeta({
      source: BMKG_SOURCE,
      error: error.message,
      timezone: 'Asia/Jakarta'
    }));
  }
}

export function fetchRecentEarthquakes(forceRefresh = false) {
  return fetchBmkgList({
    cacheKey: 'bmkg_gempaterkini',
    url: 'https://data.bmkg.go.id/DataMKG/TEWS/gempaterkini.json',
    prefix: 'quake',
    ttlMs: 60 * 1000,
    forceRefresh
  });
}

export function fetchFeltEarthquakes(forceRefresh = false) {
  return fetchBmkgList({
    cacheKey: 'bmkg_gempadirasakan',
    url: 'https://data.bmkg.go.id/DataMKG/TEWS/gempadirasakan.json',
    prefix: 'felt',
    ttlMs: 2 * 60 * 1000,
    forceRefresh
  });
}

// --- Katalog pelengkap USGS & EMSC (gempa kecil yang tidak diterbitkan BMKG) ---

export async function fetchUsgsEarthquakes(forceRefresh = false) {
  const cacheKey = 'usgs_gempa_indonesia';
  if (!forceRefresh) {
    const cached = freshCached(cacheKey, 'USGS');
    if (cached) return cached;
  }
  const mulai = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString().slice(0, 10);
  const url =
    'https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&orderby=time' +
    `&starttime=${mulai}` +
    '&minlatitude=-11.5&maxlatitude=6.5&minlongitude=94&maxlongitude=141.5' +
    '&minmagnitude=4.0';
  try {
    const data = await fetchJson(url, 10000);
    const fitur = Array.isArray(data?.features) ? data.features : null;
    if (!fitur) throw new Error('Data gempa USGS tidak bisa dibaca');
    const daftar = fitur.map((f) => {
      const p = f.properties || {};
      const [lon, lat, kedalaman] = f.geometry?.coordinates || [];
      const wib = epochKeWib(p.time);
      return {
        id: `usgs-${f.id}`,
        date: wib.tanggal,
        time: wib.jam,
        dateTime: `${wib.tanggal} ${wib.jam}`.trim(),
        epoch: Number.isFinite(p.time) ? p.time : null,
        lat: Number(lat),
        lon: Number(lon),
        magnitude: Number(p.mag),
        depth: Number.isFinite(Number(kedalaman)) ? `${Math.round(Number(kedalaman))} km` : '-',
        wilayah: p.place || 'Indonesia',
        // Flag tsunami USGS bukan vonis aman/bahaya; tanpa flag pun tidak diklaim aman.
        potensi: p.tsunami === 1
          ? 'USGS menandai kemungkinan tsunami (flag tsunami) — cek peringatan resmi BMKG'
          : POTENSI_TIDAK_DIKETAHUI,
        sumber: 'USGS'
      };
    }).filter(isValidQuake);
    const result = withMeta(daftar, metaSegar('USGS'));
    apiCache.set(cacheKey, result, 5 * 60 * 1000);
    return result;
  } catch (error) {
    console.warn('Gagal memuat katalog USGS:', error.message);
    return staleFallback(cacheKey, 'USGS', error) || withMeta([], makeMeta({ source: 'USGS', error: error.message }));
  }
}

export async function fetchEmscEarthquakes(forceRefresh = false) {
  const cacheKey = 'emsc_gempa_indonesia';
  if (!forceRefresh) {
    const cached = freshCached(cacheKey, 'EMSC');
    if (cached) return cached;
  }
  const mulai = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString().slice(0, 19);
  const url =
    'https://www.seismicportal.eu/fdsnws/event/1/query?format=json&limit=500' +
    `&start=${mulai}` +
    '&minlatitude=-11.5&maxlatitude=6.5&minlongitude=94&maxlongitude=141.5' +
    '&minmagnitude=1.0';
  try {
    const data = await fetchJson(url, 12000);
    const fitur = Array.isArray(data?.features) ? data.features : null;
    if (!fitur) throw new Error('Data gempa EMSC tidak bisa dibaca');
    const daftar = fitur.map((f) => {
      const p = f.properties || {};
      const [lon, lat, kedalaman] = f.geometry?.coordinates || [];
      const epoch = Date.parse(p.time);
      const wib = epochKeWib(epoch);
      return {
        id: `emsc-${p.source_id || p.unid || `${lat}_${lon}_${p.time}`}`,
        date: wib.tanggal,
        time: wib.jam,
        dateTime: `${wib.tanggal} ${wib.jam}`.trim(),
        epoch: Number.isFinite(epoch) ? epoch : null,
        lat: Number(lat),
        lon: Number(lon),
        magnitude: Number(p.mag),
        depth: Number.isFinite(Number(kedalaman)) ? `${Math.round(Number(kedalaman))} km` : '-',
        wilayah: p.flynn_region || 'Indonesia',
        potensi: POTENSI_TIDAK_DIKETAHUI,
        sumber: 'EMSC'
      };
    }).filter(isValidQuake);
    const result = withMeta(daftar, metaSegar('EMSC'));
    apiCache.set(cacheKey, result, 5 * 60 * 1000);
    return result;
  } catch (error) {
    console.warn('Gagal memuat katalog EMSC:', error.message);
    return staleFallback(cacheKey, 'EMSC', error) || withMeta([], makeMeta({ source: 'EMSC', error: error.message }));
  }
}

/**
 * Gabungkan katalog beberapa sumber, buang duplikat kejadian yang sama.
 * Ambang dedup sengaja sempit (5 menit, 75 km, ΔM≤0,4) agar gempa susulan
 * yang berdekatan tidak ikut terhapus.
 */
export function mergeEarthquakes(lists) {
  const gabungan = [];
  for (const daftar of lists || []) {
    for (const q of daftar || []) {
      if (!isValidQuake(q)) continue;
      const epoch = q.epoch ?? parseBmkgEpoch(q.date, q.time);
      if (!epoch) continue;
      const kembar = gabungan.some((b) => {
        const selisihMenit = Math.abs(b.epoch - epoch) / 60000;
        const selisihMag = Math.abs(b.magnitude - q.magnitude);
        return selisihMenit <= 5 && selisihMag <= 0.4 && jarakKm(b.lat, b.lon, q.lat, q.lon) <= 75;
      });
      if (!kembar) gabungan.push({ ...q, epoch });
    }
  }
  gabungan.sort((a, b) => (b.epoch || 0) - (a.epoch || 0));
  return gabungan;
}

export async function fetchAllEarthquakes(forceRefresh = false) {
  const hasil = await Promise.all([
    fetchRecentEarthquakes(forceRefresh),
    fetchFeltEarthquakes(forceRefresh),
    fetchEmscEarthquakes(forceRefresh),
    fetchUsgsEarthquakes(forceRefresh)
  ]);
  const gabungan = mergeEarthquakes(hasil);
  const sources = hasil.map((daftar) => ({
    source: daftar?.meta?.source || 'Sumber gempa',
    ok: Boolean(daftar?.meta?.fetchedAt) && !daftar?.meta?.error,
    stale: Boolean(daftar?.meta?.stale),
    fetchedAt: daftar?.meta?.fetchedAt || null,
    error: daftar?.meta?.error || null,
    count: Array.isArray(daftar) ? daftar.length : 0
  }));
  const fetchedTimes = sources.map((s) => s.fetchedAt).filter(Boolean).sort();
  const adaGagal = sources.some((s) => !s.ok);
  const semuaGagal = sources.every((s) => !s.fetchedAt);
  return withMeta(gabungan, makeMeta({
    source: 'BMKG + USGS + EMSC',
    fetchedAt: fetchedTimes[0] || null,
    stale: sources.some((s) => s.stale),
    partial: adaGagal && !semuaGagal,
    error: semuaGagal ? 'Semua sumber gempa sedang tidak terhubung' : null,
    timezone: 'Asia/Jakarta',
    sources
  }));
}
