import { fullLabelFromAddress } from './locationLabel.js';

/**
 * Strategi lokasi bertahap untuk HP Android kelas bawah (mis. Redmi 12C).
 *
 * Kode lama hanya mencoba sekali: enableHighAccuracy=true, timeout 10 detik,
 * tanpa maximumAge. Di dalam ruangan GPS sering belum mengunci dalam 10
 * detik, sehingga pengguna selalu menerima timeout walaupun perangkat
 * sebenarnya punya posisi tersimpan atau posisi perkiraan jaringan/Wi-Fi.
 *
 * Urutan baru:
 * 1. cache   — posisi tersimpan perangkat yang masih segar (maks. 2 menit);
 * 2. gps     — akurasi tinggi dengan waktu mengunci yang cukup (20 detik);
 * 3. network — akurasi perkiraan jaringan/Wi-Fi (20 detik).
 *
 * Izin ditolak (code 1) berhenti segera. Kegagalan lain lanjut ke tahap
 * berikutnya; posisi cache yang lebih lama tetap disimpan sebagai cadangan
 * berlabel jujur bila pencarian posisi segar gagal.
 */
export const GEOLOCATION_STAGES = [
  {
    id: 'cache',
    options: { enableHighAccuracy: false, timeout: 4000, maximumAge: 120000 },
    status: 'Memeriksa posisi terakhir yang tersimpan di perangkat…'
  },
  {
    id: 'gps',
    options: { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 },
    status:
      'Mencari sinyal GPS presisi… Di dalam ruangan ini bisa perlu waktu; jangan tutup halaman ini.'
  },
  {
    id: 'network',
    options: { enableHighAccuracy: false, timeout: 20000, maximumAge: 60000 },
    status: 'GPS presisi belum terkunci. Mencoba lokasi perkiraan dari jaringan/Wi-Fi…'
  }
];

const CACHE_ACCEPT_AGE_MS = 120000;
const CACHE_FALLBACK_MAX_AGE_MS = 5 * 60000;
const REASONABLE_ACCURACY_M = 1000;

function geolocationFailure(code, message, attempts) {
  const error = new Error(message);
  error.code = code;
  error.attempts = [...attempts];
  return error;
}

function requestPositionOnce(geolocation, options) {
  return new Promise((resolve, reject) => {
    geolocation.getCurrentPosition(resolve, reject, options);
  });
}

function normalizePosition(position, stage, nowMs) {
  const latitude = Number(position?.coords?.latitude);
  const longitude = Number(position?.coords?.longitude);
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) return null;
  if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) return null;

  const rawAccuracy = Number(position?.coords?.accuracy);
  const accuracy = Number.isFinite(rawAccuracy) && rawAccuracy >= 0 ? rawAccuracy : null;
  const rawTimestamp = Number(position?.timestamp);
  const timestamp = Number.isFinite(rawTimestamp) && rawTimestamp > 0 ? rawTimestamp : nowMs;
  const ageMs = Math.max(0, nowMs - timestamp);
  // Tahap pertama boleh mengembalikan posisi jaringan yang baru diperoleh,
  // bukan selalu cache. Hanya labeli cache bila timestamp-nya memang
  // menunjukkan posisi yang sudah tersimpan beberapa saat.
  const isCached = ageMs > CACHE_ACCEPT_AGE_MS || (stage.id === 'cache' && ageMs > 10000);
  const sourceLabel = isCached
    ? 'posisi tersimpan perangkat (cache)'
    : stage.id === 'gps'
      ? 'akurasi tinggi (GPS)'
      : 'jaringan/Wi-Fi (perkiraan)';

  return {
    latitude,
    longitude,
    accuracy,
    timestamp,
    positionAt: new Date(timestamp).toISOString(),
    ageMs,
    isCached,
    source: isCached ? 'cache' : stage.id,
    sourceLabel,
    stage: stage.id
  };
}

function isReasonable(position) {
  return position.accuracy === null || position.accuracy <= REASONABLE_ACCURACY_M;
}

/**
 * Ambil posisi pengguna dengan strategi bertahap di atas.
 * `geolocation`, `now`, dan `isSecureContext` dapat disuntik untuk pengujian.
 * `onStatus({stage, message})` dipanggil setiap tahap dimulai.
 */
export async function getCurrentPosition(options = {}) {
  const geolocation =
    options.geolocation === undefined
      ? globalThis.navigator?.geolocation
      : options.geolocation;
  const isSecureContext =
    options.isSecureContext === undefined ? globalThis.isSecureContext : options.isSecureContext;
  const now = typeof options.now === 'function' ? options.now : Date.now;
  const onStatus = typeof options.onStatus === 'function' ? options.onStatus : null;

  if (isSecureContext === false) {
    throw geolocationFailure(
      'insecure',
      'Geolocation hanya tersedia pada koneksi aman HTTPS.',
      []
    );
  }
  if (!geolocation || typeof geolocation.getCurrentPosition !== 'function') {
    throw geolocationFailure(
      'unsupported',
      'Geolocation tidak didukung oleh peramban ini.',
      []
    );
  }

  const attempts = [];
  const errors = [];
  let fallback = null;

  for (const stage of GEOLOCATION_STAGES) {
    attempts.push(stage.id);
    try {
      onStatus?.({ stage: stage.id, message: stage.status });
    } catch {
      // Callback status tidak boleh menggagalkan pencarian lokasi.
    }

    try {
      const rawPosition = await requestPositionOnce(geolocation, stage.options);
      const position = normalizePosition(rawPosition, stage, now());
      if (!position) {
        errors.push({ code: 2, message: 'Koordinat posisi tidak valid.' });
        continue;
      }

      if (stage.id === 'cache') {
        if (position.ageMs <= CACHE_ACCEPT_AGE_MS && isReasonable(position)) {
          return position;
        }
        // Cache lebih lama/kurang akurat: jangan langsung dipakai, tetapi
        // simpan sebagai cadangan jujur bila posisi segar tidak didapat.
        if (position.ageMs <= CACHE_FALLBACK_MAX_AGE_MS) fallback = position;
        continue;
      }

      if (stage.id === 'gps' && !isReasonable(position)) {
        // Hasil "presisi" yang sangat kasar masih berguna sebagai cadangan,
        // tetapi beri kesempatan fallback jaringan memberi titik lebih baik.
        if (!fallback || position.ageMs < fallback.ageMs) fallback = position;
        continue;
      }

      if (
        stage.id === 'network' &&
        fallback &&
        fallback.accuracy !== null &&
        position.accuracy !== null &&
        fallback.accuracy < position.accuracy &&
        fallback.ageMs <= CACHE_FALLBACK_MAX_AGE_MS
      ) {
        return fallback;
      }

      return position;
    } catch (error) {
      if (error?.code === 1) {
        // Izin ditolak: mengulang tahap lain hanya akan gagal lagi.
        throw geolocationFailure(1, error.message || 'Izin lokasi ditolak.', attempts);
      }
      errors.push(error);
    }
  }

  if (fallback) return fallback;

  const code = errors.length > 0 && errors.every((error) => error?.code === 2)
    ? 2
    : errors.some((error) => error?.code === 3)
      ? 3
      : errors.at(-1)?.code || 2;
  throw geolocationFailure(
    code,
    errors.at(-1)?.message || 'Gagal mendapatkan lokasi.',
    attempts
  );
}

export function calculateDistance(lat1, lon1, lat2, lon2) {
  const nLat1 = Number(lat1);
  const nLon1 = Number(lon1);
  const nLat2 = Number(lat2);
  const nLon2 = Number(lon2);

  // Koordinat tidak valid bukan "0 km dari Anda".
  if (![nLat1, nLon1, nLat2, nLon2].every(Number.isFinite)) return Infinity;

  const R = 6371; // Radius bumi dalam KM
  const dLat = ((nLat2 - nLat1) * Math.PI) / 180;
  const dLon = ((nLon2 - nLon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((nLat1 * Math.PI) / 180) *
      Math.cos((nLat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(Math.min(1, a)), Math.sqrt(Math.max(0, 1 - a)));
  return Math.round(R * c * 10) / 10;
}

export const INDONESIA_BOUNDS = {
  center: [-2.5489, 118.0149],
  zoom: 5
};

/**
 * Nama tempat dari koordinat (reverse geocoding) via OpenStreetMap Nominatim.
 * Mendukung kampung/desa yang tidak ada di daftar kota — dipakai saat GPS aktif.
 * Gratis; panggilan dibatasi per ketentuan pemakaian Nominatim (low volume OK).
 * @returns {Promise<{name: string, detail: string}|null>}
 */
const reverseGeocodeCache = new Map();

export async function reverseGeocode(lat, lon) {
  // Cache per ~100 m: kurangi pengiriman GPS presisi berulang ke Nominatim.
  const cacheKey = `${Number(lat).toFixed(3)},${Number(lon).toFixed(3)}`;
  if (reverseGeocodeCache.has(cacheKey)) return reverseGeocodeCache.get(cacheKey);
  try {
    const url =
      'https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1' +
      '&lat=' + encodeURIComponent(lat) + '&lon=' + encodeURIComponent(lon) +
      '&zoom=14&accept-language=id';
    const res = await fetch(url, {
      signal: typeof AbortSignal !== 'undefined' ? AbortSignal.timeout(5000) : undefined
    });
    if (!res.ok) return null;
    const data = await res.json();
    const addr = data?.address || {};
    // Kelurahan/desa (suburb/village) didahulukan daripada kota/kabupaten,
    // agar titik di Matawai tidak hanya berlabel "Waingapu".
    const village =
      addr.suburb || addr.neighbourhood || addr.village || addr.hamlet ||
      addr.town || addr.city || addr.municipality || data?.name || null;
    if (!village) return null;
    const detail = fullLabelFromAddress(addr, village) || data?.display_name || village;
    const result = {
      name: village,
      detail,
      province: addr.state || addr.region || '',
      district: addr.municipality || addr.district || addr.subdistrict || addr.city_district || '',
      regency: addr.county || addr.regency || addr.region || ''
    };
    reverseGeocodeCache.set(cacheKey, result);
    return result;
  } catch {
    return null; // jaringan buruk / timeout: pemanggil pakai fallback
  }
}
