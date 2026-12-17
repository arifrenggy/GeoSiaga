/**
 * Tren kualitas udara bahasa awam (logika murni).
 *
 * Prinsip kejujuran:
 * - Kategori mengikuti ambang standar US AQI (Open-Meteo/Copernicus),
 *   bukan ISPU Indonesia. Kata sederhana dipakai untuk tampilan utama,
 *   nama kategori resmi tetap disertakan untuk detail/aksesibilitas.
 * - Strip 7 hari berasal dari data per jam Open-Meteo yang sama dengan
 *   kartu US AQI (past_days), dirata-rata per hari kalender lokasi.
 *   Hari dengan data per jam terlalu sedikit tampil kosong
 *   ("belum ada data"), tidak diisi karangan/interpolasi.
 * - Data kosong/basi tidak pernah diterjemahkan menjadi "bersih".
 */

import { shiftDateKey } from './ecoTrend.js';

export const AIR_TREND_DAYS = 7;
// Rata-rata harian butuh cukup jam teramati; di bawah ini hari
// dinyatakan belum cukup data, bukan ditebak dari 1-2 jam.
export const AIR_DAY_MIN_HOURS = 6;

const CATEGORIES = [
  {
    max: 50,
    key: 'bersih',
    word: 'Bersih',
    official: 'Baik',
    color: '#15803d',
    textColor: '#ffffff',
    sentence: 'bersih, aman untuk aktivitas luar'
  },
  {
    max: 100,
    key: 'sedang',
    word: 'Sedang',
    official: 'Sedang',
    color: '#eab308',
    textColor: '#422006',
    sentence: 'sedang, umumnya aman untuk aktivitas luar; kelompok sangat sensitif tetap berhati-hati'
  },
  {
    max: 150,
    key: 'sensitif',
    word: 'Kurang sehat',
    official: 'Tidak sehat bagi kelompok sensitif',
    color: '#ea580c',
    textColor: '#ffffff',
    sentence: 'kurang sehat bagi kelompok sensitif; anak, lansia, dan penderita asma sebaiknya mengurangi aktivitas luar yang berat'
  },
  {
    max: 200,
    key: 'tidak-sehat',
    word: 'Tidak sehat',
    official: 'Tidak sehat',
    color: '#dc2626',
    textColor: '#ffffff',
    sentence: 'tidak sehat; kurangi aktivitas luar dan pakai masker bila perlu'
  },
  {
    max: 300,
    key: 'sangat-tidak-sehat',
    word: 'Sangat kotor',
    official: 'Sangat tidak sehat',
    color: '#9333ea',
    textColor: '#ffffff',
    sentence: 'sangat tidak sehat; hindari aktivitas luar sebisa mungkin dan pakai masker bila harus keluar'
  },
  {
    max: Infinity,
    key: 'berbahaya',
    word: 'Berbahaya',
    official: 'Berbahaya',
    color: '#7f1d1d',
    textColor: '#ffffff',
    sentence: 'berbahaya; tetap di dalam ruangan sebisa mungkin'
  }
];

/** Kategori awam dari nilai US AQI; null bila nilai tidak valid. */
export function airCategory(aqi) {
  const value = Number(aqi);
  if (aqi === null || aqi === undefined || !Number.isFinite(value) || value < 0) return null;
  return CATEGORIES.find((category) => value <= category.max) || CATEGORIES[CATEGORIES.length - 1];
}

/**
 * Kalimat utama kondisi udara hari ini.
 * Data kosong/basi -> jujur belum tersedia, tidak mengklaim bersih.
 */
export function plainAirSentence({ aqi, locationName = '', stale = false } = {}) {
  const place = String(locationName || '').trim();
  const where = place ? `Udara ${place}` : 'Udara di lokasi ini';
  const category = stale ? null : airCategory(aqi);
  if (!category) {
    return `${where} hari ini belum dapat dinilai karena data kualitas udara terbaru belum tersedia.`;
  }
  return `${where} hari ini ${category.sentence}.`;
}

const DAY_NAMES = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function dayLabel(dateKey) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return { dayName: DAY_NAMES[weekday], dateNumber: d };
}

/**
 * Strip `days` hari berakhir pada todayKey (inklusif), lama -> baru.
 * hourly: { time: ['YYYY-MM-DDTHH:MM', ...], us_aqi: [...] } jam lokal
 * lokasi dari Open-Meteo. Nilai harian = rata-rata US AQI per jam hari
 * itu (dibulatkan); hari dengan < AIR_DAY_MIN_HOURS nilai valid
 * menjadi aqi null (belum ada data), category null.
 */
export function dailyAirStrip(hourly, todayKey, days = AIR_TREND_DAYS) {
  const count = Math.max(1, Math.floor(Number(days) || AIR_TREND_DAYS));
  if (!DATE_KEY_PATTERN.test(String(todayKey || ''))) return [];
  const times = Array.isArray(hourly?.time) ? hourly.time : [];
  const values = Array.isArray(hourly?.us_aqi) ? hourly.us_aqi : [];
  const byDay = new Map();
  times.forEach((time, index) => {
    const dateKey = String(time || '').slice(0, 10);
    if (!DATE_KEY_PATTERN.test(dateKey)) return;
    const value = Number(values[index]);
    if (values[index] === null || values[index] === undefined || !Number.isFinite(value) || value < 0) return;
    if (!byDay.has(dateKey)) byDay.set(dateKey, []);
    byDay.get(dateKey).push(value);
  });

  const strip = [];
  for (let offset = count - 1; offset >= 0; offset -= 1) {
    const dateKey = shiftDateKey(todayKey, -offset);
    const dayValues = byDay.get(dateKey) || [];
    const enough = dayValues.length >= AIR_DAY_MIN_HOURS;
    const aqi = enough
      ? Math.round(dayValues.reduce((sum, value) => sum + value, 0) / dayValues.length)
      : null;
    strip.push({
      dateKey,
      ...dayLabel(dateKey),
      isToday: offset === 0,
      hours: dayValues.length,
      aqi,
      category: aqi === null ? null : airCategory(aqi)
    });
  }
  return strip;
}

/**
 * Ringkasan tren satu kalimat awam. Membandingkan rata-rata paruh
 * akhir hari berdata dengan paruh awalnya; selisih US AQI >= 10
 * dianggap berubah nyata. Data < 4 hari -> belum cukup data.
 */
export function airTrendSummary(strip) {
  const available = (strip || []).filter((day) => day && Number.isFinite(day.aqi));
  if (available.length < 4) {
    return 'Belum cukup data untuk menyimpulkan udara membaik atau memburuk minggu ini.';
  }
  const half = Math.floor(available.length / 2);
  const earlier = available.slice(0, half);
  const recent = available.slice(available.length - half);
  const mean = (days) => days.reduce((sum, day) => sum + day.aqi, 0) / days.length;
  const diff = mean(recent) - mean(earlier);
  if (diff <= -10) return 'Beberapa hari terakhir udara cenderung membaik dibanding awal minggu ini.';
  if (diff >= 10) return 'Beberapa hari terakhir udara cenderung memburuk dibanding awal minggu ini.';
  return 'Udara minggu ini cenderung stabil, tidak banyak berubah dari hari ke hari.';
}
