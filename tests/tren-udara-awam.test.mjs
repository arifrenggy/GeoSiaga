import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  airCategory,
  airTrendSummary,
  dailyAirStrip,
  plainAirSentence
} from '../src/utils/airTrend.js';

function hourlyFor(days) {
  // days: { 'YYYY-MM-DD': nilai US AQI konstan | null }
  const time = [];
  const us_aqi = [];
  for (const [dateKey, value] of Object.entries(days)) {
    for (let hour = 0; hour < 24; hour += 1) {
      time.push(`${dateKey}T${String(hour).padStart(2, '0')}:00`);
      us_aqi.push(value);
    }
  }
  return { time, us_aqi };
}

test('kalimat awam per kategori US AQI', () => {
  assert.match(plainAirSentence({ aqi: 26, locationName: 'Waingapu' }), /Udara Waingapu hari ini bersih, aman untuk aktivitas luar\./);
  assert.match(plainAirSentence({ aqi: 80, locationName: 'Waingapu' }), /sedang, umumnya aman/);
  assert.match(plainAirSentence({ aqi: 130, locationName: 'Waingapu' }), /kurang sehat bagi kelompok sensitif/);
  assert.match(plainAirSentence({ aqi: 175, locationName: 'Waingapu' }), /tidak sehat; kurangi aktivitas luar dan pakai masker/);
  assert.match(plainAirSentence({ aqi: 260, locationName: 'Waingapu' }), /sangat tidak sehat; hindari aktivitas luar/);
  assert.match(plainAirSentence({ aqi: 420, locationName: 'Waingapu' }), /berbahaya; tetap di dalam ruangan/);
});

test('ambang kategori mengikuti standar US AQI', () => {
  assert.equal(airCategory(50).word, 'Bersih');
  assert.equal(airCategory(51).word, 'Sedang');
  assert.equal(airCategory(100).word, 'Sedang');
  assert.equal(airCategory(101).official, 'Tidak sehat bagi kelompok sensitif');
  assert.equal(airCategory(150).word, 'Kurang sehat');
  assert.equal(airCategory(151).word, 'Tidak sehat');
  assert.equal(airCategory(200).word, 'Tidak sehat');
  assert.equal(airCategory(201).word, 'Sangat kotor');
  assert.equal(airCategory(300).word, 'Sangat kotor');
  assert.equal(airCategory(301).word, 'Berbahaya');
  assert.equal(airCategory(null), null);
  assert.equal(airCategory(-5), null);
});

test('data kosong atau basi tidak diklaim bersih', () => {
  assert.match(plainAirSentence({ aqi: null, locationName: 'Waingapu' }), /belum dapat dinilai/);
  assert.match(plainAirSentence({ aqi: 20, locationName: 'Waingapu', stale: true }), /belum dapat dinilai/);
  assert.doesNotMatch(plainAirSentence({ aqi: null, locationName: 'Waingapu' }), /bersih/);
});

test('strip 7 hari rata-rata harian, hari tanpa data kosong jujur', () => {
  const hourly = hourlyFor({
    '2026-12-11': 30,
    '2026-12-12': 60,
    // 2026-12-13 tidak ada sama sekali
    '2026-12-14': 120,
    '2026-12-15': 160,
    '2026-12-16': 40,
    '2026-12-17': 26
  });
  const strip = dailyAirStrip(hourly, '2026-12-17');
  assert.equal(strip.length, 7);
  assert.deepEqual(strip.map((d) => d.aqi), [30, 60, null, 120, 160, 40, 26]);
  assert.deepEqual(
    strip.map((d) => d.category?.word ?? null),
    ['Bersih', 'Sedang', null, 'Kurang sehat', 'Tidak sehat', 'Bersih', 'Bersih']
  );
  assert.equal(strip[6].isToday, true);
  assert.equal(strip[2].category, null);
});

test('hari dengan jam terlalu sedikit belum cukup data', () => {
  const hourly = {
    time: ['2026-12-17T00:00', '2026-12-17T01:00', '2026-12-17T02:00'],
    us_aqi: [20, 20, 20]
  };
  const strip = dailyAirStrip(hourly, '2026-12-17');
  assert.equal(strip[6].aqi, null);
  assert.equal(strip[6].hours, 3);
});

test('ringkasan tren membaik, memburuk, stabil, dan data kurang', () => {
  const stripOf = (values) => values.map((aqi) => ({ aqi }));
  assert.match(airTrendSummary(stripOf([120, 110, 100, 60, 50, 40, 30])), /lebih bersih/);
  assert.match(airTrendSummary(stripOf([30, 40, 50, 90, 110, 130, 150])), /lebih kotor/);
  assert.match(airTrendSummary(stripOf([40, 45, 42, 44, 41, 43, 42])), /mirip-mirip saja/);
  assert.match(airTrendSummary(stripOf([30, null, null, null, null, null, 26])), /Belum cukup data/);
  assert.match(airTrendSummary([]), /Belum cukup data/);
});

test('layanan kualitas udara mengambil 6 hari ke belakang untuk strip', () => {
  const source = readFileSync(new URL('../src/services/airQuality.js', import.meta.url), 'utf8');
  assert.match(source, /past_days=6/);
});

test('kartu tren utama bahasa awam, grafik jadi detail', () => {
  const source = readFileSync(new URL('../src/components/charts/AqiChart.jsx', import.meta.url), 'utf8');
  assert.match(source, /Kualitas udara minggu ini/);
  assert.match(source, /plainAirSentence/);
  assert.match(source, /dailyAirStrip/);
  assert.match(source, /Belum ada data/);
  assert.match(source, /bukan ISPU/);
  assert.match(source, /Lihat grafik per jam hari ini/);
  // Warna tidak sendirian: kata kategori ikut dirender.
  assert.match(source, /day\.category\.word/);
});
