import assert from 'node:assert/strict';
import test from 'node:test';

import {
  MMI_ESTIMATE_LABEL,
  estimateMmi,
  formatMmiEstimate,
  mmiRoman,
  parseDepthKm
} from '../src/utils/mmi.js';
import { shakemapUrl } from '../src/services/bmkg.js';
import {
  applyClearGpsLocation,
  applyGpsLocation,
  applySelectCity,
  applyUseGpsForNotifications,
  clearGpsLocation,
  gpsErrorMessage,
  isInIndonesia,
  loadGpsLocation,
  normalizeGpsLocation,
  resolveInitialLocations,
  saveGpsLocation
} from '../src/utils/gpsLocation.js';
import {
  addFavoriteLocation,
  normalizeFavoriteLocation
} from '../src/utils/notificationPrefs.js';
import {
  ecoDateKey,
  ecoTrendCoverage,
  ecoTrendForCity,
  loadEcoHistory,
  normalizeEcoHistory,
  recordEcoSnapshot,
  saveEcoHistory,
  shiftDateKey
} from '../src/utils/ecoTrend.js';
import { buildQuakePayloads } from '../server/push.mjs';
import { quakeAlertDecision } from '../server/pushRules.mjs';

function memoryStorage() {
  const data = new Map();
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: (key) => data.delete(key)
  };
}

const JAKARTA = { name: 'Jakarta Pusat', province: 'DKI Jakarta', detail: '', lat: -6.1805, lon: 106.8284, isGps: false };
const GPS_JAKARTA = {
  name: 'Menteng',
  province: '',
  detail: 'Menteng, Jakarta Pusat',
  lat: -6.195,
  lon: 106.83,
  accuracy: 12,
  savedAt: '2026-12-13T12:00:00.000Z',
  isGps: true
};

// --- 5. Perkiraan MMI -------------------------------------------------------

test('MMI: dekat dangkal kuat, jauh melemah, dalam melemah (monoton masuk akal)', () => {
  const dekat = estimateMmi({ magnitude: 6, depth: '10 km', distanceKm: 0 });
  const sedang = estimateMmi({ magnitude: 6, depth: '10 km', distanceKm: 50 });
  const jauh = estimateMmi({ magnitude: 6, depth: '10 km', distanceKm: 300 });
  const dalam = estimateMmi({ magnitude: 6, depth: '300 km', distanceKm: 0 });

  assert.equal(dekat.roman, 'VIII');
  assert.equal(sedang.roman, 'VI');
  assert.ok(jauh.mmi >= 2 && jauh.mmi <= 4, `jauh=${jauh.roman}`);
  assert.ok(dalam.mmi >= 2 && dalam.mmi <= 4, `dalam=${dalam.roman}`);
  assert.ok(dekat.mmi > sedang.mmi && sedang.mmi > jauh.mmi);
  assert.ok(dalam.mmi < dekat.mmi, 'kedalaman besar menurunkan guncangan permukaan');

  // Magnitudo lebih besar di jarak sama -> tidak lebih lemah.
  const kecil = estimateMmi({ magnitude: 4, depth: 10, distanceKm: 20 });
  const besar = estimateMmi({ magnitude: 7, depth: 10, distanceKm: 20 });
  assert.ok(besar.mmi > kecil.mmi);
  // Sangat jauh -> lantai I, tidak negatif/tidak mengarang kerusakan.
  assert.equal(estimateMmi({ magnitude: 5.4, depth: 10, distanceKm: 2500 }).mmi, 1);
  // Tidak pernah mengklaim XI-XII dari model sederhana ini.
  assert.ok(estimateMmi({ magnitude: 9.5, depth: 5, distanceKm: 0 }).mmi <= 10);
});

test('MMI: data hilang/tidak masuk akal -> null, bukan angka karangan', () => {
  assert.equal(estimateMmi({ magnitude: 6, depth: '-', distanceKm: 10 }), null);
  assert.equal(estimateMmi({ magnitude: 6, distanceKm: 10 }), null);
  assert.equal(estimateMmi({ magnitude: NaN, depth: 10, distanceKm: 10 }), null);
  assert.equal(estimateMmi({ magnitude: 0, depth: 10, distanceKm: 10 }), null);
  assert.equal(estimateMmi({ magnitude: 11, depth: 10, distanceKm: 10 }), null);
  assert.equal(estimateMmi({ magnitude: 6, depth: 10, distanceKm: NaN }), null);
  assert.equal(estimateMmi({ magnitude: 6, depth: 10, distanceKm: -5 }), null);
  assert.equal(estimateMmi(), null);
});

test('MMI: parse kedalaman umpan dan label perkiraan persis', () => {
  assert.equal(parseDepthKm('10 km'), 10);
  assert.equal(parseDepthKm('10Km'), 10);
  assert.equal(parseDepthKm(' 24,5 km '), 24.5);
  assert.equal(parseDepthKm(33), 33);
  assert.equal(parseDepthKm('-'), null);
  assert.equal(parseDepthKm(''), null);
  assert.equal(parseDepthKm('dalam'), null);
  assert.equal(parseDepthKm(-1), null);

  assert.equal(MMI_ESTIMATE_LABEL, 'perkiraan GeoSiaga, bukan data resmi BMKG');
  const teks = formatMmiEstimate(estimateMmi({ magnitude: 6, depth: 10, distanceKm: 50 }));
  assert.match(teks, /sekitar MMI VI/);
  assert.match(teks, /perkiraan GeoSiaga, bukan data resmi BMKG/);
  assert.equal(formatMmiEstimate(null), null);
  assert.equal(mmiRoman(1), 'I');
  assert.equal(mmiRoman(10), 'X');
  assert.equal(mmiRoman(11), null);
});

test('push gempa: alasan memuat MMI berlabel, keputusan kirim tidak berubah', () => {
  const now = Date.UTC(2026, 11, 13, 5, 0);
  const quake = {
    id: 'uji-mmi',
    tanggal: '13 Des 2026',
    jam: '11:55:00 WIB',
    epoch: now - 5 * 60 * 1000,
    lat: -6.6,
    lon: 106.9,
    magnitude: 6.0,
    depth: '10 km',
    wilayah: '50 km Selatan Jakarta',
    potensi: 'Tidak berpotensi tsunami'
  };
  const subscriber = { city: JAKARTA };
  const decision = quakeAlertDecision(quake, JAKARTA, { now });
  assert.equal(decision.send, true);

  const payloads = buildQuakePayloads(quake, subscriber, JAKARTA, decision);
  assert.equal(payloads.length, 1);
  assert.match(payloads[0].reason, /Perkiraan guncangan di Jakarta Pusat: sekitar MMI [IVX]+/);
  assert.match(payloads[0].reason, /perkiraan GeoSiaga, bukan data resmi BMKG/);
  assert.match(payloads[0].body, /perkiraan GeoSiaga, bukan data resmi BMKG/);
  assert.match(payloads[0].reason, /radius dampak/, 'alasan anti-false-alarm lama tetap ada');

  // Kedalaman hilang: payload tetap terbentuk tanpa klaim MMI.
  const tanpaKedalaman = buildQuakePayloads(
    { ...quake, depth: '-' },
    subscriber,
    JAKARTA,
    decision
  );
  assert.doesNotMatch(tanpaKedalaman[0].reason, /MMI/);

  // Di luar radius tetap tidak kirim, walau MMI bisa dihitung:
  // perkiraan tidak mengubah aturan anti-false-alarm.
  const jauh = { ...quake, lat: 3.0, lon: 126.81 };
  assert.equal(quakeAlertDecision(jauh, JAKARTA, { now }).send, false);
});

// --- 7a. Shakemap BMKG ------------------------------------------------------

test('shakemap: hanya nama berkas gambar sah dari field umpan yang jadi URL', () => {
  assert.equal(
    shakemapUrl('20261212182316.mmi.jpg'),
    'https://data.bmkg.go.id/DataMKG/TEWS/20261212182316.mmi.jpg'
  );
  assert.equal(shakemapUrl(''), null);
  assert.equal(shakemapUrl(null), null);
  assert.equal(shakemapUrl(undefined), null);
  assert.equal(shakemapUrl('../../etc/passwd'), null);
  assert.equal(shakemapUrl('https://jahat.example/x.jpg'), null);
  assert.equal(shakemapUrl('peta.jpg?x=1'), null);
  assert.equal(shakemapUrl('peta.svg'), null);
  assert.equal(shakemapUrl('a..jpg'), null);
});

// --- 6. GPS presisi opt-in & privasi ---------------------------------------

test('GPS: aktif tidak mengubah lokasi notifikasi (tidak auto-subscribe)', () => {
  const awal = resolveInitialLocations({ defaultCity: JAKARTA });
  assert.deepEqual(awal.notificationCity, JAKARTA);
  assert.deepEqual(awal.location, JAKARTA);

  const sesudahGps = applyGpsLocation(awal, GPS_JAKARTA);
  assert.equal(sesudahGps.ok, true);
  assert.equal(sesudahGps.location.isGps, true);
  assert.deepEqual(
    sesudahGps.notificationCity,
    JAKARTA,
    'koordinat GPS tidak boleh menjadi kota notifikasi hanya karena GPS aktif'
  );

  // Pilihan kota eksplisit mengubah keduanya.
  const makassar = { name: 'Makassar', province: 'Sulawesi Selatan', lat: -5.147, lon: 119.432 };
  const sesudahKota = applySelectCity(sesudahGps, makassar);
  assert.equal(sesudahKota.location.name, 'Makassar');
  assert.equal(sesudahKota.notificationCity.name, 'Makassar');
  assert.equal(sesudahKota.gpsLocation.name, 'Menteng', 'GPS tersimpan tidak ikut terhapus');
});

test('GPS: menjadikan lokasi notifikasi hanya lewat tindakan eksplisit', () => {
  const awal = applyGpsLocation(resolveInitialLocations({ defaultCity: JAKARTA }), GPS_JAKARTA);
  const eksplisit = applyUseGpsForNotifications(awal);
  assert.equal(eksplisit.ok, true);
  assert.equal(eksplisit.notificationCity.lat, GPS_JAKARTA.lat);
  assert.equal(eksplisit.notificationCity.isGps, true);

  // Tanpa GPS tersimpan -> ditolak jujur.
  assert.equal(applyUseGpsForNotifications(resolveInitialLocations({ defaultCity: JAKARTA })).ok, false);

  // GPS luar Indonesia ditolak untuk notifikasi (validasi lama).
  const luar = applyGpsLocation(resolveInitialLocations({ defaultCity: JAKARTA }), {
    name: 'Singapura',
    lat: 1.3521,
    lon: 103.8198,
    isGps: true
  });
  // Singapura masih di dalam kotak lat/lon kasar server; pakai titik yang
  // benar-benar di luar kotak untuk menguji penolakan.
  const sangatLuar = applyGpsLocation(resolveInitialLocations({ defaultCity: JAKARTA }), {
    name: 'Tokyo',
    lat: 35.68,
    lon: 139.69,
    isGps: true
  });
  assert.equal(luar.ok, true);
  const ditolak = applyUseGpsForNotifications(sangatLuar);
  assert.equal(ditolak.ok, false);
  assert.equal(ditolak.reason, 'outside-indonesia');
  assert.deepEqual(ditolak.notificationCity, JAKARTA);
  assert.equal(isInIndonesia(-6.2, 106.8), true);
  assert.equal(isInIndonesia(35.68, 139.69), false);
});

test('GPS: tersimpan lokal, bisa dihapus, migrasi simpanan lama aman', () => {
  const storage = memoryStorage();
  saveGpsLocation(GPS_JAKARTA, storage);
  assert.deepEqual(loadGpsLocation(storage), normalizeGpsLocation(GPS_JAKARTA));
  clearGpsLocation(storage);
  assert.equal(loadGpsLocation(storage), null);

  const state = applyGpsLocation(resolveInitialLocations({ defaultCity: JAKARTA }), GPS_JAKARTA);
  const dibersihkan = applyClearGpsLocation(state);
  assert.equal(dibersihkan.gpsLocation, null);
  assert.deepEqual(dibersihkan.location, JAKARTA, 'tampilan kembali ke lokasi notifikasi');
  assert.equal(dibersihkan.wasNotificationCity, false);

  const eksplisit = applyUseGpsForNotifications(state);
  assert.equal(applyClearGpsLocation(eksplisit).wasNotificationCity, true);

  // Migrasi: simpanan lama berupa GPS (dulu ikut terdaftar notifikasi)
  // dipertahankan sebagai kota notifikasi agar peringatan tidak pindah diam-diam.
  const migrasi = resolveInitialLocations({ savedCity: GPS_JAKARTA, defaultCity: JAKARTA });
  assert.equal(migrasi.location.isGps, true);
  assert.equal(migrasi.notificationCity.lat, GPS_JAKARTA.lat);

  // GPS tersimpan + kota notifikasi tersimpan: tampilan GPS, notifikasi kota.
  const terpisah = resolveInitialLocations({
    gpsLocation: GPS_JAKARTA,
    notificationCity: JAKARTA,
    defaultCity: JAKARTA
  });
  assert.equal(terpisah.location.isGps, true);
  assert.deepEqual(terpisah.notificationCity, JAKARTA);
});

test('GPS: izin ditolak/timeout/tidak tersedia -> pesan jujur', () => {
  assert.match(gpsErrorMessage({ code: 1 }), /Izin lokasi ditolak/);
  assert.match(gpsErrorMessage({ code: 2 }), /tidak tersedia/);
  assert.match(gpsErrorMessage({ code: 3 }), /timeout/);
  assert.match(
    gpsErrorMessage(new Error('Geolocation tidak didukung oleh peramban ini.')),
    /tidak mendukung/
  );
  for (const code of [1, 2, 3]) {
    assert.match(gpsErrorMessage({ code }), /manual/);
  }
});

test('favorit: koordinat luar Indonesia ditolak sebelum ke server', () => {
  assert.equal(normalizeFavoriteLocation({ name: 'Tokyo', lat: 35.68, lon: 139.69 }), null);
  assert.equal(addFavoriteLocation([], { name: 'Tokyo', lat: 35.68, lon: 139.69 }).reason, 'invalid');
  assert.ok(normalizeFavoriteLocation(GPS_JAKARTA), 'GPS di Indonesia boleh jadi favorit eksplisit');
});

// --- 7b. Tren Eco-Health 7 hari lokal ---------------------------------------

test('eco-tren: snapshot per kota per hari, celah kosong tanpa interpolasi', () => {
  let history = {};
  history = recordEcoSnapshot(history, { location: JAKARTA, score: 82, dateKey: '2026-12-10' });
  history = recordEcoSnapshot(history, { location: JAKARTA, score: 75, dateKey: '2026-12-12' });
  // Hari sama ditimpa kunjungan segar terakhir.
  history = recordEcoSnapshot(history, { location: JAKARTA, score: 70, dateKey: '2026-12-12' });
  // Kota lain tidak tercampur.
  history = recordEcoSnapshot(history, {
    location: { name: 'Makassar', lat: -5.147, lon: 119.432 },
    score: 40,
    dateKey: '2026-12-12'
  });

  const series = ecoTrendForCity(history, JAKARTA, '2026-12-13');
  assert.equal(series.length, 7);
  assert.deepEqual(
    series.map((p) => p.score),
    [null, null, null, 82, null, 70, null],
    'hari tanpa snapshot kosong, tidak diinterpolasi'
  );
  assert.equal(ecoTrendCoverage(series), 2);
  assert.equal(series[6].dateKey, '2026-12-13');
});

test('eco-tren: skor/tanggal invalid ditolak, riwayat rusak dibersihkan, persisten', () => {
  const awal = recordEcoSnapshot({}, { location: JAKARTA, score: 80, dateKey: '2026-12-13' });
  assert.deepEqual(recordEcoSnapshot(awal, { location: JAKARTA, score: 150, dateKey: '2026-12-13' }), awal);
  assert.deepEqual(recordEcoSnapshot(awal, { location: JAKARTA, score: 50, dateKey: 'bukan-tanggal' }), awal);
  assert.deepEqual(recordEcoSnapshot(awal, { location: null, score: 50, dateKey: '2026-12-13' }), awal);

  assert.deepEqual(normalizeEcoHistory('rusak'), {});
  assert.deepEqual(normalizeEcoHistory({ x: { days: { '2026-12-13': 999 } } }), {});

  const storage = memoryStorage();
  saveEcoHistory(awal, storage);
  assert.deepEqual(loadEcoHistory(storage), awal);
  storage.setItem('geosiaga_eco_health_history', '{json rusak');
  assert.deepEqual(loadEcoHistory(storage), {});
});

test('eco-tren: kunci tanggal menurut zona lokasi dan geser hari', () => {
  // 2026-12-13T17:30Z = 14 Des 01:30 WITA, masih 13 Des di UTC.
  const instant = new Date('2026-12-13T17:30:00.000Z');
  assert.equal(ecoDateKey(instant, 'Asia/Makassar'), '2026-12-14');
  assert.equal(ecoDateKey(instant, 'UTC'), '2026-12-13');
  assert.equal(shiftDateKey('2026-12-13', -6), '2026-12-07');
  assert.equal(shiftDateKey('2026-01-01', -1), '2025-12-31');
  assert.equal(shiftDateKey('rusak', 1), null);
});

test('eco-tren: pemangkasan 30 hari dan maks kota', () => {
  let history = recordEcoSnapshot({}, { location: JAKARTA, score: 60, dateKey: '2026-11-01' });
  history = recordEcoSnapshot(history, { location: JAKARTA, score: 65, dateKey: '2026-12-13' });
  const series = ecoTrendForCity(history, JAKARTA, '2026-11-01', 1);
  assert.equal(series[0].score, null, 'snapshot >30 hari dari yang terbaru dipangkas');
});
