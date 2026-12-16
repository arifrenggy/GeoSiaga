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
 * - Status latihan ditandai isTraining dan tidak dicampur sebagai status
 *   kejadian nyata.
 * - Penyimpanan file JSON di data/ (volume Railway), ditulis atomik dan
 *   diserialkan seperti penyimpanan push. Retensi dibatasi agar file tidak
 *   membengkak; ini fondasi Tahap 1, dashboard kelompok adalah Tahap 3.
 */

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeSafetyEntry } from '../src/utils/safetyStatus.js';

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
      return accepted;
    });

    return jsonResponse({ ok: true, acceptedIds, receivedAt });
  };
}

export const safetyStatusHandler = createSafetyStatusHandler();
