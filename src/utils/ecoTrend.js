/**
 * Tren Eco-Health 7 hari dari snapshot harian LOKAL (logika murni).
 *
 * Prinsip kejujuran:
 * - Riwayat hanya berasal dari perangkat ini (localStorage). Perangkat
 *   lain / pengguna lain bisa punya riwayat berbeda atau kosong.
 * - Skor hanya disimpan saat data cuaca + kualitas udara segar
 *   (pemanggil memeriksa metadata sumber; fungsi ini menolak skor
 *   yang tidak masuk akal).
 * - Hari tanpa snapshot ditampilkan KOSONG (null). Tidak ada
 *   interpolasi, tidak ada pengisian karangan: celah berarti aplikasi
 *   tidak dibuka atau data tidak segar pada hari itu.
 * - Satu skor per kota per hari: kunjungan terakhir yang segar pada
 *   hari itu menimpa snapshot hari yang sama.
 */

export const ECO_HISTORY_STORAGE_KEY = 'geosiaga_eco_health_history';
export const ECO_TREND_DAYS = 7;
// Simpan sedikit lebih panjang dari jendela tampil agar pergantian hari
// tidak langsung menghapus konteks, tetapi tetap kecil di localStorage.
export const ECO_HISTORY_MAX_DAYS = 30;
export const ECO_HISTORY_MAX_CITIES = 10;

const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Kunci tanggal 'YYYY-MM-DD' menurut zona waktu lokasi (bila diketahui)
 * atau zona perangkat. Zona tidak valid -> zona perangkat.
 */
export function ecoDateKey(date = new Date(), timeZone = null) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return null;
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timeZone || undefined,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(d);
    const get = (type) => parts.find((p) => p.type === type)?.value;
    const key = `${get('year')}-${get('month')}-${get('day')}`;
    return DATE_KEY_PATTERN.test(key) ? key : null;
  } catch {
    return ecoDateKey(d, null);
  }
}

/** Geser kunci tanggal sejumlah hari (aritmetika UTC, bebas DST). */
export function shiftDateKey(dateKey, deltaDays) {
  if (!DATE_KEY_PATTERN.test(String(dateKey || ''))) return null;
  const [y, m, d] = dateKey.split('-').map(Number);
  const shifted = new Date(Date.UTC(y, m - 1, d + Number(deltaDays || 0)));
  return shifted.toISOString().slice(0, 10);
}

/**
 * Identitas kota untuk riwayat: titik dibulatkan ~1 km (2 desimal)
 * supaya GPS presisi tidak membuat kota baru setiap kunjungan dan
 * koordinat presisi tidak ikut tersimpan di riwayat.
 */
export function ecoCityKey(location) {
  const lat = Number(location?.lat);
  const lon = Number(location?.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  return `${lat.toFixed(2)},${lon.toFixed(2)}`;
}

function normalizeScore(score) {
  const value = Number(score);
  if (!Number.isFinite(value) || value < 0 || value > 100) return null;
  return Math.round(value);
}

/** Bersihkan riwayat dari sumber apa pun (localStorage lama/rusak). */
export function normalizeEcoHistory(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  const result = {};
  for (const [cityKey, city] of Object.entries(input)) {
    if (!city || typeof city !== 'object' || !city.days || typeof city.days !== 'object') continue;
    const days = {};
    for (const [dateKey, score] of Object.entries(city.days)) {
      if (!DATE_KEY_PATTERN.test(dateKey)) continue;
      const normalized = normalizeScore(score);
      if (normalized !== null) days[dateKey] = normalized;
    }
    if (Object.keys(days).length === 0) continue;
    result[cityKey] = {
      name: typeof city.name === 'string' ? city.name.trim().slice(0, 80) : '',
      days,
      updatedAt:
        typeof city.updatedAt === 'string' && !Number.isNaN(Date.parse(city.updatedAt))
          ? city.updatedAt
          : null
    };
  }
  return result;
}

/**
 * Catat snapshot hari ini untuk satu kota. Mengembalikan riwayat baru
 * (asal tidak diubah) yang sudah dipangkas: maks 30 hari per kota
 * (dihitung mundur dari snapshot terbaru kota itu) dan maks 10 kota
 * (yang paling lama tidak diperbarui dibuang).
 * Skor/tanggal/lokasi tidak valid -> riwayat asal ternormalisasi.
 */
export function recordEcoSnapshot(history, { location, score, dateKey, recordedAt } = {}) {
  const current = normalizeEcoHistory(history);
  const cityKey = ecoCityKey(location);
  const normalizedScore = normalizeScore(score);
  if (!cityKey || normalizedScore === null || !DATE_KEY_PATTERN.test(String(dateKey || ''))) {
    return current;
  }
  const city = current[cityKey] || { name: '', days: {}, updatedAt: null };
  const days = { ...city.days, [dateKey]: normalizedScore };
  const oldestKept = shiftDateKey(dateKey, -(ECO_HISTORY_MAX_DAYS - 1));
  for (const key of Object.keys(days)) {
    if (key < oldestKept || key > dateKey) delete days[key];
  }
  const next = {
    ...current,
    [cityKey]: {
      name:
        typeof location?.name === 'string' && location.name.trim()
          ? location.name.trim().slice(0, 80)
          : city.name,
      days,
      updatedAt:
        typeof recordedAt === 'string' && !Number.isNaN(Date.parse(recordedAt))
          ? recordedAt
          : new Date().toISOString()
    }
  };
  const cityKeys = Object.keys(next);
  if (cityKeys.length > ECO_HISTORY_MAX_CITIES) {
    const sorted = cityKeys.sort((a, b) =>
      String(next[a].updatedAt || '').localeCompare(String(next[b].updatedAt || ''))
    );
    for (const key of sorted.slice(0, cityKeys.length - ECO_HISTORY_MAX_CITIES)) {
      delete next[key];
    }
  }
  return next;
}

/**
 * Deret tren `days` hari berakhir pada `todayKey` (inklusif), urut
 * lama -> baru. Hari tanpa snapshot: score null (kosong, jujur).
 */
export function ecoTrendForCity(history, location, todayKey, days = ECO_TREND_DAYS) {
  const cityKey = ecoCityKey(location);
  const count = Math.max(1, Math.floor(Number(days) || ECO_TREND_DAYS));
  if (!cityKey || !DATE_KEY_PATTERN.test(String(todayKey || ''))) return [];
  const cityDays = normalizeEcoHistory(history)[cityKey]?.days || {};
  const series = [];
  for (let offset = count - 1; offset >= 0; offset -= 1) {
    const dateKey = shiftDateKey(todayKey, -offset);
    series.push({
      dateKey,
      score: Object.prototype.hasOwnProperty.call(cityDays, dateKey) ? cityDays[dateKey] : null
    });
  }
  return series;
}

/** Berapa hari dalam deret yang benar-benar punya snapshot. */
export function ecoTrendCoverage(series) {
  return (series || []).filter((point) => point && point.score !== null && point.score !== undefined).length;
}

// --- Penyimpanan lokal (storage bisa disuntik untuk pengujian) ---

function defaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function loadEcoHistory(storage) {
  const store = storage || defaultStorage();
  if (!store) return {};
  try {
    const raw = store.getItem(ECO_HISTORY_STORAGE_KEY);
    return raw ? normalizeEcoHistory(JSON.parse(raw)) : {};
  } catch {
    return {};
  }
}

export function saveEcoHistory(history, storage) {
  const normalized = normalizeEcoHistory(history);
  const store = storage || defaultStorage();
  if (store) {
    try {
      store.setItem(ECO_HISTORY_STORAGE_KEY, JSON.stringify(normalized));
    } catch {
      // Penyimpanan penuh/diblokir: tren sesi ini tetap tampil.
    }
  }
  return normalized;
}
