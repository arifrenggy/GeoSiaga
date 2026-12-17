/**
 * GeoSiaga Siaga Desa — status aman offline + hitungan agregat.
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
 * - Hitungan orang yang tampil adalah agregat anonim dari server
 *   (GET /api/safety-status/summary): hanya angka aman / butuh bantuan,
 *   tanpa nama, koordinat, atau id perangkat. Itu hitungan pengguna
 *   GeoSiaga yang menandai status, bukan sensus resmi.
 * - Entri lama bertanda isTraining (mode latihan yang sudah dihapus dari
 *   UI) tidak ditampilkan dan tidak masuk hitungan nyata.
 */

import { calculateDistance } from './geo.js';
import { estimateMmi, formatMmiEstimate } from './mmi.js';

export const SAFETY_STATUS_STORAGE_KEY = 'geosiaga_safety_status_v1';
export const SAFETY_DEVICE_ID_KEY = 'geosiaga_safety_device_id';
export const SAFETY_STATUS_MAX_ENTRIES = 50;
export const SAFETY_SYNC_ENDPOINT = '/api/safety-status';
export const SAFETY_SUMMARY_ENDPOINT = '/api/safety-status/summary';
export const SAFETY_SUMMARY_RADIUS_KM = 50;
export const SAFETY_SUMMARY_HOURS = 24;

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
    eventId: cleanText(input.eventId, 160) || null,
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
export function appendSafetyStatus(state, { status, location, gpsLocation, eventId = null, now = new Date() } = {}) {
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
    isTraining: false,
    eventId: cleanText(eventId, 160) || null,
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

/** Status nyata terakhir; entri latihan lama tidak pernah ditampilkan. */
export function latestSafetyEntry(state) {
  return normalizeSafetyState(state).entries.find((entry) => !entry.isTraining) || null;
}

/** Riwayat status nyata di perangkat ini (entri latihan lama disembunyikan). */
export function realSafetyEntries(state) {
  return normalizeSafetyState(state).entries.filter((entry) => !entry.isTraining);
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

function guidanceForEarthquake(event) {
  const potensi = String(event?.potensi || '').toLowerCase();
  const tsunamiMentioned =
    potensi.includes('tsunami') &&
    !potensi.includes('tidak berpotensi') &&
    !potensi.includes('belum diketahui');
  const lines = [
    'Jauhi bangunan retak, tiang, dan kaca. Lindungi kepala.',
    'Periksa diri dan orang terdekat. Bila ada yang terluka parah, hubungi 112.'
  ];
  if (tsunamiMentioned) {
    lines.unshift(
      'Ada potensi tsunami: bergerak ke tempat tinggi atau jauh dari pantai sekarang, jangan menunggu sirene.'
    );
  } else if (potensi.includes('belum diketahui')) {
    lines.unshift('Potensi tsunami belum diketahui. Bila di dekat pantai dan guncangan kuat/lama, segera ke tempat tinggi.');
  }
  lines.push('Ikuti arahan petugas dan informasi resmi BMKG/BPBD setempat.');
  return lines;
}

/**
 * Ringkasan satu layar Mode Darurat / layar status keselamatan.
 * - Bila ada bahaya dekat (objek dari detectNearbyDanger), ringkasan
 *   memakai bahaya itu: apa yang terjadi, seberapa dekat, langkah tindakan.
 * - Bila tidak ada bahaya dekat, layar status menyatakan apa adanya dan
 *   TIDAK mengklaim keadaan aman; data yang kosong/gagal bukan jaminan.
 * - Gempa tunggal tetap bisa diringkas (earthquake) untuk kompatibilitas.
 */
export function buildEmergencySummary({ danger, earthquake, location, now = Date.now() } = {}) {
  if (danger && danger.id) {
    return {
      hasEvent: true,
      kind: danger.kind || 'darurat',
      title: danger.title || 'Mode Darurat',
      headline: danger.headline || 'Peringatan darurat',
      detail: danger.detail || '',
      distanceKm: Number.isFinite(Number(danger.distanceKm)) ? Number(danger.distanceKm) : null,
      distanceText: danger.distanceText || '',
      mmiText: danger.mmiText || null,
      guidance: Array.isArray(danger.guidance) && danger.guidance.length
        ? danger.guidance
        : guidanceForEarthquake(danger.earthquake),
      sourceLine: danger.sourceLine || 'Sumber kejadian: belum tersedia'
    };
  }

  const event = earthquake && Number.isFinite(Number(earthquake.magnitude)) ? earthquake : null;
  if (!event) {
    return {
      hasEvent: false,
      kind: null,
      title: 'Status Keselamatan',
      headline: 'Belum ada bahaya dekat yang terdeteksi dari data yang tersedia.',
      detail:
        'Panel darurat hanya tampil bila ada bahaya dekat yang mengancam dari data nyata. Ini bukan berarti keadaan aman — periksa informasi resmi BMKG/BPBD, dan gunakan tombol status di bawah untuk memberi kabar.',
      distanceKm: null,
      distanceText: '',
      mmiText: null,
      guidance: guidanceForEarthquake(null),
      sourceLine: 'Sumber kejadian: belum ada bahaya dekat yang melewati ambang peringatan'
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
    distanceKm !== null && Number.isFinite(distanceKm)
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
    kind: 'gempa',
    title: 'Peringatan gempa',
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
    guidance: guidanceForEarthquake(event),
    sourceLine: `Sumber resmi: ${cleanText(event.sumber, 60) || 'BMKG'}${event.dateTime ? ` • ${cleanText(event.dateTime, 60)}` : ''}`
  };
}

/** Teks bagikan status + lokasi untuk WhatsApp (pengguna meninjau & mengirim sendiri). */
export function buildSafetyShareText({ entry, location, gpsLocation } = {}) {
  const statusLabel = entry?.status ? SAFETY_STATUSES[entry.status]?.label : null;
  const lines = [];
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

/**
 * Ambil hitungan agregat anonim dari server: berapa pengguna GeoSiaga di
 * sekitar lokasi (radius 50 km, 24 jam terakhir) yang terakhir menandai
 * Aman / Butuh Bantuan. Tanpa koordinat, server menghitung nasional.
 * Gagal/offline -> { ok:false } jujur, bukan angka nol karangan.
 */
export async function fetchSafetySummary({
  lat,
  lon,
  radiusKm = SAFETY_SUMMARY_RADIUS_KM,
  hours = SAFETY_SUMMARY_HOURS,
  fetchImpl,
  endpoint = SAFETY_SUMMARY_ENDPOINT
} = {}) {
  const doFetch = fetchImpl || (typeof fetch !== 'undefined' ? fetch : null);
  if (!doFetch) return { ok: false, reason: 'unsupported' };
  const params = new URLSearchParams();
  const nLat = Number(lat);
  const nLon = Number(lon);
  if (Number.isFinite(nLat) && Number.isFinite(nLon)) {
    params.set('lat', String(Math.round(nLat * 1000) / 1000));
    params.set('lon', String(Math.round(nLon * 1000) / 1000));
    params.set('radiusKm', String(radiusKm));
  }
  params.set('hours', String(hours));
  let response;
  try {
    response = await doFetch(`${endpoint}?${params.toString()}`, {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal:
        typeof AbortSignal !== 'undefined' && AbortSignal.timeout
          ? AbortSignal.timeout(10000)
          : undefined
    });
  } catch {
    return { ok: false, reason: 'network' };
  }
  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  if (!response.ok || !body || body.ok !== true) {
    return { ok: false, reason: response.status === 429 ? 'rate-limited' : 'server' };
  }
  return {
    ok: true,
    aman: Math.max(0, Math.round(Number(body.aman) || 0)),
    butuhBantuan: Math.max(0, Math.round(Number(body.butuhBantuan) || 0)),
    total: Math.max(0, Math.round(Number(body.total) || 0)),
    scope: body.scope === 'nasional' ? 'nasional' : 'radius',
    radiusKm: Number.isFinite(Number(body.radiusKm)) ? Number(body.radiusKm) : null,
    hours: Number.isFinite(Number(body.hours)) ? Number(body.hours) : hours,
    updatedAt: validIso(body.updatedAt)
  };
}
