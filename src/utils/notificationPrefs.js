/**
 * Preferensi notifikasi & lokasi favorit GeoSiaga (logika murni, teruji).
 *
 * Bentuk yang dikirim ke server (kontrak POST /api/push/subscribe):
 *   preferences: {
 *     types: { gempa, tsunami, hujan, karhutla, udara, gunung, laporan, perubahan: boolean },
 *     quietHours: { enabled: boolean, start: 'HH:MM', end: 'HH:MM' }
 *   }
 *   locations: [{ name, province, detail, district, regency, lat, lon }] (maks 5)
 *
 * Default: semua jenis aktif, jam tenang nonaktif 22:00–06:00.
 */

export const MAX_FAVORITE_LOCATIONS = 5;

export const NOTIFICATION_PREFS_STORAGE_KEY = 'geosiaga_notification_preferences';
export const FAVORITE_LOCATIONS_STORAGE_KEY = 'geosiaga_favorite_locations';

export const NOTIFICATION_TYPES = [
  { key: 'gempa', label: 'Gempa bumi', description: 'Gempa signifikan di sekitar lokasi Anda.' },
  { key: 'tsunami', label: 'Tsunami', description: 'Potensi tsunami dari BMKG.' },
  { key: 'hujan', label: 'Hujan lebat', description: 'Hujan ekstrem yang berisiko banjir.' },
  { key: 'karhutla', label: 'Karhutla', description: 'Titik panas kebakaran hutan dan lahan.' },
  { key: 'udara', label: 'Kualitas udara', description: 'Udara tidak sehat (AQI tinggi).' },
  { key: 'gunung', label: 'Gunung api', description: 'Perubahan aktivitas gunung api.' },
  { key: 'laporan', label: 'Laporan berkala', description: 'Ringkasan kondisi wilayah secara berkala.' },
  { key: 'perubahan', label: 'Perubahan penting', description: 'Perubahan status penting lainnya di wilayah Anda.' }
];

export const NOTIFICATION_TYPE_KEYS = NOTIFICATION_TYPES.map((t) => t.key);

export function defaultNotificationPreferences() {
  const types = {};
  for (const key of NOTIFICATION_TYPE_KEYS) types[key] = true;
  return {
    types,
    quietHours: { enabled: false, start: '22:00', end: '06:00' }
  };
}

/** Normalisasi jam ke 'HH:MM' (00–23 : 00–59); invalid -> fallback. */
export function normalizeTime(value, fallback) {
  if (typeof value !== 'string') return fallback;
  const match = value.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return fallback;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return fallback;
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

/**
 * Normalisasi preferensi dari sumber apa pun (localStorage lama, input UI).
 * Jenis yang tidak dikenal dibuang; nilai non-boolean kembali ke default aktif,
 * supaya data rusak tidak diam-diam mematikan peringatan.
 */
export function normalizeNotificationPreferences(input) {
  const defaults = defaultNotificationPreferences();
  if (!input || typeof input !== 'object') return defaults;

  const types = {};
  const rawTypes = input.types && typeof input.types === 'object' ? input.types : {};
  for (const key of NOTIFICATION_TYPE_KEYS) {
    types[key] = typeof rawTypes[key] === 'boolean' ? rawTypes[key] : defaults.types[key];
  }

  const rawQuiet =
    input.quietHours && typeof input.quietHours === 'object' ? input.quietHours : {};
  return {
    types,
    quietHours: {
      enabled: rawQuiet.enabled === true,
      start: normalizeTime(rawQuiet.start, defaults.quietHours.start),
      end: normalizeTime(rawQuiet.end, defaults.quietHours.end)
    }
  };
}

/**
 * Satu lokasi favorit yang valid, atau null bila tidak layak
 * disimpan/dikirim. Batas wilayah sama dengan validasi server
 * (lat -12..7, lon 93..142): favorit di luar Indonesia — mis. GPS
 * saat di luar negeri — ditolak di sini, bukan membuat seluruh
 * pendaftaran push gagal 400 di server.
 */
export function normalizeFavoriteLocation(input) {
  if (!input || typeof input !== 'object') return null;
  const name = typeof input.name === 'string' ? input.name.trim().slice(0, 80) : '';
  const province =
    typeof input.province === 'string' ? input.province.trim().slice(0, 80) : '';
  const lat = Number(input.lat);
  const lon = Number(input.lon);
  if (!name) return null;
  if (!Number.isFinite(lat) || lat < -12 || lat > 7) return null;
  if (!Number.isFinite(lon) || lon < 93 || lon > 142) return null;
  const detail = typeof input.detail === 'string' ? input.detail.trim().slice(0, 160) : '';
  const district = typeof input.district === 'string' ? input.district.trim().slice(0, 80) : '';
  const regency = typeof input.regency === 'string' ? input.regency.trim().slice(0, 80) : '';
  const out = { name, province, lat, lon };
  if (detail) out.detail = detail;
  if (district) out.district = district;
  if (regency) out.regency = regency;
  return out;
}

/** Kunci identitas favorit: nama (tanpa peduli huruf besar/kecil) + koordinat ~100 m. */
export function favoriteLocationKey(location) {
  const normalized = normalizeFavoriteLocation(location);
  if (!normalized) return null;
  return [
    normalized.name.toLowerCase(),
    normalized.lat.toFixed(3),
    normalized.lon.toFixed(3)
  ].join('|');
}

/**
 * Dua lokasi dianggap sama bila titiknya praktis sama (~100 m), walau namanya
 * beda (mis. hasil GPS vs nama kota), atau nama+provinsinya sama.
 */
export function isSameFavoriteLocation(a, b) {
  const left = normalizeFavoriteLocation(a);
  const right = normalizeFavoriteLocation(b);
  if (!left || !right) return false;
  const samePoint =
    Math.abs(left.lat - right.lat) <= 0.001 && Math.abs(left.lon - right.lon) <= 0.001;
  if (samePoint) return true;
  return (
    left.name.toLowerCase() === right.name.toLowerCase() &&
    left.province.toLowerCase() === right.province.toLowerCase() &&
    left.province !== ''
  );
}

/** Daftar favorit bersih: valid, tanpa duplikat, maks 5. */
export function normalizeFavoriteLocations(input) {
  if (!Array.isArray(input)) return [];
  const result = [];
  for (const item of input) {
    const location = normalizeFavoriteLocation(item);
    if (!location) continue;
    if (result.some((existing) => isSameFavoriteLocation(existing, location))) continue;
    result.push(location);
    if (result.length >= MAX_FAVORITE_LOCATIONS) break;
  }
  return result;
}

/**
 * Tambah favorit tanpa mengubah daftar asal.
 * @returns {{locations: Array, added: boolean, reason: 'added'|'duplicate'|'full'|'invalid'}}
 */
export function addFavoriteLocation(locations, location) {
  const current = normalizeFavoriteLocations(locations);
  const candidate = normalizeFavoriteLocation(location);
  if (!candidate) return { locations: current, added: false, reason: 'invalid' };
  if (current.some((existing) => isSameFavoriteLocation(existing, candidate))) {
    return { locations: current, added: false, reason: 'duplicate' };
  }
  if (current.length >= MAX_FAVORITE_LOCATIONS) {
    return { locations: current, added: false, reason: 'full' };
  }
  return { locations: [...current, candidate], added: true, reason: 'added' };
}

export function removeFavoriteLocation(locations, location) {
  return normalizeFavoriteLocations(locations).filter(
    (existing) => !isSameFavoriteLocation(existing, location)
  );
}

export function isFavoriteLocation(locations, location) {
  return normalizeFavoriteLocations(locations).some((existing) =>
    isSameFavoriteLocation(existing, location)
  );
}

/**
 * Sidik jari pendaftaran push (kota + favorit + preferensi). Dipakai App untuk
 * tidak mendaftar ulang ke server bila tidak ada yang berubah.
 */
export function pushRegistrationSignature(city, locations, preferences) {
  const normalizedCity = normalizeFavoriteLocation(city);
  return JSON.stringify({
    city: normalizedCity,
    locations: normalizeFavoriteLocations(locations),
    preferences: normalizeNotificationPreferences(preferences)
  });
}

// --- Penyimpanan lokal (storage bisa disuntik untuk pengujian) ---

function defaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function readJson(storage, key) {
  const store = storage || defaultStorage();
  if (!store) return null;
  try {
    const raw = store.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeJson(storage, key, value) {
  const store = storage || defaultStorage();
  if (!store) return false;
  try {
    store.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function loadNotificationPreferences(storage) {
  return normalizeNotificationPreferences(readJson(storage, NOTIFICATION_PREFS_STORAGE_KEY));
}

export function saveNotificationPreferences(preferences, storage) {
  const normalized = normalizeNotificationPreferences(preferences);
  writeJson(storage, NOTIFICATION_PREFS_STORAGE_KEY, normalized);
  return normalized;
}

export function loadFavoriteLocations(storage) {
  return normalizeFavoriteLocations(readJson(storage, FAVORITE_LOCATIONS_STORAGE_KEY));
}

export function saveFavoriteLocations(locations, storage) {
  const normalized = normalizeFavoriteLocations(locations);
  writeJson(storage, FAVORITE_LOCATIONS_STORAGE_KEY, normalized);
  return normalized;
}

/**
 * Apakah jam tenang sedang berlaku pada waktu lokal perangkat.
 * Mendukung rentang melewati tengah malam (mis. 22:00–06:00).
 * start === end dianggap tidak ada jendela jam tenang.
 */
export function isQuietHoursActive(preferences, date = new Date()) {
  const { quietHours } = normalizeNotificationPreferences(preferences);
  if (!quietHours.enabled || quietHours.start === quietHours.end) return false;
  const toMinutes = (time) => {
    const [hour, minute] = time.split(':').map(Number);
    return hour * 60 + minute;
  };
  const now = date.getHours() * 60 + date.getMinutes();
  const start = toMinutes(quietHours.start);
  const end = toMinutes(quietHours.end);
  return start < end ? now >= start && now < end : now >= start || now < end;
}
