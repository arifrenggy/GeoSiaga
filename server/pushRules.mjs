/**
 * Aturan murni peringatan dini GeoSiaga (tanpa I/O) agar bisa diuji unit
 * dengan Node test runner bawaan. server/push.mjs memakai fungsi ini.
 */

export function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Radius dampak gempa menurut magnitudo (km), dibatasi 150–800 km. */
export function affectedRadiusKm(magnitude) {
  const m = Number(magnitude);
  if (!Number.isFinite(m)) return 150;
  return Math.round(Math.min(800, Math.max(150, 100 + (m - 4) * 150)));
}

export function isCooldownActive(lastSentAt, cooldownMs, now = Date.now()) {
  const last = Number(lastSentAt) || 0;
  return last > 0 && now - last < cooldownMs;
}

export function isDuplicateQuake(sentQuakeIds, quakeId) {
  return Array.isArray(sentQuakeIds) && sentQuakeIds.includes(quakeId);
}

const BULAN = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const ZONE_OFFSET_HOURS = { WIB: 7, WITA: 8, WIT: 9, UTC: 0, GMT: 0 };

/** "13 Des 2026" + "17:20:00 WIB" -> epoch ms, atau null bila tidak terbaca. */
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

/**
 * Gempa hanya disiarkan bila masih segar. Ini mencegah server yang baru
 * menyala/restart menyiarkan gempa lama dari umpan BMKG sebagai peringatan baru.
 */
export function isQuakeFresh(quake, now = Date.now(), maxAgeMs = 6 * 3600 * 1000) {
  const epoch = quake?.epoch ?? parseBmkgEpoch(quake?.tanggal || quake?.date, quake?.jam || quake?.time);
  if (!Number.isFinite(epoch)) return false;
  const age = now - epoch;
  return age >= -10 * 60 * 1000 && age <= maxAgeMs;
}

export function hasTsunamiPotential(potensi) {
  return Boolean(potensi) && !/tidak berpotensi/i.test(String(potensi)) && !/belum diketahui/i.test(String(potensi));
}

/**
 * Keputusan kirim gempa ke satu pelanggan + alasan yang bisa ditampilkan
 * ke pengguna ("kenapa saya dapat peringatan ini?").
 */
export function quakeAlertDecision(quake, city, { now = Date.now(), sentQuakeIds = [] } = {}) {
  const magnitude = Number(quake?.magnitude);
  const distanceKm = city && quake
    ? haversineKm(city.lat, city.lon, quake.lat, quake.lon)
    : Infinity;
  const radiusKm = affectedRadiusKm(magnitude);
  const tsunami = hasTsunamiPotential(quake?.potensi);
  const base = { distanceKm, radiusKm, tsunami };

  if (!Number.isFinite(magnitude) || magnitude < 5) {
    return { ...base, send: false, reason: 'Magnitudo di bawah ambang siaran M5,0' };
  }
  if (isDuplicateQuake(sentQuakeIds, quake.id)) {
    return { ...base, send: false, reason: 'Kejadian yang sama sudah pernah dikirim (dedup)' };
  }
  if (!isQuakeFresh(quake, now)) {
    return { ...base, send: false, reason: 'Kejadian sudah lebih dari 6 jam, tidak disiarkan sebagai peringatan baru' };
  }
  if (tsunami) {
    return {
      ...base,
      send: true,
      reason: `BMKG menyatakan potensi tsunami untuk gempa M${magnitude.toFixed(1)} ini, jadi disiarkan ke semua pelanggan (${Math.round(distanceKm)} km dari ${city?.name || 'lokasi Anda'})`
    };
  }
  if (distanceKm <= radiusKm) {
    return {
      ...base,
      send: true,
      reason: `Gempa M${magnitude.toFixed(1)} berjarak ${Math.round(distanceKm)} km dari ${city?.name || 'lokasi Anda'}, di dalam radius dampak ${radiusKm} km untuk magnitudo ini (sumber BMKG)`
    };
  }
  return {
    ...base,
    send: false,
    reason: `Jarak ${Math.round(distanceKm)} km di luar radius dampak ${radiusKm} km untuk M${magnitude.toFixed(1)}`
  };
}

export function heavyRainDecision(maxRainMmPerHour, thresholdMm = 10) {
  const value = Number(maxRainMmPerHour);
  return {
    send: Number.isFinite(value) && value >= thresholdMm,
    reason: Number.isFinite(value)
      ? `Prakiraan hujan maksimum ${value} mm/jam dalam 6 jam ke depan (ambang peringatan ${thresholdMm} mm/jam, sumber Open-Meteo)`
      : 'Data prakiraan hujan tidak tersedia'
  };
}

export function wildfireDecision(nearbyHighConfidenceCount, { radiusKm = 50, minCount = 3 } = {}) {
  const count = Number(nearbyHighConfidenceCount) || 0;
  return {
    send: count >= minCount,
    reason: `${count} titik api satelit berkeyakinan tinggi dalam radius ${radiusKm} km (ambang peringatan ${minCount} titik, sumber NASA FIRMS)`
  };
}

/** Waktu lokal naif Open-Meteo + utc_offset_seconds -> epoch, bebas zona server. */
export function parseOpenMeteoLocalEpoch(localIso, utcOffsetSeconds) {
  if (!localIso || typeof localIso !== 'string') return null;
  const match = localIso.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!match) return null;
  const [, y, mo, d, h, mi, s] = match;
  const offset = Number(utcOffsetSeconds);
  return Date.UTC(+y, +mo - 1, +d, +h, +mi, +(s || 0)) - (Number.isFinite(offset) ? offset * 1000 : 0);
}

export function zoneLabelForTimezone(timeZone) {
  return {
    'Asia/Jakarta': 'WIB',
    'Asia/Pontianak': 'WIB',
    'Asia/Makassar': 'WITA',
    'Asia/Ujung_Pandang': 'WITA',
    'Asia/Jayapura': 'WIT'
  }[timeZone] || '';
}

/** Validasi satu kota/lokasi; mengembalikan pesan error atau null. */
export function validateCityInput(city) {
  if (!city || typeof city !== 'object' || Array.isArray(city)) {
    return 'Data kota tidak lengkap (name, lat, lon).';
  }
  if (typeof city.name !== 'string' || !city.name.trim() || city.name.trim().length > 100) {
    return 'Data kota tidak lengkap (name, lat, lon).';
  }
  if (!Number.isFinite(city.lat) || city.lat < -12 || city.lat > 7) return 'Koordinat kota di luar wilayah Indonesia.';
  if (!Number.isFinite(city.lon) || city.lon < 93 || city.lon > 142) return 'Koordinat kota di luar wilayah Indonesia.';
  if (city.province !== undefined && (typeof city.province !== 'string' || city.province.trim().length > 100)) {
    return 'Data kota tidak valid.';
  }
  return null;
}

/** Kota bersih {name, province, lat, lon} atau null bila tidak valid. */
export function normalizeCity(city) {
  if (validateCityInput(city)) return null;
  return {
    name: city.name.trim(),
    province: typeof city.province === 'string' ? city.province.trim() : '',
    lat: city.lat,
    lon: city.lon
  };
}

/** Kunci pengelompokan kota (format lama dipertahankan untuk state cooldown). */
export function cityKey(city) {
  const c = normalizeCity(city) || city || {};
  const lat = Number(c.lat);
  const lon = Number(c.lon);
  return `${c.name || '?'}_${Number.isFinite(lat) ? lat.toFixed(2) : '?'}_${Number.isFinite(lon) ? lon.toFixed(2) : '?'}`;
}

/**
 * Dua lokasi dianggap sama bila titiknya praktis sama (~100 m) atau
 * nama+provinsinya sama. Dipakai untuk dedup lokasi favorit.
 */
export function isSameLocation(a, b) {
  const left = normalizeCity(a);
  const right = normalizeCity(b);
  if (!left || !right) return false;
  if (left.lat.toFixed(3) === right.lat.toFixed(3) && left.lon.toFixed(3) === right.lon.toFixed(3)) return true;
  return Boolean(left.province) &&
    left.name.toLowerCase() === right.name.toLowerCase() &&
    left.province.toLowerCase() === right.province.toLowerCase();
}

// ---------------------------------------------------------------------------
// Skema langganan v2: preferensi jenis, jam tenang, lokasi favorit, riwayat
// ---------------------------------------------------------------------------

export const SUBSCRIBER_SCHEMA_VERSION = 2;
export const MAX_SUBSCRIBER_LOCATIONS = 6; // kota utama + maks 5 lokasi favorit
export const MAX_HISTORY_ENTRIES = 50;
export const PUSH_TYPES = ['gempa', 'tsunami', 'hujan', 'karhutla', 'udara', 'gunung', 'laporan', 'perubahan'];

/** Default: semua jenis aktif, jam tenang nonaktif 22:00–06:00. */
export function defaultPreferences() {
  const types = {};
  for (const type of PUSH_TYPES) types[type] = true;
  return { types, quietHours: { enabled: false, start: '22:00', end: '06:00' } };
}

/** 'HH:MM' (00–23:00–59) -> menit sejak tengah malam, atau null. */
export function parseClockMinutes(value) {
  if (typeof value !== 'string') return null;
  const match = value.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return null;
  return hour * 60 + minute;
}

function formatClock(minutes) {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

/**
 * Gabungkan preferensi (boleh parsial) di atas `base`. Nilai tidak valid
 * kembali ke nilai base, supaya data rusak tidak diam-diam mematikan
 * peringatan. Untuk input klien, validasi ketat ada di
 * validatePreferencesInput; fungsi ini untuk migrasi/normalisasi aman.
 */
export function normalizePreferences(input, base = defaultPreferences()) {
  const fallback = base && typeof base === 'object' ? base : defaultPreferences();
  const result = {
    types: { ...defaultPreferences().types, ...(fallback.types || {}) },
    quietHours: { ...defaultPreferences().quietHours, ...(fallback.quietHours || {}) }
  };
  for (const type of PUSH_TYPES) {
    if (typeof result.types[type] !== 'boolean') result.types[type] = true;
  }
  if (typeof result.quietHours.enabled !== 'boolean') result.quietHours.enabled = false;
  for (const field of ['start', 'end']) {
    const minutes = parseClockMinutes(result.quietHours[field]);
    result.quietHours[field] = minutes === null ? defaultPreferences().quietHours[field] : formatClock(minutes);
  }
  if (result.quietHours.start === result.quietHours.end) {
    result.quietHours = { ...defaultPreferences().quietHours, enabled: false };
  }

  if (!input || typeof input !== 'object' || Array.isArray(input)) return result;
  if (input.types && typeof input.types === 'object' && !Array.isArray(input.types)) {
    for (const type of PUSH_TYPES) {
      if (typeof input.types[type] === 'boolean') result.types[type] = input.types[type];
    }
  }
  const quiet = input.quietHours;
  if (quiet && typeof quiet === 'object' && !Array.isArray(quiet)) {
    if (typeof quiet.enabled === 'boolean') result.quietHours.enabled = quiet.enabled;
    for (const field of ['start', 'end']) {
      const minutes = parseClockMinutes(quiet[field]);
      if (minutes !== null) result.quietHours[field] = formatClock(minutes);
    }
    if (result.quietHours.start === result.quietHours.end) {
      // Rentang kosong/24 jam ambigu: jangan menebak, kembalikan default nonaktif.
      result.quietHours = { ...defaultPreferences().quietHours, enabled: false };
    }
  }
  return result;
}

/** Validasi ketat preferensi dari klien; error atau null. Boleh parsial. */
export function validatePreferencesInput(preferences) {
  if (preferences === undefined) return null;
  if (!preferences || typeof preferences !== 'object' || Array.isArray(preferences)) {
    return 'Preferensi tidak valid.';
  }
  for (const key of Object.keys(preferences)) {
    if (key !== 'types' && key !== 'quietHours') return 'Preferensi tidak valid.';
  }
  if (preferences.types !== undefined) {
    const types = preferences.types;
    if (!types || typeof types !== 'object' || Array.isArray(types)) return 'Preferensi jenis tidak valid.';
    for (const [key, value] of Object.entries(types)) {
      if (!PUSH_TYPES.includes(key) || typeof value !== 'boolean') return 'Preferensi jenis tidak valid.';
    }
  }
  if (preferences.quietHours !== undefined) {
    const quiet = preferences.quietHours;
    if (!quiet || typeof quiet !== 'object' || Array.isArray(quiet)) return 'Jam tenang tidak valid.';
    for (const key of Object.keys(quiet)) {
      if (!['enabled', 'start', 'end'].includes(key)) return 'Jam tenang tidak valid.';
    }
    if (quiet.enabled !== undefined && typeof quiet.enabled !== 'boolean') return 'Jam tenang tidak valid.';
    const start = quiet.start === undefined ? null : parseClockMinutes(quiet.start);
    const end = quiet.end === undefined ? null : parseClockMinutes(quiet.end);
    if (quiet.start !== undefined && start === null) return 'Jam tenang tidak valid (format HH:MM).';
    if (quiet.end !== undefined && end === null) return 'Jam tenang tidak valid (format HH:MM).';
    if (start !== null && end !== null && start === end) return 'Jam tenang tidak valid (awal dan akhir sama).';
  }
  return null;
}

/**
 * Daftar lokasi tersimpan: kota utama selalu pertama dan termasuk hitungan,
 * total maks 6 (utama + 5 favorit), tanpa duplikat. Entri tidak valid dibuang (jalur migrasi);
 * input klien divalidasi ketat lebih dulu oleh validateLocationsInput.
 */
export function normalizeLocations(locations, mainCity) {
  const main = normalizeCity(mainCity);
  if (!main) return [];
  const result = [main];
  if (Array.isArray(locations)) {
    for (const item of locations) {
      const location = normalizeCity(item);
      if (!location) continue;
      if (result.some((existing) => isSameLocation(existing, location))) continue;
      result.push(location);
      if (result.length >= MAX_SUBSCRIBER_LOCATIONS) break;
    }
  }
  return result;
}

/** Validasi ketat locations dari klien; error atau null. */
export function validateLocationsInput(locations) {
  if (locations === undefined) return null;
  if (!Array.isArray(locations)) return 'Daftar lokasi tidak valid.';
  if (locations.length > MAX_SUBSCRIBER_LOCATIONS) {
    return `Lokasi terdaftar maksimal ${MAX_SUBSCRIBER_LOCATIONS} (kota utama + 5 favorit).`;
  }
  for (const location of locations) {
    const error = validateCityInput(location);
    if (error) return `Lokasi favorit tidak valid: ${error}`;
  }
  return null;
}

function validateEndpoint(endpoint) {
  if (typeof endpoint !== 'string' || !endpoint || endpoint.length > 2048) return 'Subscription tidak valid.';
  let url;
  try {
    url = new URL(endpoint);
  } catch {
    return 'Subscription tidak valid.';
  }
  if (url.protocol !== 'https:') return 'Endpoint push harus HTTPS.';
  return null;
}

/** Validasi input langganan push (termasuk preferences/locations v2). */
export function validateSubscriptionInput(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return 'Subscription tidak valid.';
  const subscription = body.subscription;
  if (!subscription || typeof subscription !== 'object' || Array.isArray(subscription)) {
    return 'Subscription tidak valid.';
  }
  const endpointError = validateEndpoint(subscription.endpoint);
  if (endpointError) return endpointError;
  const p256dh = subscription.keys?.p256dh;
  const auth = subscription.keys?.auth;
  if (typeof p256dh !== 'string' || !p256dh || p256dh.length > 512) return 'Subscription tidak valid.';
  if (typeof auth !== 'string' || !auth || auth.length > 512) return 'Subscription tidak valid.';
  const cityError = validateCityInput(body.city);
  if (cityError) return cityError;
  return validateLocationsInput(body.locations) || validatePreferencesInput(body.preferences);
}

/** Validasi body POST /api/push/history {endpoint}. */
export function validateHistoryInput(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return 'endpoint wajib diisi.';
  return validateEndpoint(body.endpoint) ? 'endpoint tidak valid.' : null;
}

// --- Riwayat peringatan per penerima (tanpa endpoint/kunci) ---

function cleanText(value, maxLength) {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLength);
}

/**
 * Satu entri riwayat bersih (whitelist field saja): endpoint dan kunci push
 * tidak pernah ikut tersimpan/dikembalikan. Null bila tidak layak.
 */
export function sanitizeHistoryEntry(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
  const title = cleanText(entry.title, 200);
  const body = cleanText(entry.body, 1000);
  if (!title && !body) return null;
  const createdAtRaw = entry.createdAt || entry.sentAt;
  const createdAt = typeof createdAtRaw === 'string' && !Number.isNaN(Date.parse(createdAtRaw))
    ? new Date(createdAtRaw).toISOString()
    : new Date().toISOString();
  const tag = cleanText(entry.tag, 120);
  const id = cleanText(entry.id, 160) || `${createdAt}-${tag || title}`.slice(0, 160);
  return {
    id,
    title,
    body,
    type: PUSH_TYPES.includes(entry.type) ? entry.type : 'perubahan',
    city: cleanText(typeof entry.city === 'string' ? entry.city : entry.city?.name, 100),
    source: cleanText(entry.source, 100),
    reason: cleanText(entry.reason, 500),
    tag,
    createdAt,
    sentAt: createdAt
  };
}

/**
 * Tambahkan entri baru (urutan kronologis) ke riwayat; hasil terbaru-dulu,
 * maks 50, tanpa duplikat id. Riwayat lama yang rusak dibersihkan.
 */
export function appendHistoryEntries(history, entries, max = MAX_HISTORY_ENTRIES) {
  const fresh = (Array.isArray(entries) ? entries : [entries])
    .map(sanitizeHistoryEntry)
    .filter(Boolean)
    .reverse();
  const seen = new Set(fresh.map((entry) => entry.id));
  const old = (Array.isArray(history) ? history : [])
    .map(sanitizeHistoryEntry)
    .filter((entry) => entry && !seen.has(entry.id));
  return [...fresh, ...old].slice(0, max);
}

/** Riwayat milik satu endpoint saja; endpoint tak dikenal -> [] (tanpa oracle). */
export function historyForEndpoint(subscribers, endpoint) {
  if (typeof endpoint !== 'string' || !endpoint) return [];
  const sub = (Array.isArray(subscribers) ? subscribers : []).find((s) => s?.endpoint === endpoint);
  if (!sub) return [];
  return appendHistoryEntries(sub.history, []);
}

// --- Kesehatan langganan: pengiriman berhasil terakhir per perangkat ---
// Field aditif di skema v2 (tanpa naik versi): lastDeliveredAt/lastDeliveryKind.
// Record lama tanpa field ini berarti "belum tercatat", bukan "gagal".

export const DELIVERY_KINDS = [...PUSH_TYPES, 'uji-mandiri', 'uji-admin', 'simulasi'];

function normalizeDeliveryHealth(record) {
  const at = typeof record?.lastDeliveredAt === 'string' &&
    !Number.isNaN(Date.parse(record.lastDeliveredAt))
    ? new Date(record.lastDeliveredAt).toISOString()
    : null;
  return {
    lastDeliveredAt: at,
    lastDeliveryKind: at && DELIVERY_KINDS.includes(record?.lastDeliveryKind)
      ? record.lastDeliveryKind
      : null
  };
}

/**
 * Terapkan catatan pengiriman berhasil (Map/objek endpoint -> {at, kind})
 * ke daftar langganan di tempat. Waktu tidak pernah mundur; endpoint yang
 * tidak dikenal diabaikan. Mengembalikan jumlah record yang berubah.
 */
export function applyDeliveryHealth(subscribers, deliveries) {
  const entries = deliveries instanceof Map
    ? deliveries
    : new Map(Object.entries(deliveries || {}));
  let updated = 0;
  for (const sub of Array.isArray(subscribers) ? subscribers : []) {
    const delivery = entries.get(sub?.endpoint);
    if (!delivery) continue;
    const atMs = typeof delivery.at === 'number' ? delivery.at : Date.parse(delivery.at);
    if (!Number.isFinite(atMs)) continue;
    const currentMs = sub.lastDeliveredAt ? Date.parse(sub.lastDeliveredAt) : NaN;
    if (Number.isFinite(currentMs) && currentMs >= atMs) continue;
    sub.lastDeliveredAt = new Date(atMs).toISOString();
    sub.lastDeliveryKind = DELIVERY_KINDS.includes(delivery.kind) ? delivery.kind : null;
    updated++;
  }
  return updated;
}

/**
 * Kesehatan langganan milik satu endpoint saja, tanpa endpoint/kunci.
 * Endpoint tak dikenal -> registered:false agar klien bisa menawarkan
 * pendaftaran ulang (endpoint sendiri adalah rahasia perangkat pemanggil).
 */
export function subscriptionHealthForEndpoint(subscribers, endpoint) {
  const empty = {
    registered: false,
    lastDeliveredAt: null,
    lastDeliveryKind: null,
    city: null,
    locationsCount: 0,
    updatedAt: null
  };
  if (typeof endpoint !== 'string' || !endpoint) return empty;
  const sub = (Array.isArray(subscribers) ? subscribers : []).find((s) => s?.endpoint === endpoint);
  if (!sub) return empty;
  const migrated = migrateSubscriber(sub);
  if (!migrated) return empty;
  return {
    registered: true,
    lastDeliveredAt: migrated.lastDeliveredAt,
    lastDeliveryKind: migrated.lastDeliveryKind,
    city: migrated.city,
    locationsCount: migrated.locations.length,
    updatedAt: migrated.updatedAt
  };
}

/**
 * Migrasi aman satu record langganan (lama atau v2) ke skema v2.
 * Record lama tanpa field baru mendapat default semua-aktif dan
 * locations=[kota utama]. Null hanya bila endpoint/kunci/kota tidak valid.
 */
export function migrateSubscriber(record, now = new Date()) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return null;
  if (validateEndpoint(record.endpoint)) return null;
  const p256dh = record.keys?.p256dh;
  const auth = record.keys?.auth;
  if (typeof p256dh !== 'string' || !p256dh || p256dh.length > 512) return null;
  if (typeof auth !== 'string' || !auth || auth.length > 512) return null;
  const city = normalizeCity(record.city);
  if (!city) return null;
  const updatedAt = typeof record.updatedAt === 'string' && !Number.isNaN(Date.parse(record.updatedAt))
    ? new Date(record.updatedAt).toISOString()
    : new Date(now).toISOString();
  return {
    schemaVersion: SUBSCRIBER_SCHEMA_VERSION,
    endpoint: record.endpoint,
    keys: { p256dh, auth },
    city,
    locations: normalizeLocations(record.locations, city),
    preferences: normalizePreferences(record.preferences),
    history: appendHistoryEntries(record.history, []),
    ...normalizeDeliveryHealth(record),
    updatedAt
  };
}

/** Migrasi daftar langganan; duplikat endpoint: data terakhir menang. */
export function migrateSubscribers(records, now = new Date()) {
  const byEndpoint = new Map();
  for (const record of Array.isArray(records) ? records : []) {
    const migrated = migrateSubscriber(record, now);
    if (migrated) byEndpoint.set(migrated.endpoint, migrated);
  }
  return [...byEndpoint.values()];
}

/**
 * Bangun record v2 dari permintaan subscribe.
 *
 * Klien lama yang tidak mengirim preferences/locations TIDAK menghapus
 * preferensi, lokasi favorit, dan riwayat yang sudah tersimpan; hanya kota
 * utama (dan kunci) diperbarui, dan kota utama dipastikan masuk locations.
 * Preferensi parsial digabung di atas preferensi lama.
 */
export function buildSubscriptionRecord({ existing, subscription, city, preferences, locations, now = new Date() } = {}) {
  const previous = existing ? migrateSubscriber(existing, now) : null;
  const mainCity = normalizeCity(city);
  const basePreferences = previous ? previous.preferences : defaultPreferences();
  const nextLocations = locations === undefined
    ? normalizeLocations(previous ? previous.locations : [], mainCity)
    : normalizeLocations(locations, mainCity);
  return {
    schemaVersion: SUBSCRIBER_SCHEMA_VERSION,
    endpoint: subscription.endpoint,
    keys: { p256dh: subscription.keys.p256dh, auth: subscription.keys.auth },
    city: mainCity,
    locations: nextLocations,
    preferences: preferences === undefined
      ? basePreferences
      : normalizePreferences(preferences, basePreferences),
    history: previous ? previous.history : [],
    lastDeliveredAt: previous ? previous.lastDeliveredAt : null,
    lastDeliveryKind: previous ? previous.lastDeliveryKind : null,
    updatedAt: new Date(now).toISOString()
  };
}

/** Lokasi efektif satu pelanggan (utama + maks 5 favorit). */
export function subscriberLocations(subscriber) {
  return normalizeLocations(subscriber?.locations, subscriber?.city);
}

/**
 * Kelompokkan pelanggan per lokasi favorit untuk pemeriksa per kota.
 * Satu endpoint muncul paling banyak sekali per kota yang sama.
 */
export function groupSubscribersByLocation(subscribers) {
  const groups = new Map();
  for (const sub of Array.isArray(subscribers) ? subscribers : []) {
    const locations = subscriberLocations(sub);
    locations.forEach((location, index) => {
      const key = cityKey(location);
      if (!groups.has(key)) groups.set(key, { key, city: location, entries: [], seen: new Set() });
      const group = groups.get(key);
      if (group.seen.has(sub.endpoint)) return;
      group.seen.add(sub.endpoint);
      group.entries.push({ sub, location, isMain: index === 0 });
    });
  }
  for (const group of groups.values()) delete group.seen;
  return groups;
}

// --- Zona waktu kota dari longitude (WIB/WITA/WIT) ---

/**
 * Zona dari longitude, batas sama dengan frontend (src/utils/timezone.js):
 * >=125 WIT, >=114 WITA, selain itu WIB. Pendekatan kasar yang disengaja:
 * cukup untuk jam tenang dan jadwal laporan, bukan batas administratif.
 */
export function zoneForLongitude(lon) {
  const value = Number(lon);
  if (Number.isFinite(value) && value >= 125) return { label: 'WIT', offsetHours: 9, timeZone: 'Asia/Jayapura' };
  if (Number.isFinite(value) && value >= 114) return { label: 'WITA', offsetHours: 8, timeZone: 'Asia/Makassar' };
  return { label: 'WIB', offsetHours: 7, timeZone: 'Asia/Jakarta' };
}

/** Waktu lokal kota pada epoch tertentu, bebas zona waktu server. */
export function localTimeForCity(city, epochMs = Date.now()) {
  const zone = zoneForLongitude(city?.lon);
  const local = new Date(epochMs + zone.offsetHours * 3600 * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  const hour = local.getUTCHours();
  const minute = local.getUTCMinutes();
  return {
    date: `${local.getUTCFullYear()}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())}`,
    hour,
    minute,
    minutes: hour * 60 + minute,
    label: zone.label,
    offsetHours: zone.offsetHours,
    timeZone: zone.timeZone
  };
}

/** Apakah jam tenang aktif pada waktu lokal kota yang diberikan? */
export function isQuietHoursActive(preferences, city, now = Date.now()) {
  const quiet = normalizePreferences(preferences).quietHours;
  if (!quiet.enabled) return false;
  const start = parseClockMinutes(quiet.start);
  const end = parseClockMinutes(quiet.end);
  if (start === null || end === null || start === end) return false;
  const { minutes } = localTimeForCity(city, now);
  // Rentang boleh melewati tengah malam (mis. 22:00–06:00); akhir eksklusif.
  return start < end ? minutes >= start && minutes < end : minutes >= start || minutes < end;
}

/**
 * Gerbang pengiriman murni untuk satu notifikasi ke satu penerima.
 *
 * Keputusan yang disengaja dan terdokumentasi:
 * 1. Jenis yang dimatikan pengguna TIDAK PERNAH dikirim, termasuk gempa dan
 *    tsunami. Pilihan eksplisit pengguna dihormati; aplikasi tetap bisa
 *    dibuka untuk melihat data.
 * 2. Jam tenang membungkam notifikasi non-urgent menurut zona kota terkait
 *    (lokasi favorit untuk peringatan per lokasi, kota utama untuk nasional).
 * 3. Urgent keselamatan (potensi tsunami, gempa M>=6) MENEMBUS jam tenang,
 *    karena menunggu sampai pagi bisa membahayakan. Urgent tidak menembus
 *    jenis yang dimatikan (poin 1).
 */
export function deliveryGate({ type, urgent = false, preferences, city, now = Date.now() } = {}) {
  if (!PUSH_TYPES.includes(type)) {
    return { send: false, blockedBy: 'unknown-type', quiet: false, urgent: Boolean(urgent), reason: `Jenis notifikasi tidak dikenal: ${type}` };
  }
  const prefs = normalizePreferences(preferences);
  if (prefs.types[type] === false) {
    return { send: false, blockedBy: 'type', quiet: false, urgent: Boolean(urgent), reason: `Jenis ${type} dimatikan pengguna` };
  }
  const quiet = isQuietHoursActive(prefs, city, now);
  if (quiet && !urgent) {
    const local = localTimeForCity(city, now);
    return {
      send: false,
      blockedBy: 'quiet',
      quiet: true,
      urgent: false,
      reason: `Jam tenang ${prefs.quietHours.start}–${prefs.quietHours.end} ${local.label} aktif di ${city?.name || 'kota Anda'}`
    };
  }
  return {
    send: true,
    blockedBy: null,
    quiet,
    urgent: Boolean(urgent),
    reason: quiet ? 'Urgent keselamatan menembus jam tenang' : 'Jenis aktif dan di luar jam tenang'
  };
}

// --- Revisi BMKG: tsunami baru / magnitudo naik pada kejadian yang sama ---

/**
 * Identitas kejadian untuk revisi. Id BMKG lama memuat tanggal_jam_koordinat;
 * koordinat revisi bisa bergeser sedikit, jadi kunci memakai tanggal+jam dan
 * koordinat dibulatkan ke 0,5 derajat.
 */
export function quakeEventKey(quake) {
  const tanggal = String(quake?.tanggal || quake?.date || '').trim();
  const jam = String(quake?.jam || quake?.time || '').trim();
  const lat = Number(quake?.lat);
  const lon = Number(quake?.lon);
  if (tanggal && jam && Number.isFinite(lat) && Number.isFinite(lon)) {
    const roundHalf = (v) => (Math.round(v * 2) / 2).toFixed(1);
    return `${tanggal}|${jam}|${roundHalf(lat)}|${roundHalf(lon)}`;
  }
  return String(quake?.id || '');
}

/**
 * Apakah revisi layak memicu ulang ke penerima yang sudah menerima versi
 * sebelumnya? Hanya dua pemicu: potensi tsunami BARU muncul, atau magnitudo
 * naik >= 0,5. Peringatan biasa yang sama tidak pernah diulang. Kejadian
 * harus masih segar (<= 6 jam) agar revisi lama tidak jadi alarm baru.
 */
export function quakeRevisionDecision(previous, quake, { now = Date.now() } = {}) {
  const magnitude = Number(quake?.magnitude);
  const tsunami = hasTsunamiPotential(quake?.potensi);
  const base = { magnitude, tsunami };
  if (!previous || typeof previous !== 'object') {
    return { ...base, retrigger: false, kind: null, reason: 'Belum ada versi sebelumnya untuk penerima ini' };
  }
  if (!Number.isFinite(magnitude)) {
    return { ...base, retrigger: false, kind: null, reason: 'Magnitudo revisi tidak valid' };
  }
  if (!isQuakeFresh(quake, now)) {
    return { ...base, retrigger: false, kind: null, reason: 'Kejadian sudah tidak segar, revisi tidak disiarkan ulang' };
  }
  if (tsunami && !previous.tsunami) {
    return {
      ...base,
      retrigger: true,
      kind: 'tsunami-baru',
      reason: `Revisi BMKG: gempa M${magnitude.toFixed(1)} kini dinyatakan berpotensi tsunami (sebelumnya tidak)`
    };
  }
  const previousMagnitude = Number(previous.magnitude);
  if (Number.isFinite(previousMagnitude) && magnitude - previousMagnitude >= 0.5 - 1e-9) {
    return {
      ...base,
      retrigger: true,
      kind: 'magnitudo-naik',
      reason: `Revisi BMKG: magnitudo naik dari M${previousMagnitude.toFixed(1)} menjadi M${magnitude.toFixed(1)}`
    };
  }
  return { ...base, retrigger: false, kind: null, reason: 'Revisi tidak memenuhi pemicu ulang (tsunami baru atau magnitudo naik >= 0,5)' };
}

// --- State pemeriksa: normalisasi + pemangkasan ---

function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

/**
 * Normalisasi state lama/baru tanpa membuang field yang belum dikenal.
 * sentQuakes lama dipertahankan; quakeAlerts menyimpan versi per penerima
 * untuk revisi; dailyReports menyimpan tanggal lokal terakhir per penerima
 * (lastDailyDigest global lama tetap dibaca sebagai lantai anti-dobel).
 */
export function normalizePushState(state) {
  const raw = asObject(state);
  return {
    ...raw,
    sentQuakes: Array.isArray(raw.sentQuakes) ? raw.sentQuakes.filter((id) => typeof id === 'string').slice(-200) : [],
    quakeAlerts: asObject(raw.quakeAlerts),
    lastRainWarn: asObject(raw.lastRainWarn),
    lastRainStart: asObject(raw.lastRainStart),
    lastKarhutlaWarn: asObject(raw.lastKarhutlaWarn),
    lastAir: asObject(raw.lastAir),
    dailyReports: asObject(raw.dailyReports)
  };
}

/** Pangkas state agar file tidak tumbuh tanpa batas. Mengubah state di tempat. */
export function prunePushState(state, now = Date.now()) {
  const normalized = normalizePushState(state);
  Object.assign(state, normalized);

  const quakeEntries = Object.entries(state.quakeAlerts)
    .filter(([, entry]) => entry && typeof entry === 'object')
    .sort((a, b) => (Number(b[1].updatedAt) || 0) - (Number(a[1].updatedAt) || 0))
    .slice(0, 200);
  state.quakeAlerts = Object.fromEntries(quakeEntries);

  const cutoff = now - 7 * 24 * 3600 * 1000;
  for (const field of ['lastRainWarn', 'lastRainStart', 'lastKarhutlaWarn']) {
    for (const [key, value] of Object.entries(state[field])) {
      if (!(Number(value) >= cutoff)) delete state[field][key];
    }
  }
  for (const [key, value] of Object.entries(state.lastAir)) {
    if (!(Number(value?.ts) >= cutoff)) delete state.lastAir[key];
  }
  const oldestDate = new Date(cutoff).toISOString().slice(0, 10);
  for (const [key, value] of Object.entries(state.dailyReports)) {
    if (typeof value !== 'string' || value < oldestDate) delete state.dailyReports[key];
  }
  return state;
}

/** Kunci cooldown/state per kota + penerima (recipientKey = hash endpoint). */
export function recipientStateKey(cityKeyValue, recipientKey) {
  return `${cityKeyValue}|${recipientKey}`;
}

/**
 * Keputusan laporan harian per penerima menurut zona kota UTAMA-nya.
 * Jatuh tempo bila jam lokal sudah mencapai jam laporan dan tanggal lokal
 * ini belum tercatat terkirim untuk penerima tersebut. State lama
 * lastDailyDigest (tanggal WITA global) diperlakukan sebagai lantai:
 * tanggal lokal <= lantai dianggap sudah terkirim, mencegah dobel sesaat
 * setelah upgrade.
 */
export function dailyReportDecision(subscriber, state, { now = Date.now(), hour = 7, recipientKey } = {}) {
  const city = normalizeCity(subscriber?.city);
  const local = localTimeForCity(city, now);
  const safeHour = Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : 7;
  const key = recipientKey || String(subscriber?.endpoint || '').slice(-24);
  const lastForRecipient = state?.dailyReports?.[key];
  const legacyFloor = typeof state?.lastDailyDigest === 'string' ? state.lastDailyDigest : null;
  const alreadySent = lastForRecipient === local.date ||
    (lastForRecipient === undefined && legacyFloor !== null && local.date <= legacyFloor);
  const due = !alreadySent && local.minutes >= safeHour * 60;
  return {
    due,
    alreadySent,
    localDate: local.date,
    label: local.label,
    hour: safeHour,
    recipientKey: key,
    reason: alreadySent
      ? `Laporan ${local.date} (${local.label}) sudah terkirim untuk penerima ini`
      : due
        ? `Sudah pukul ${String(safeHour).padStart(2, '0')}:00 ${local.label} di ${city?.name || 'kota utama'}`
        : `Belum pukul ${String(safeHour).padStart(2, '0')}:00 ${local.label} di ${city?.name || 'kota utama'}`
  };
}

/** Perbandingan kunci admin tanpa membocorkan panjang lewat timing sederhana. */
export function isAuthorizedAdmin(request, serverKey) {
  const expected = String(serverKey || '').trim();
  if (!expected) return false;
  const provided = String(request?.headers?.get?.('x-sim-key') || '').trim();
  if (provided.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= provided.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}
