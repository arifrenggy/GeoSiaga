/**
 * Lokasi GPS presisi opt-in GeoSiaga (logika murni, teruji).
 *
 * Prinsip privasi (batch 4):
 * - GPS hanya diminta setelah pengguna menekan tombol dan membaca
 *   penjelasan privasi; tidak pernah otomatis saat aplikasi dibuka.
 * - Koordinat GPS tersimpan LOKAL di perangkat ini (localStorage) dan
 *   dipakai di perangkat untuk jarak ke gempa/gunung/titik panas serta
 *   perkiraan guncangan.
 * - Koordinat GPS TIDAK dikirim ke server notifikasi GeoSiaga hanya
 *   karena GPS aktif. Ia baru dikirim bila pengguna secara eksplisit
 *   menjadikannya lokasi notifikasi atau menambahkannya ke favorit
 *   lewat pengaturan notifikasi. Karena itu "lokasi yang ditampilkan"
 *   (location) dan "lokasi notifikasi" (notificationCity) adalah dua
 *   hal terpisah di sini.
 * - Koordinat di luar wilayah Indonesia ditolak untuk notifikasi/
 *   favorit, sesuai validasi server yang sudah ada (lat -12..7,
 *   lon 93..142). GPS luar negeri tetap boleh ditampilkan lokal,
 *   dengan penjelasan jujur bahwa notifikasi tidak bisa memakainya.
 * - Izin ditolak/timeout/gagal -> pesan jujur; lokasi tidak dikarang.
 */

import { formatDateTimeInZone, timezoneForLongitude } from './timezone.js';

export const GPS_LOCATION_STORAGE_KEY = 'geosiaga_gps_location';
export const NOTIFICATION_CITY_STORAGE_KEY = 'geosiaga_notification_city';

// Batas wilayah yang sama dengan validasi server (server/pushRules.mjs
// validateCityInput) dan validasi gempa frontend.
export const INDONESIA_LAT_RANGE = [-12, 7];
export const INDONESIA_LON_RANGE = [93, 142];

export function isInIndonesia(lat, lon) {
  const nLat = Number(lat);
  const nLon = Number(lon);
  return (
    Number.isFinite(nLat) &&
    nLat >= INDONESIA_LAT_RANGE[0] &&
    nLat <= INDONESIA_LAT_RANGE[1] &&
    Number.isFinite(nLon) &&
    nLon >= INDONESIA_LON_RANGE[0] &&
    nLon <= INDONESIA_LON_RANGE[1]
  );
}

// Kecamatan/kabupaten hanya ikut bila ada, agar bentuk lama tidak berubah.
function withWilayah(base, input) {
  const district = cleanText(input?.district);
  const regency = cleanText(input?.regency);
  if (district) base.district = district;
  if (regency) base.regency = regency;
  return base;
}

function cleanText(value, max = 80) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

/**
 * Satu lokasi GPS yang valid, atau null. Koordinat global yang masuk
 * akal diterima untuk tampilan lokal; kelayakan notifikasi diperiksa
 * terpisah dengan isInIndonesia.
 */
export function normalizeGpsLocation(input) {
  if (!input || typeof input !== 'object') return null;
  const lat = Number(input.lat);
  const lon = Number(input.lon);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) return null;
  if (!Number.isFinite(lon) || lon < -180 || lon > 180) return null;
  const accuracy = Number(input.accuracy);
  return withWilayah({
    name: cleanText(input.name) || 'Lokasi GPS saya',
    province: cleanText(input.province),
    detail: cleanText(input.detail, 160),
    lat,
    lon,
    accuracy: Number.isFinite(accuracy) && accuracy >= 0 ? Math.round(accuracy) : null,
    savedAt:
      typeof input.savedAt === 'string' && !Number.isNaN(Date.parse(input.savedAt))
        ? input.savedAt
        : null,
    // Waktu posisi sebenarnya dari perangkat; berbeda dari savedAt bila
    // titik berasal dari cache. Sumber dan status cache ikut disimpan agar
    // UI tidak menyamarkan posisi lama/perkiraan sebagai GPS segar.
    positionAt:
      typeof input.positionAt === 'string' && !Number.isNaN(Date.parse(input.positionAt))
        ? input.positionAt
        : null,
    positionSource: cleanText(input.positionSource, 60),
    isCached: input.isCached === true,
    isGps: true
  }, input);
}

/**
 * Ringkasan jujur satu posisi GPS: akurasi perkiraan, sumber tahap yang
 * berhasil, dan waktu posisi sebenarnya (bukan waktu tombol ditekan).
 */
export function gpsPositionSummary(input) {
  const gps = normalizeGpsLocation(input);
  if (!gps) return '';
  const parts = [];
  if (gps.accuracy !== null) {
    parts.push(
      gps.accuracy >= 1000
        ? `akurasi ±${(gps.accuracy / 1000).toLocaleString('id-ID', { maximumFractionDigits: 1 })} km`
        : `akurasi ±${gps.accuracy.toLocaleString('id-ID')} m`
    );
  }
  if (gps.positionSource) parts.push(`sumber: ${gps.positionSource}`);
  else if (gps.isCached) parts.push('sumber: posisi tersimpan perangkat (cache)');
  const positionTime = gps.positionAt
    ? formatDateTimeInZone(gps.positionAt, timezoneForLongitude(gps.lon))
    : '';
  if (positionTime) parts.push(`waktu posisi: ${positionTime}`);
  return parts.join(' • ');
}

/** Kota/lokasi biasa (bukan GPS) yang valid, atau null. */
export function normalizePlainLocation(input) {
  if (!input || typeof input !== 'object') return null;
  const lat = Number(input.lat);
  const lon = Number(input.lon);
  const name = cleanText(input.name);
  if (!name) return null;
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) return null;
  if (!Number.isFinite(lon) || lon < -180 || lon > 180) return null;
  return withWilayah({
    name,
    province: cleanText(input.province),
    detail: cleanText(input.detail, 160),
    lat,
    lon,
    isGps: input.isGps === true
  }, input);
}

/** Dua titik praktis sama (~100 m)? */
export function isSamePoint(a, b) {
  if (!a || !b) return false;
  return (
    Number.isFinite(a.lat) &&
    Number.isFinite(a.lon) &&
    Number.isFinite(b.lat) &&
    Number.isFinite(b.lon) &&
    Math.abs(a.lat - b.lat) <= 0.001 &&
    Math.abs(a.lon - b.lon) <= 0.001
  );
}

/**
 * Keadaan awal dari penyimpanan lokal.
 * - notificationCity: kota yang dikirim ke server notifikasi.
 * - location: lokasi yang ditampilkan (GPS tersimpan bila ada).
 * Migrasi versi lama: dulu GPS langsung menjadi lokasi tersimpan dan
 * ikut terdaftar sebagai kota notifikasi. Bila hanya ada simpanan lama
 * itu, ia dipertahankan sebagai notificationCity agar peringatan
 * pengguna lama tidak diam-diam berpindah kota; GPS BARU sesudah ini
 * tidak lagi mengubah notificationCity (lihat applyGpsLocation).
 */
export function resolveInitialLocations({ savedCity, gpsLocation, notificationCity, defaultCity } = {}) {
  const gps = normalizeGpsLocation(gpsLocation);
  const saved = savedCity?.isGps ? normalizeGpsLocation(savedCity) : normalizePlainLocation(savedCity);
  const storedNotification = normalizePlainLocation(notificationCity);
  const fallback = normalizePlainLocation(defaultCity);

  const resolvedNotification =
    storedNotification ||
    (saved && isInIndonesia(saved.lat, saved.lon) ? { ...saved } : null) ||
    fallback;
  const location = gps || saved || resolvedNotification;
  return {
    location,
    gpsLocation: gps || (saved?.isGps ? saved : null),
    notificationCity: resolvedNotification
  };
}

/**
 * GPS baru aktif: hanya lokasi tampilan yang berubah.
 * notificationCity SENGAJA tidak disentuh — inilah jaminan
 * "jangan auto-subscribe GPS".
 */
export function applyGpsLocation(state, gpsLocation) {
  const gps = normalizeGpsLocation(gpsLocation);
  if (!gps) return { ...state, ok: false, reason: 'invalid' };
  return { ...state, location: gps, gpsLocation: gps, ok: true };
}

/** Pengguna memilih kota: kota itu menjadi tampilan + lokasi notifikasi. */
export function applySelectCity(state, city) {
  const selected = normalizePlainLocation({ ...city, isGps: false });
  if (!selected) return { ...state, ok: false, reason: 'invalid' };
  return { ...state, location: selected, notificationCity: selected, ok: true };
}

/**
 * Tindakan eksplisit "jadikan GPS lokasi notifikasi".
 * Ditolak bila GPS tidak ada atau di luar Indonesia (validasi lama).
 */
export function applyUseGpsForNotifications(state) {
  const gps = normalizeGpsLocation(state?.gpsLocation || (state?.location?.isGps ? state.location : null));
  if (!gps) return { ...state, ok: false, reason: 'no-gps' };
  if (!isInIndonesia(gps.lat, gps.lon)) return { ...state, ok: false, reason: 'outside-indonesia' };
  const notificationCity = {
    name: gps.name,
    province: gps.province,
    detail: gps.detail,
    lat: gps.lat,
    lon: gps.lon,
    isGps: true
  };
  return { ...state, notificationCity, ok: true };
}

/**
 * Hapus GPS tersimpan dari perangkat. Bila tampilan sedang memakai GPS,
 * kembali ke lokasi notifikasi. Bila GPS itu sebelumnya secara eksplisit
 * dijadikan lokasi notifikasi, pendaftaran di server TIDAK berubah oleh
 * penghapusan lokal ini — pemanggil harus menjelaskannya ke pengguna.
 */
export function applyClearGpsLocation(state) {
  const wasNotificationCity = Boolean(
    state?.gpsLocation && isSamePoint(state.gpsLocation, state.notificationCity)
  );
  const location = state?.location?.isGps ? state.notificationCity : state?.location;
  return { ...state, location, gpsLocation: null, wasNotificationCity, ok: true };
}

/** Pesan jujur untuk kegagalan geolocation; tidak mengarang lokasi. */
export function gpsErrorMessage(error) {
  const code = error?.code;
  const triedAllStages = Array.isArray(error?.attempts) && error.attempts.length >= 3;
  const triedText = triedAllStages
    ? ' Sudah dicoba posisi tersimpan, GPS presisi, dan jaringan/Wi-Fi.'
    : '';
  if (code === 1) {
    return 'Izin lokasi ditolak. GeoSiaga tidak memakai lokasi apa pun dan lokasi tidak diubah. Untuk mengizinkan, buka pengaturan izin lokasi untuk situs/aplikasi GeoSiaga di peramban atau Pengaturan HP, pilih Izinkan, dan pastikan saklar Lokasi HP menyala. Anda tetap bisa memilih kota secara manual.';
  }
  if (code === 2) {
    return `Posisi tidak tersedia saat ini.${triedText} Kemungkinan saklar Lokasi HP mati, layanan lokasi dibatasi, atau sinyal sangat lemah. Nyalakan Lokasi di Pengaturan HP, nyalakan data/Wi-Fi, lalu coba lagi di tempat terbuka. Lokasi tidak diubah; Anda tetap bisa memilih kota secara manual.`;
  }
  if (code === 3) {
    return `Permintaan lokasi kehabisan waktu (timeout).${triedText} Pastikan saklar Lokasi HP menyala, lalu coba lagi di luar ruangan atau dekat jendela dan beri waktu sampai pencarian selesai. Lokasi tidak diubah; Anda tetap bisa memilih kota secara manual.`;
  }
  if (code === 'insecure') {
    return 'Lokasi hanya bisa diminta melalui koneksi aman HTTPS. Buka GeoSiaga dari alamat resminya, atau pilih kota secara manual.';
  }
  if (code === 'unsupported' || (error?.message && /tidak didukung/i.test(error.message))) {
    return 'Peramban ini tidak mendukung geolocation. Coba peramban lain yang mendukung lokasi, atau pilih kota secara manual.';
  }
  return 'Gagal mendapatkan lokasi. Lokasi tidak diubah; periksa saklar Lokasi dan izin lokasi HP, coba lagi, atau pilih kota secara manual.';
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

export function loadGpsLocation(storage) {
  return normalizeGpsLocation(readJson(storage, GPS_LOCATION_STORAGE_KEY));
}

export function saveGpsLocation(gpsLocation, storage) {
  const gps = normalizeGpsLocation(gpsLocation);
  const store = storage || defaultStorage();
  if (!gps || !store) return gps;
  try {
    store.setItem(GPS_LOCATION_STORAGE_KEY, JSON.stringify(gps));
  } catch {
    // Penyimpanan penuh/diblokir: GPS tetap dipakai sesi ini, tidak fatal.
  }
  return gps;
}

export function clearGpsLocation(storage) {
  const store = storage || defaultStorage();
  try {
    store?.removeItem(GPS_LOCATION_STORAGE_KEY);
  } catch {
    // Abaikan: pemanggil tetap membersihkan state sesi ini.
  }
}

export function loadNotificationCity(storage) {
  return normalizePlainLocation(readJson(storage, NOTIFICATION_CITY_STORAGE_KEY));
}

export function saveNotificationCity(city, storage) {
  const normalized = normalizePlainLocation(city);
  const store = storage || defaultStorage();
  if (!normalized || !store) return normalized;
  try {
    store.setItem(NOTIFICATION_CITY_STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // Tidak fatal; kota sesi ini tetap dipakai.
  }
  return normalized;
}
