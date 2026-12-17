import { VOLCANO_STATUS_LEVELS, SEMUA_GUNUNG_API } from '../utils/volcanoes.js';
import { calculateDistance } from '../utils/geo.js';
import { apiCache } from '../utils/apiCache.js';
import { makeMeta, withMeta } from '../utils/dataMeta.js';

export const VOLCANO_SOURCE = 'PVMBG / MAGMA Indonesia (ESDM)';

/**
 * Layanan Monitoring Vulkanologi & Gunung Api.
 * Koordinat/radius bahaya: database referensi statis.
 * Status aktivitas: PVMBG / MAGMA ESDM via /api/volcanoes, dengan metadata
 * stale/fetchedAt/jalur diteruskan ke UI. Status yang belum termuat tampil
 * "Tidak Diketahui" — bukan tebakan Normal.
 */

const STATUS_CACHE_KEY = 'magma_volcano_status_v2';
const STATUS_TTL_MS = 15 * 60 * 1000;

let liveStatusMap = null;
let liveDaftar = [];
let liveMeta = makeMeta({ source: VOLCANO_SOURCE, error: 'Status gunung dari MAGMA belum dimuat' });
let statusVersion = 0;

function normalizeName(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/^gunung\s+/, '')
    .replace(/^g\.\s*/, '')
    // Tanda hubung jadi spasi agar "Lewotobi Laki-laki"/"Arjuno-Welirang"
    // cocok dengan varian spasi dari MAGMA, bukan menyatu jadi satu kata.
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Nama resmi MAGMA + alias varian (mis. Ile/Ili Lewotolok, Lewotobi Laki,
// Iliwerung/Ile Werung, Peuet/Peut Sague) agar status live tetap cocok.
function namaDanAlias(volcano) {
  if (!volcano || typeof volcano !== 'object') return [volcano];
  return [volcano.name, ...(Array.isArray(volcano.aliases) ? volcano.aliases : [])];
}

function terapkanStatus(statuses, daftar, meta) {
  liveStatusMap = statuses;
  liveDaftar = Array.isArray(daftar) ? daftar : [];
  liveMeta = makeMeta(meta);
  statusVersion += 1;
}

export function getVolcanoMeta() {
  return makeMeta(liveMeta);
}

export async function refreshVolcanoStatuses(force = false) {
  if (!force) {
    const entry = apiCache.getEntry(STATUS_CACHE_KEY);
    if (entry && Date.now() < entry.expiry && entry.data?.statuses) {
      terapkanStatus(entry.data.statuses, entry.data.daftar, {
        ...(entry.data.meta || {}),
        source: VOLCANO_SOURCE,
        fetchedAt: entry.data.meta?.fetchedAt || entry.cachedAt,
        stale: Boolean(entry.data.meta?.stale),
        error: entry.data.meta?.error || null
      });
      return { ok: true, ...liveMeta };
    }
  }

  try {
    const res = await fetch('/api/volcanoes', {
      headers: { Accept: 'application/json' },
      signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(10000) : undefined
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.available || !data?.statuses || Object.keys(data.statuses).length === 0) {
      throw new Error(data?.error || `Layanan status gunung bermasalah (status ${res.status})`);
    }
    const meta = makeMeta({
      source: data.source || VOLCANO_SOURCE,
      fetchedAt: data.fetchedAt || new Date().toISOString(),
      stale: Boolean(data.stale),
      error: data.stale ? (data.catatan || 'Status terakhir yang tersimpan, belum tentu terbaru') : null,
      note: data.jalur === 'cadangan'
        ? 'MAGMA dibaca lewat jalur cadangan; sambungan langsung ditolak'
        : (data.catatan || null)
    });
    terapkanStatus(data.statuses, data.daftar, meta);
    if (!meta.stale) {
      apiCache.set(STATUS_CACHE_KEY, { statuses: data.statuses, daftar: liveDaftar, meta }, STATUS_TTL_MS);
    }
    return { ok: true, ...liveMeta };
  } catch (err) {
    // Fallback cache lama, ditandai stale secara jujur.
    const entry = apiCache.getStale(STATUS_CACHE_KEY);
    if (entry?.data?.statuses) {
      terapkanStatus(entry.data.statuses, entry.data.daftar, {
        ...(entry.data.meta || {}),
        source: VOLCANO_SOURCE,
        fetchedAt: entry.data.meta?.fetchedAt || entry.cachedAt,
        stale: true,
        error: err.message
      });
      return { ok: true, ...liveMeta };
    }
    liveMeta = makeMeta({ source: VOLCANO_SOURCE, error: err.message });
    statusVersion += 1;
    return { ok: false, ...liveMeta };
  }
}

function resolveStatusLevel(volcano) {
  if (!liveStatusMap || Object.keys(liveStatusMap).length === 0) return 0;
  for (const nama of namaDanAlias(volcano)) {
    const level = cariStatus(normalizeName(nama));
    if (level !== 0) return level;
  }
  return 0;
}

function cariStatus(target) {
  if (!target) return 0;
  if (liveStatusMap[target] !== undefined) return liveStatusMap[target];
  for (const [magmaName, level] of Object.entries(liveStatusMap)) {
    const mag = normalizeName(magmaName);
    if (!mag) continue;
    const targetWords = target.split(/\s+/);
    const magWords = mag.split(/\s+/);
    const isSamePhrase = (mag === target) ||
      (targetWords.length > 1 && magWords.length > 1 && (
        target.endsWith(mag) || mag.endsWith(target)
      ));
    if (isSamePhrase) return level;
  }
  return 0;
}

export function getNearbyVolcanoes(lat, lon, maxRadiusKm = 250) {
  const nLat = Number(lat);
  const nLon = Number(lon);
  if (!Number.isFinite(nLat) || !Number.isFinite(nLon)) {
    return withMeta({ nearest: null, nearbyList: [], allVolcanoes: [], alertCount: 0 }, liveMeta);
  }
  const cacheKey = `volcano_v${statusVersion}_${nLat.toFixed(2)}_${nLon.toFixed(2)}`;
  const cached = apiCache.get(cacheKey);
  if (cached) return cached;

  const volcanoesWithDistance = SEMUA_GUNUNG_API.map((v) => {
    const distanceKm = calculateDistance(nLat, nLon, v.lat, v.lon);
    const statusLevel = resolveStatusLevel(v);
    const status = VOLCANO_STATUS_LEVELS[statusLevel] || VOLCANO_STATUS_LEVELS[0];
    return {
      ...v,
      distanceKm,
      statusLevel,
      status,
      isInsideDangerZone: distanceKm <= v.dangerRadiusKm,
      isCautionZone: distanceKm <= v.dangerRadiusKm * 4
    };
  }).sort((a, b) => a.distanceKm - b.distanceKm);

  const namaLokal = new Set(
    SEMUA_GUNUNG_API.flatMap((v) => namaDanAlias(v).map((n) => normalizeName(n)))
  );
  const tambahan = liveDaftar
    .filter((g) => g?.nama && !namaLokal.has(normalizeName(g.nama)))
    .map((g) => ({
      name: g.nama,
      province: g.wilayah || 'Indonesia',
      lat: null,
      lon: null,
      distanceKm: null,
      dangerRadiusKm: 0,
      statusLevel: g.level || 0,
      status: VOLCANO_STATUS_LEVELS[g.level || 0] || VOLCANO_STATUS_LEVELS[0],
      isInsideDangerZone: false,
      isCautionZone: false,
      tanpaKoordinat: true
    }))
    .sort((a, b) => b.statusLevel - a.statusLevel || a.name.localeCompare(b.name));

  const nearest = volcanoesWithDistance[0] || null;
  const nearbyList = volcanoesWithDistance.filter((v) => v.distanceKm <= maxRadiusKm);
  const alertCount = volcanoesWithDistance.filter((v) => v.statusLevel >= 3).length;

  const result = withMeta({
    nearest,
    nearbyList,
    allVolcanoes: [...volcanoesWithDistance, ...tambahan],
    alertCount: alertCount + tambahan.filter((v) => v.statusLevel >= 3).length
  }, liveMeta);
  apiCache.set(cacheKey, result, 60 * 1000);
  return result;
}
