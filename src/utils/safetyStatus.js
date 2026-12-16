/**
 * GeoSiaga Siaga Desa Tahap 1 — status aman offline + mode latihan.
 *
 * Prinsip kejujuran & privasi:
 * - Status "Saya Aman" / "Butuh Bantuan" SELALU tersimpan dulu di perangkat
 *   ini (localStorage), lengkap dengan waktu dan status sinkronisasi.
 *   Status tidak pernah diklaim terkirim sebelum server benar-benar
 *   mengonfirmasi penerimaan (respons ok + id entri disebut server).
 * - Koordinat hanya ikut terkirim bila pengguna sendiri menekan tombol
 *   status, dan koordinat yang dikirim ke server dibulatkan ke 3 angka
 *   desimal (±100 m). Label lokasi teks ikut agar status terbaca manusia.
 * - Identitas perangkat adalah id anonim acak yang dibuat di perangkat ini;
 *   tidak ada nama/akun yang dikarang.
 * - Skenario latihan selalu berlabel LATIHAN/SIMULASI dan sumbernya bukan
 *   BMKG. Data latihan yang tersinkron ditandai isTraining di server agar
 *   tidak tercampur status kejadian nyata.
 */

import { calculateDistance } from './geo.js';
import { estimateMmi, formatMmiEstimate } from './mmi.js';

export const SAFETY_STATUS_STORAGE_KEY = 'geosiaga_safety_status_v1';
export const SAFETY_DEVICE_ID_KEY = 'geosiaga_safety_device_id';
export const SAFETY_STATUS_MAX_ENTRIES = 50;
export const SAFETY_SYNC_ENDPOINT = '/api/safety-status';
export const TRAINING_LABEL = 'LATIHAN / SIMULASI';
export const TRAINING_SOURCE = 'Skenario latihan GeoSiaga — bukan data BMKG, bukan kejadian nyata';

export const SAFETY_STATUSES = {
  aman: { label: 'Saya Aman', shortLabel: 'Aman' },
  'butuh-bantuan': { label: 'Butuh Bantuan', shortLabel: 'Butuh bantuan' }
};

function defaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function randomToken() {
  try {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  } catch {
    // lanjut ke cadangan di bawah
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/** Id perangkat anonim; dibuat sekali lalu dipakai ulang di perangkat ini. */
export function getOrCreateDeviceId(storage) {
  const store = storage || defaultStorage();
  if (store) {
    try {
      const existing = store.getItem(SAFETY_DEVICE_ID_KEY);
      if (typeof existing === 'string' && /^[A-Za-z0-9-]{8,80}$/.test(existing)) return existing;
      const created = `perangkat-${randomToken()}`;
      store.setItem(SAFETY_DEVICE_ID_KEY, created);
      return created;
    } catch {
      // penyimpanan diblokir: id sesi ini saja
    }
  }
  return `perangkat-${randomToken()}`;
}

function cleanText(value, max = 160) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

function validIso(value) {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? value : null;
}

function roundedCoord(value, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < min || number > max) return null;
  return Math.round(number * 1000) / 1000;
}

/** Normalisasi satu entri status dari sumber apa pun; tidak valid -> null. */
export function normalizeSafetyEntry(input) {
  if (!input || typeof input !== 'object') return null;
  const status = SAFETY_STATUSES[input.status] ? input.status : null;
  const createdAt = validIso(input.createdAt);
  const id = cleanText(input.id, 100);
  if (!status || !createdAt || !id) return null;
  const lat = roundedCoord(input.lat, -12, 7);
  const lon = roundedCoord(input.lon, 93, 142);
  return {
    id,
    status,
    createdAt,
    isTraining: input.isTraining === true,
    locationLabel: cleanText(input.locationLabel, 200),
    // Koordinat hanya dipertahankan bila pasangan lat/lon sama-sama valid.
    lat: lat !== null && lon !== null ? lat : null,
    lon: lat !== null && lon !== null ? lon : null,
    accuracyM:
      input.accuracyM !== null &&
      input.accuracyM !== undefined &&
      Number.isFinite(Number(input.accuracyM)) &&
      Number(input.accuracyM) > 0
        ? Math.round(Number(input.accuracyM))
        : null,
    syncedAt: validIso(input.syncedAt)
  };
}

export function normalizeSafetyState(input) {
  const raw = Array.isArray(input?.entries) ? input.entries : Array.isArray(input) ? input : [];
  const seen = new Set();
  const entries = [];
  for (const item of raw) {
    const entry = normalizeSafetyEntry(item);
    if (!entry || seen.has(entry.id)) continue;
    seen.add(entry.id);
    entries.push(entry);
  }
  entries.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  return { version: 1, entries: entries.slice(0, SAFETY_STATUS_MAX_ENTRIES) };
}

export function loadSafetyState(storage) {
  const store = storage || defaultStorage();
  if (!store) return normalizeSafetyState(null);
  try {
    const raw = store.getItem(SAFETY_STATUS_STORAGE_KEY);
    return raw ? normalizeSafetyState(JSON.parse(raw)) : normalizeSafetyState(null);
  } catch {
    return normalizeSafetyState(null);
  }
}

export function saveSafetyState(state, storage) {
  const normalized = normalizeSafetyState(state);
  const store = storage || defaultStorage();
  if (store) {
    try {
      store.setItem(SAFETY_STATUS_STORAGE_KEY, JSON.stringify(normalized));
    } catch {
      // Penyimpanan penuh/diblokir: status sesi ini tetap ditampilkan,
      // dan label sinkronisasi tetap jujur (belum terkirim).
    }
  }
  return normalized;
}

/**
 * Catat status baru di perangkat. Mengembalikan { state, entry }.
 * Entri lahir dengan syncedAt=null (belum terkirim) — sinkronisasi adalah
 * langkah terpisah yang hanya menandai setelah server mengonfirmasi.
 */
export function appendSafetyStatus(state, { status, location, gpsLocation, isTraining = false, now = new Date() } = {}) {
  if (!SAFETY_STATUSES[status]) return { state: normalizeSafetyState(state), entry: null };
  const createdAt = (now instanceof Date ? now : new Date(now)).toISOString();
  // Koordinat GPS presisi hanya dipakai bila memang ada; selain itu titik
  // kota terpilih, dan labelnya membedakan keduanya secara jujur.
  const gpsLat = Number(gpsLocation?.lat);
  const gpsLon = Number(gpsLocation?.lon);
  const hasGps = Number.isFinite(gpsLat) && Number.isFinite(gpsLon);
  const point = hasGps ? { lat: gpsLat, lon: gpsLon } : location;
  const labelParts = [
    cleanText(location?.detail || location?.name, 120),
    cleanText(location?.province, 80)
  ].filter((part, index, all) => part && all.indexOf(part) === index);
  const entry = normalizeSafetyEntry({
    id: `status-${randomToken()}`,
    status,
    createdAt,
    isTraining: isTraining === true,
    locationLabel: labelParts.join(', '),
    lat: point?.lat,
    lon: point?.lon,
    accuracyM: hasGps ? gpsLocation?.accuracy : null,
    syncedAt: null
  });
  const next = normalizeSafetyState({ entries: [entry, ...normalizeSafetyState(state).entries] });
  return { state: next, entry };
}

export function pendingSafetyEntries(state) {
  return normalizeSafetyState(state).entries.filter((entry) => !entry.syncedAt);
}

export function latestSafetyEntry(state, { isTraining } = {}) {
  const entries = normalizeSafetyState(state).entries;
  if (isTraining === undefined) return entries[0] || null;
  return entries.find((entry) => entry.isTraining === isTraining) || null;
}

/** Tandai entri yang DIKONFIRMASI server; id lain tetap belum terkirim. */
export function markSafetyEntriesSynced(state, confirmedIds, syncedAt = new Date().toISOString()) {
  const confirmed = new Set(Array.isArray(confirmedIds) ? confirmedIds : []);
  const when = validIso(syncedAt) || new Date().toISOString();
  return normalizeSafetyState({
    entries: normalizeSafetyState(state).entries.map((entry) =>
      confirmed.has(entry.id) && !entry.syncedAt ? { ...entry, syncedAt: when } : entry
    )
  });
}

/**
 * Kirim entri yang belum tersinkron ke server. Hanya entri yang id-nya
 * disebut balik oleh server yang ditandai terkirim. Offline/gagal ->
 * state tidak berubah dan hasilnya jujur { ok:false, pending }.
 */
export async function syncSafetyStatus({ storage, fetchImpl, endpoint = SAFETY_SYNC_ENDPOINT } = {}) {
  const state = loadSafetyState(storage);
  const pending = pendingSafetyEntries(state);
  if (pending.length === 0) return { ok: true, sent: 0, pending: 0, state };
  const doFetch = fetchImpl || (typeof fetch !== 'undefined' ? fetch : null);
  if (!doFetch) return { ok: false, reason: 'unsupported', sent: 0, pending: pending.length, state };

  let response;
  try {
    response = await doFetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ deviceId: getOrCreateDeviceId(storage), entries: pending }),
      signal:
        typeof AbortSignal !== 'undefined' && AbortSignal.timeout
          ? AbortSignal.timeout(15000)
          : undefined
    });
  } catch {
    return { ok: false, reason: 'network', sent: 0, pending: pending.length, state };
  }

  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  const confirmedIds = Array.isArray(body?.acceptedIds) ? body.acceptedIds : [];
  if (!response.ok || confirmedIds.length === 0) {
    return {
      ok: false,
      reason: response.status === 429 ? 'rate-limited' : 'server',
      sent: 0,
      pending: pending.length,
      state
    };
  }
  const next = saveSafetyState(
    markSafetyEntriesSynced(state, confirmedIds, body?.receivedAt),
    storage
  );
  const stillPending = pendingSafetyEntries(next).length;
  return { ok: stillPending === 0, sent: confirmedIds.length, pending: stillPending, state: next };
}

/**
 * Skenario latihan gempa di dekat lokasi pengguna. Ini data CONTOH untuk
 * latihan, bukan kejadian nyata: label dan sumbernya wajib tampil di UI.
 */
export function buildTrainingScenario(location, now = new Date()) {
  const lat = Number(location?.lat);
  const lon = Number(location?.lon);
  const baseLat = Number.isFinite(lat) ? lat : -6.1805;
  const baseLon = Number.isFinite(lon) ? lon : 106.8284;
  const startedAt = (now instanceof Date ? now : new Date(now)).toISOString();
  const place = cleanText(location?.name, 80) || 'wilayah Anda';
  return {
    isTraining: true,
    label: TRAINING_LABEL,
    title: `${TRAINING_LABEL}: Gempa contoh M 6,1 di dekat ${place}`,
    magnitude: 6.1,
    depth: '18 km',
    wilayah: `Contoh episenter latihan di dekat ${place}`,
    potensi: 'LATIHAN: anggap berpotensi tsunami untuk melatih evakuasi ke tempat tinggi',
    lat: Math.round((baseLat + 0.12) * 1000) / 1000,
    lon: Math.round((baseLon + 0.08) * 1000) / 1000,
    dateTime: startedAt,
    epoch: Date.parse(startedAt),
    sumber: TRAINING_SOURCE,
    startedAt
  };
}

function guidanceForEvent(event, isTraining) {
  const potensi = String(event?.potensi || '').toLowerCase();
  const tsunamiMentioned =
    potensi.includes('tsunami') && !potensi.includes('tidak berpotensi') && !potensi.includes('belum diketahui');
  const lines = [
    'Jauhi bangunan retak, tiang, dan kaca. Lindungi kepala.',
    'Periksa diri dan orang terdekat. Bila ada yang terluka parah, hubungi 112.'
  ];
  if (tsunamiMentioned) {
    lines.unshift(
      isTraining
        ? 'LATIHAN evakuasi tsunami: bergerak ke tempat tinggi atau jauh dari pantai sekarang, jangan menunggu.'
        : 'Ada potensi tsunami: bergerak ke tempat tinggi atau jauh dari pantai sekarang, jangan menunggu sirene.'
    );
  } else if (potensi.includes('belum diketahui')) {
    lines.unshift('Potensi tsunami belum diketahui. Bila di dekat pantai dan guncangan kuat/lama, segera ke tempat tinggi.');
  }
  lines.push('Ikuti arahan petugas dan informasi resmi BMKG/BPBD setempat.');
  return lines;
}

/**
 * Ringkasan satu layar mode darurat: apa yang terjadi, seberapa dekat,
 * perkiraan dampak (berlabel perkiraan), dan langkah tindakan.
 * Tanpa data kejadian: dinyatakan apa adanya, tidak diklaim aman.
 */
export function buildEmergencySummary({ earthquake, location, isTraining = false, now = Date.now() } = {}) {
  const event = earthquake && Number.isFinite(Number(earthquake.magnitude)) ? earthquake : null;
  if (!event) {
    return {
      hasEvent: false,
      isTraining,
      title: isTraining ? `${TRAINING_LABEL}: Mode Darurat` : 'Mode Darurat',
      headline: 'Belum ada data kejadian yang bisa ditampilkan.',
      detail:
        'Ini bukan berarti keadaan aman. Periksa informasi resmi BMKG/BPBD, dan gunakan tombol status di bawah untuk memberi kabar.',
      distanceKm: null,
      mmiText: null,
      guidance: guidanceForEvent(null, isTraining),
      sourceLine: isTraining ? TRAINING_SOURCE : 'Sumber kejadian: belum tersedia'
    };
  }

  const distanceKm =
    Number.isFinite(Number(location?.lat)) &&
    Number.isFinite(Number(location?.lon)) &&
    Number.isFinite(Number(event.lat)) &&
    Number.isFinite(Number(event.lon))
      ? calculateDistance(location.lat, location.lon, event.lat, event.lon)
      : null;
  const mmi =
    distanceKm !== null
      ? estimateMmi({ magnitude: event.magnitude, depth: event.depth, distanceKm })
      : null;
  const epoch = Number(event.epoch) || Date.parse(event.dateTime || '');
  const ageMinutes = Number.isFinite(epoch) ? Math.max(0, Math.round((now - epoch) / 60000)) : null;
  const ageText =
    ageMinutes === null
      ? ''
      : ageMinutes < 1
        ? 'baru saja'
        : ageMinutes < 60
          ? `${ageMinutes} menit lalu`
          : `${Math.floor(ageMinutes / 60)} jam ${ageMinutes % 60} menit lalu`;

  return {
    hasEvent: true,
    isTraining,
    title: isTraining ? `${TRAINING_LABEL}: Gempa contoh` : 'Peringatan gempa',
    headline: `Gempa M ${Number(event.magnitude).toFixed(1).replace('.', ',')} — ${cleanText(event.wilayah, 160) || 'wilayah belum diketahui'}`,
    detail: [
      event.depth ? `Kedalaman ${event.depth}` : null,
      ageText ? `terjadi ${ageText}` : null,
      cleanText(event.potensi, 160) || null
    ]
      .filter(Boolean)
      .join(' • '),
    distanceKm: distanceKm !== null && Number.isFinite(distanceKm) ? Math.round(distanceKm) : null,
    distanceText:
      distanceKm !== null && Number.isFinite(distanceKm)
        ? `Sekitar ${Math.round(distanceKm)} km dari ${cleanText(location?.name, 80) || 'lokasi Anda'}`
        : 'Jarak dari lokasi Anda belum bisa dihitung.',
    mmiText: mmi ? formatMmiEstimate(mmi) : null,
    guidance: guidanceForEvent(event, isTraining),
    sourceLine: isTraining
      ? TRAINING_SOURCE
      : `Sumber resmi: ${cleanText(event.sumber, 60) || 'BMKG'}${event.dateTime ? ` • ${cleanText(event.dateTime, 60)}` : ''}`
  };
}

/** Teks bagikan status + lokasi untuk WhatsApp (pengguna meninjau & mengirim sendiri). */
export function buildSafetyShareText({ entry, location, gpsLocation, isTraining = false } = {}) {
  const statusLabel = entry?.status ? SAFETY_STATUSES[entry.status]?.label : null;
  const lines = [];
  if (isTraining || entry?.isTraining) {
    lines.push(`${TRAINING_LABEL} GeoSiaga — ini pesan latihan, bukan kejadian nyata.`);
  }
  lines.push(
    statusLabel
      ? `Kabar dari GeoSiaga: ${statusLabel}.`
      : 'Kabar dari GeoSiaga: saya membagikan lokasi saya untuk berjaga-jaga.'
  );
  const label = cleanText(entry?.locationLabel, 200) ||
    [cleanText(location?.detail || location?.name, 120), cleanText(location?.province, 80)]
      .filter((part, index, all) => part && all.indexOf(part) === index)
      .join(', ');
  if (label) lines.push(`Saya berada di sekitar ${label}.`);
  const lat = Number(gpsLocation?.lat ?? entry?.lat);
  const lon = Number(gpsLocation?.lon ?? entry?.lon);
  if (Number.isFinite(lat) && Number.isFinite(lon)) {
    lines.push(`Titik lokasi: ${lat.toFixed(6)}, ${lon.toFixed(6)}`);
    lines.push(
      `Peta: https://www.openstreetmap.org/?mlat=${lat.toFixed(6)}&mlon=${lon.toFixed(6)}#map=16/${lat.toFixed(6)}/${lon.toFixed(6)}`
    );
  } else {
    lines.push('Titik GPS persis belum tersedia; nama wilayah di atas adalah lokasi yang saya pilih di GeoSiaga.');
  }
  if (entry?.createdAt) {
    try {
      lines.push(
        `Status dicatat pada ${new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(entry.createdAt))}.`
      );
    } catch {
      // abaikan format waktu yang gagal
    }
  }
  lines.push('Mohon balas pesan ini bila sudah menerima. Terima kasih.');
  return lines.join('\n');
}
