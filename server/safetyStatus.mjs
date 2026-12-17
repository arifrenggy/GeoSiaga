/**
 * GeoSiaga Siaga Desa Tahap 1 — endpoint status aman.
 *
 * POST /api/safety-status { deviceId, entries: [...] }
 * - Menerima status "aman" / "butuh-bantuan" dari satu perangkat anonim.
 * - Idempoten per id entri: kiriman ulang (mis. sinyal putus setelah server
 *   menyimpan) tidak menggandakan catatan, dan id yang sudah ada tetap
 *   dikonfirmasi balik agar klien bisa menandai terkirim dengan jujur.
 * - Koordinat dibulatkan lagi di server ke 3 angka desimal (±100 m);
 *   koordinat presisi penuh tidak pernah disimpan.
 * - Entri lama bertanda isTraining (mode latihan yang sudah dihapus dari
 *   UI) tidak pernah masuk hitungan nyata.
 *
 * GET /api/safety-status/summary?lat&lon&radiusKm&hours
 * - Agregat anonim: hanya angka aman / butuh bantuan dari status TERAKHIR
 *   tiap perangkat dalam jendela waktu (default 24 jam), di sekitar lokasi
 *   (default radius 50 km) atau nasional bila tanpa koordinat.
 * - Respons tidak memuat nama, koordinat, label lokasi, atau id perangkat.
 * - Cache singkat 15 detik di memori; dibatalkan setiap ada status baru
 *   masuk agar hitungan setelah pengguna menandai langsung segar.
 * - Penyimpanan file JSON di data/ (volume Railway), ditulis atomik dan
 *   diserialkan seperti penyimpanan push. Retensi dibatasi agar file tidak
 *   membengkak; ini fondasi Tahap 1, dashboard kelompok adalah Tahap 3.
 */

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeSafetyEntry } from '../src/utils/safetyStatus.js';
import { calculateDistance } from '../src/utils/geo.js';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const DEFAULT_DATA_DIR = resolve(__dirname, '..', 'data');
export const SAFETY_STATUS_FILE = 'safety-status.json';
export const SAFETY_MAX_ENTRIES_PER_REQUEST = 50;
export const SAFETY_MAX_STORED_ENTRIES = 5000;
export const SAFETY_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;

const writeQueues = new Map();
let storeLock = Promise.resolve();

function withStoreLock(fn) {
  const run = storeLock.catch(() => {}).then(fn);
  storeLock = run.catch(() => {});
  return run;
}

async function readJson(file, fallback) {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, data) {
  const previous = writeQueues.get(file) || Promise.resolve();
  const next = previous.catch(() => {}).then(async () => {
    await mkdir(dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
    await writeFile(tmp, JSON.stringify(data, null, 2));
    await rename(tmp, file);
  });
  writeQueues.set(file, next);
  return next;
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}

export function validateSafetyStatusInput(body, now = Date.now()) {
  if (!body || typeof body !== 'object') {
    return { ok: false, error: 'Body permintaan tidak dikenali.' };
  }
  const deviceId = typeof body.deviceId === 'string' ? body.deviceId.trim() : '';
  if (!/^[A-Za-z0-9-]{8,100}$/.test(deviceId)) {
    return { ok: false, error: 'Id perangkat tidak valid.' };
  }
  if (!Array.isArray(body.entries) || body.entries.length === 0) {
    return { ok: false, error: 'Tidak ada entri status yang dikirim.' };
  }
  if (body.entries.length > SAFETY_MAX_ENTRIES_PER_REQUEST) {
    return { ok: false, error: `Maksimal ${SAFETY_MAX_ENTRIES_PER_REQUEST} entri per kiriman.` };
  }
  const entries = [];
  for (const raw of body.entries) {
    const entry = normalizeSafetyEntry(raw);
    if (!entry) return { ok: false, error: 'Ada entri status yang tidak valid.' };
    const created = Date.parse(entry.createdAt);
    // Jam perangkat bisa meleset sedikit, tetapi status dari masa depan jauh
    // atau sangat lama tidak diterima sebagai catatan baru.
    if (created > now + 24 * 60 * 60 * 1000) {
      return { ok: false, error: 'Waktu status berada di masa depan. Periksa jam perangkat.' };
    }
    if (created < now - SAFETY_RETENTION_MS) {
      return { ok: false, error: 'Status terlalu lama untuk disinkronkan.' };
    }
    entries.push(entry);
  }
  return { ok: true, deviceId, entries };
}

export function pruneSafetyEntries(entries, now = Date.now()) {
  const cutoff = now - SAFETY_RETENTION_MS;
  return (Array.isArray(entries) ? entries : [])
    .filter((entry) => entry && Date.parse(entry.receivedAt || entry.createdAt) >= cutoff)
    .sort((a, b) => Date.parse(b.receivedAt || b.createdAt) - Date.parse(a.receivedAt || a.createdAt))
    .slice(0, SAFETY_MAX_STORED_ENTRIES);
}

/**
 * Handler yang bisa disuntik folder data untuk pengujian.
 * Mengembalikan { acceptedIds, receivedAt } — hanya id inilah yang boleh
 * ditandai terkirim oleh klien.
 */
export function createSafetyStatusHandler({ dataDir = DEFAULT_DATA_DIR, now = () => Date.now() } = {}) {
  const file = join(dataDir, SAFETY_STATUS_FILE);
  return async function safetyStatusHandler(request) {
    if (request.method !== 'POST') {
      return jsonResponse({ error: 'Gunakan POST untuk mengirim status aman.' }, 405);
    }
    let body = null;
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ error: 'Body JSON tidak bisa dibaca.' }, 400);
    }
    const nowMs = now();
    const validated = validateSafetyStatusInput(body, nowMs);
    if (!validated.ok) return jsonResponse({ error: validated.error }, 400);

    const receivedAt = new Date(nowMs).toISOString();
    const acceptedIds = await withStoreLock(async () => {
      const stored = await readJson(file, { entries: [] });
      const existing = pruneSafetyEntries(
        Array.isArray(stored?.entries) ? stored.entries : [],
        nowMs
      );
      const knownIds = new Set(existing.map((entry) => entry.id));
      const accepted = [];
      for (const entry of validated.entries) {
        accepted.push(entry.id);
        if (knownIds.has(entry.id)) continue; // idempoten: tidak digandakan
        knownIds.add(entry.id);
        existing.push({
          ...entry,
          syncedAt: receivedAt,
          deviceId: validated.deviceId,
          receivedAt
        });
      }
      await writeJson(file, {
        version: 1,
        updatedAt: receivedAt,
        entries: pruneSafetyEntries(existing, nowMs)
      });
      clearSafetySummaryCache();
      return accepted;
    });

    return jsonResponse({ ok: true, acceptedIds, receivedAt });
  };
}

export const safetyStatusHandler = createSafetyStatusHandler();

// --- Agregat anonim hitungan aman / butuh bantuan ---

export const SAFETY_SUMMARY_DEFAULT_RADIUS_KM = 50;
export const SAFETY_SUMMARY_DEFAULT_HOURS = 24;
export const SAFETY_SUMMARY_CACHE_MS = 15 * 1000;

const summaryCache = new Map();

export function clearSafetySummaryCache() {
  summaryCache.clear();
}

/** Validasi query summary; koordinat harus sepasang atau tidak sama sekali. */
export function parseSafetySummaryQuery(searchParams) {
  const get = (name) =>
    searchParams && typeof searchParams.get === 'function' ? searchParams.get(name) : null;
  const latRaw = get('lat');
  const lonRaw = get('lon');
  let lat = null;
  let lon = null;
  if ((latRaw === null) !== (lonRaw === null)) {
    return { ok: false, error: 'Koordinat lat dan lon harus dikirim berpasangan.' };
  }
  if (latRaw !== null) {
    lat = Number(latRaw);
    lon = Number(lonRaw);
    if (!Number.isFinite(lat) || lat < -12 || lat > 7 || !Number.isFinite(lon) || lon < 93 || lon > 142) {
      return { ok: false, error: 'Koordinat di luar wilayah Indonesia.' };
    }
  }
  const radiusRaw = get('radiusKm');
  const radiusKm = radiusRaw === null ? SAFETY_SUMMARY_DEFAULT_RADIUS_KM : Number(radiusRaw);
  if (!Number.isFinite(radiusKm) || radiusKm < 1 || radiusKm > 500) {
    return { ok: false, error: 'radiusKm harus antara 1 dan 500.' };
  }
  const hoursRaw = get('hours');
  const hours = hoursRaw === null ? SAFETY_SUMMARY_DEFAULT_HOURS : Number(hoursRaw);
  if (!Number.isFinite(hours) || hours < 1 || hours > 168) {
    return { ok: false, error: 'hours harus antara 1 dan 168.' };
  }
  return { ok: true, lat, lon, radiusKm, hours };
}

/**
 * Hitung agregat dari entri tersimpan (murni, teruji):
 * - entri latihan lama dikecualikan;
 * - hanya status terakhir tiap perangkat dalam jendela yang dihitung;
 * - cakupan radius: hanya entri berkoordinat dalam radius (entri tanpa
 *   koordinat tidak dikarang posisinya); tanpa koordinat query = nasional;
 * - hasil hanya angka, tanpa field pribadi apa pun.
 */
export function summarizeSafetyEntries(entries, { lat = null, lon = null, radiusKm = 50, hours = 24, now = Date.now() } = {}) {
  const windowStart = now - hours * 3600000;
  const latestByDevice = new Map();
  for (const raw of Array.isArray(entries) ? entries : []) {
    if (!raw || raw.isTraining === true) continue;
    if (raw.status !== 'aman' && raw.status !== 'butuh-bantuan') continue;
    const deviceId = typeof raw.deviceId === 'string' ? raw.deviceId : '';
    if (!deviceId) continue;
    const created = Date.parse(raw.createdAt || '');
    if (!Number.isFinite(created) || created < windowStart || created > now + 5 * 60000) continue;
    const previous = latestByDevice.get(deviceId);
    if (!previous || created > previous.created) {
      latestByDevice.set(deviceId, { status: raw.status, lat: raw.lat, lon: raw.lon, created });
    }
  }
  const scope = lat !== null && lon !== null ? 'radius' : 'nasional';
  let aman = 0;
  let butuhBantuan = 0;
  for (const entry of latestByDevice.values()) {
    if (scope === 'radius') {
      const eLat = Number(entry.lat);
      const eLon = Number(entry.lon);
      if (!Number.isFinite(eLat) || !Number.isFinite(eLon)) continue;
      const distance = calculateDistance(lat, lon, eLat, eLon);
      if (!Number.isFinite(distance) || distance > radiusKm) continue;
    }
    if (entry.status === 'aman') aman += 1;
    else butuhBantuan += 1;
  }
  return {
    ok: true,
    aman,
    butuhBantuan,
    total: aman + butuhBantuan,
    scope,
    radiusKm: scope === 'radius' ? radiusKm : null,
    hours,
    windowStart: new Date(windowStart).toISOString(),
    updatedAt: new Date(now).toISOString()
  };
}

/** Handler GET agregat; folder data bisa disuntik untuk pengujian. */
export function createSafetySummaryHandler({ dataDir = DEFAULT_DATA_DIR, now = () => Date.now() } = {}) {
  const file = join(dataDir, SAFETY_STATUS_FILE);
  return async function safetySummaryHandler(request) {
    if (request.method !== 'GET') {
      return jsonResponse({ error: 'Gunakan GET untuk membaca hitungan status.' }, 405);
    }
    const url = new URL(request.url);
    const parsed = parseSafetySummaryQuery(url.searchParams);
    if (!parsed.ok) return jsonResponse({ error: parsed.error }, 400);

    const nowMs = now();
    const cacheKey = [
      file,
      parsed.lat === null ? 'nasional' : parsed.lat.toFixed(2),
      parsed.lon === null ? '' : parsed.lon.toFixed(2),
      parsed.radiusKm,
      parsed.hours
    ].join('|');
    const cached = summaryCache.get(cacheKey);
    if (cached && nowMs - cached.at < SAFETY_SUMMARY_CACHE_MS) {
      return jsonResponse(cached.body);
    }

    const stored = await readJson(file, { entries: [] });
    const body = summarizeSafetyEntries(
      Array.isArray(stored?.entries) ? stored.entries : [],
      { ...parsed, now: nowMs }
    );
    summaryCache.set(cacheKey, { at: nowMs, body });
    return jsonResponse(body);
  };
}

export const safetySummaryHandler = createSafetySummaryHandler();
