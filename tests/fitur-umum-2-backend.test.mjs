import assert from 'node:assert/strict';
import test from 'node:test';

// Alarm berulang tidak boleh menjadwalkan timer selama pengujian.
process.env.PUSH_ALARM_REPEAT = '0';

import {
  appendHistoryEntries,
  buildSubscriptionRecord,
  cityKey,
  dailyReportDecision,
  defaultPreferences,
  deliveryGate,
  groupSubscribersByLocation,
  historyForEndpoint,
  isQuietHoursActive,
  localTimeForCity,
  migrateSubscriber,
  migrateSubscribers,
  normalizeLocations,
  normalizePreferences,
  normalizePushState,
  prunePushState,
  quakeEventKey,
  quakeRevisionDecision,
  sanitizeHistoryEntry,
  validateHistoryInput,
  validateSubscriptionInput,
  zoneForLongitude
} from '../server/pushRules.mjs';
import {
  checkAir,
  checkDailyReports,
  checkDataChanges,
  checkEarthquakes,
  checkHeavyRain,
  checkRainIncoming,
  checkWildfires
} from '../server/push.mjs';
import {
  clientIpFromHeaders,
  createRateLimiter,
  createRateLimiters,
  rateLimitClassForPath
} from '../server/rateLimit.mjs';

const JAKARTA = { name: 'Jakarta', province: 'DKI Jakarta', lat: -6.2088, lon: 106.8456 };
const BOGOR = { name: 'Bogor', province: 'Jawa Barat', lat: -6.5971, lon: 106.806 };
const MAKASSAR = { name: 'Makassar', province: 'Sulawesi Selatan', lat: -5.1477, lon: 119.4327 };
const JAYAPURA = { name: 'Jayapura', province: 'Papua', lat: -2.5502, lon: 140.7181 };

function pelanggan({ endpoint = 'https://push.example.com/a', city = JAKARTA, locations, preferences, history } = {}) {
  const record = {
    endpoint,
    keys: { p256dh: 'kunci-p256dh', auth: 'kunci-auth' },
    city,
    updatedAt: '2026-12-01T00:00:00.000Z'
  };
  if (locations !== undefined) record.locations = locations;
  if (preferences !== undefined) record.preferences = preferences;
  if (history !== undefined) record.history = history;
  return record;
}

function prefsDengan(types = {}, quietHours) {
  const prefs = defaultPreferences();
  Object.assign(prefs.types, types);
  if (quietHours) Object.assign(prefs.quietHours, quietHours);
  return prefs;
}

function pengumpulKirim() {
  const terkirim = [];
  const send = async (sub, payload) => {
    terkirim.push({ endpoint: sub.endpoint, payload });
    return true;
  };
  return { terkirim, send };
}

const GEMPA_EPOCH = Date.parse('2026-12-13T10:00:00Z'); // 17:00 WIB
const SEKARANG = Date.parse('2026-12-13T10:30:00Z'); // 17:30 WIB

function gempa(overrides = {}) {
  return {
    id: '13 Des 2026_17:00:00 WIB_-6.50,107.00',
    tanggal: '13 Des 2026',
    jam: '17:00:00 WIB',
    epoch: GEMPA_EPOCH,
    lat: -6.5,
    lon: 107.0,
    magnitude: 5.6,
    depth: '10 km',
    wilayah: 'Jawa Barat',
    potensi: 'Tidak berpotensi tsunami',
    ...overrides
  };
}

// --- Migrasi skema v2 ---

test('migrasi: langganan lama mendapat default v2 tanpa kehilangan data', () => {
  const hasil = migrateSubscriber(pelanggan());
  assert.equal(hasil.schemaVersion, 2);
  assert.deepEqual(hasil.city, JAKARTA);
  assert.deepEqual(hasil.locations, [JAKARTA]);
  assert.deepEqual(hasil.preferences, defaultPreferences());
  assert.deepEqual(hasil.history, []);
  assert.equal(hasil.updatedAt, '2026-12-01T00:00:00.000Z');
});

test('migrasi: record rusak dibuang, duplikat endpoint data terakhir menang', () => {
  const hasil = migrateSubscribers([
    pelanggan(),
    { endpoint: 'http://tidak-aman.example.com/x', keys: { p256dh: 'k', auth: 'a' }, city: JAKARTA },
    { endpoint: 'https://push.example.com/b', keys: { p256dh: 'k', auth: 'a' }, city: { name: 'X', lat: 40, lon: 100 } },
    pelanggan({ city: MAKASSAR }),
    null,
    'bukan objek'
  ]);
  assert.equal(hasil.length, 1);
  assert.equal(hasil[0].city.name, 'Makassar');
});

test('migrasi: preferensi/lokasi/riwayat tersimpan yang rusak dinormalisasi aman', () => {
  const hasil = migrateSubscriber(pelanggan({
    preferences: {
      types: { gempa: false, hujan: 'ya', tidakDikenal: false },
      quietHours: { enabled: true, start: '25:00', end: '06:00' }
    },
    locations: [
      MAKASSAR,
      { name: 'Rusak', lat: 99, lon: 100 },
      MAKASSAR,
      BOGOR,
      JAYAPURA,
      { name: 'Surabaya', province: 'Jawa Timur', lat: -7.25, lon: 112.75 },
      { name: 'Medan', province: 'Sumatera Utara', lat: 3.59, lon: 98.67 }
    ],
    history: [{ title: 'Lama', body: 'Isi', type: 'gempa', city: 'Jakarta', endpoint: 'rahasia', keys: { auth: 'x' } }]
  }));
  assert.equal(hasil.preferences.types.gempa, false, 'pilihan eksplisit dipertahankan');
  assert.equal(hasil.preferences.types.hujan, true, 'nilai non-boolean kembali aktif, bukan diam-diam mati');
  assert.equal(hasil.preferences.quietHours.start, '22:00');
  assert.equal(hasil.locations.length, 6, 'maks kota utama + 5 favorit');
  assert.equal(hasil.locations[0].name, 'Jakarta', 'kota utama pertama');
  assert.equal(hasil.history.length, 1);
  assert.equal('endpoint' in hasil.history[0], false);
  assert.equal('keys' in hasil.history[0], false);
});

test('subscribe klien lama mempertahankan preferensi, lokasi, dan riwayat', () => {
  const existing = migrateSubscriber(pelanggan({
    city: JAKARTA,
    locations: [JAKARTA, MAKASSAR],
    preferences: prefsDengan({ hujan: false }, { enabled: true, start: '21:00', end: '05:00' }),
    history: [{ id: 'h1', title: 'Peringatan lama', body: 'Isi', type: 'gempa', city: 'Jakarta', createdAt: '2026-12-10T00:00:00Z' }]
  }));
  const record = buildSubscriptionRecord({
    existing,
    subscription: { endpoint: existing.endpoint, keys: { p256dh: 'baru', auth: 'baru' } },
    city: BOGOR
    // tanpa preferences/locations: bentuk klien lama
  });
  assert.equal(record.city.name, 'Bogor');
  assert.equal(record.keys.p256dh, 'baru');
  assert.equal(record.preferences.types.hujan, false);
  assert.equal(record.preferences.quietHours.enabled, true);
  assert.deepEqual(record.locations.map((l) => l.name), ['Bogor', 'Jakarta', 'Makassar']);
  assert.equal(record.history.length, 1);
});

test('subscribe baru: preferensi parsial digabung, locations utama + 5 favorit', () => {
  const record = buildSubscriptionRecord({
    existing: null,
    subscription: { endpoint: 'https://push.example.com/baru', keys: { p256dh: 'k', auth: 'a' } },
    city: JAKARTA,
    preferences: { types: { laporan: false } },
    locations: [MAKASSAR, BOGOR, JAYAPURA, { name: 'Surabaya', province: 'Jawa Timur', lat: -7.25, lon: 112.75 }, { name: 'Medan', province: 'Sumatera Utara', lat: 3.59, lon: 98.67 }]
  });
  assert.equal(record.preferences.types.laporan, false);
  assert.equal(record.preferences.types.gempa, true);
  assert.equal(record.locations.length, 6);
  assert.equal(record.locations[0].name, 'Jakarta');
  assert.deepEqual(normalizeLocations([], JAKARTA), [JAKARTA]);
  assert.deepEqual(normalizePreferences(null), defaultPreferences());
});

// --- Validasi ketat ---

test('validasi: preferences dan locations ketat, parsial boleh', () => {
  const dasar = {
    subscription: { endpoint: 'https://push.example.com/a', keys: { p256dh: 'k', auth: 'a' } },
    city: JAKARTA
  };
  assert.equal(validateSubscriptionInput(dasar), null, 'klien lama tetap valid');
  assert.equal(validateSubscriptionInput({ ...dasar, preferences: { types: { gempa: false } } }), null);
  assert.equal(validateSubscriptionInput({ ...dasar, preferences: { quietHours: { enabled: true, start: '22:00', end: '06:00' } } }), null);
  assert.equal(validateSubscriptionInput({ ...dasar, locations: [MAKASSAR] }), null);

  assert.ok(validateSubscriptionInput({ ...dasar, locations: [JAKARTA, BOGOR, MAKASSAR, JAYAPURA, BOGOR, MAKASSAR, JAKARTA] }), 'lebih dari 6 ditolak');
  assert.ok(validateSubscriptionInput({ ...dasar, locations: 'Jakarta' }));
  assert.ok(validateSubscriptionInput({ ...dasar, locations: [{ name: 'X', lat: 40, lon: 100 }] }));
  assert.ok(validateSubscriptionInput({ ...dasar, preferences: { types: { gempa: 'tidak' } } }));
  assert.ok(validateSubscriptionInput({ ...dasar, preferences: { types: { banjir: true } } }), 'jenis tak dikenal ditolak');
  assert.ok(validateSubscriptionInput({ ...dasar, preferences: { lain: true } }));
  assert.ok(validateSubscriptionInput({ ...dasar, preferences: { quietHours: { enabled: 'ya' } } }));
  assert.ok(validateSubscriptionInput({ ...dasar, preferences: { quietHours: { start: '24:00' } } }));
  assert.ok(validateSubscriptionInput({ ...dasar, preferences: { quietHours: { start: '22:00', end: '22:00' } } }), 'awal=akhir ambigu ditolak');
  assert.ok(validateSubscriptionInput({ ...dasar, preferences: [] }));

  assert.equal(validateHistoryInput({ endpoint: 'https://push.example.com/a' }), null);
  assert.ok(validateHistoryInput({}));
  assert.ok(validateHistoryInput({ endpoint: 'http://push.example.com/a' }));
});

// --- Gerbang jenis + jam tenang ---

test('zona kota dari longitude dan waktu lokal bebas zona server', () => {
  assert.equal(zoneForLongitude(106.8).label, 'WIB');
  assert.equal(zoneForLongitude(119.4).label, 'WITA');
  assert.equal(zoneForLongitude(140.7).label, 'WIT');
  const lokal = localTimeForCity(JAYAPURA, Date.parse('2026-12-13T16:30:00Z'));
  assert.equal(lokal.date, '2026-12-14');
  assert.equal(lokal.hour, 1);
  assert.equal(lokal.label, 'WIT');
});

test('jam tenang menurut zona kota, rentang melewati tengah malam', () => {
  const prefs = prefsDengan({}, { enabled: true, start: '22:00', end: '06:00' });
  const pukul1430Z = Date.parse('2026-12-13T14:30:00Z'); // 21:30 WIB, 22:30 WITA, 23:30 WIT
  assert.equal(isQuietHoursActive(prefs, JAKARTA, pukul1430Z), false);
  assert.equal(isQuietHoursActive(prefs, MAKASSAR, pukul1430Z), true);
  assert.equal(isQuietHoursActive(prefs, JAYAPURA, pukul1430Z), true);
  // Batas: awal inklusif, akhir eksklusif (22:00 dan 06:00 WIB).
  assert.equal(isQuietHoursActive(prefs, JAKARTA, Date.parse('2026-12-13T15:00:00Z')), true);
  assert.equal(isQuietHoursActive(prefs, JAKARTA, Date.parse('2026-12-12T23:00:00Z')), false);
  // Default nonaktif tidak pernah membungkam.
  assert.equal(isQuietHoursActive(defaultPreferences(), JAKARTA, Date.parse('2026-12-13T16:00:00Z')), false);
});

test('gerbang: jenis dimatikan tidak pernah dikirim, urgent menembus jam tenang saja', () => {
  const malamWib = Date.parse('2026-12-13T16:00:00Z'); // 23:00 WIB
  const quiet = { enabled: true, start: '22:00', end: '06:00' };

  const tsunamiMati = deliveryGate({
    type: 'tsunami', urgent: true, city: JAKARTA, now: malamWib,
    preferences: prefsDengan({ tsunami: false }, quiet)
  });
  assert.equal(tsunamiMati.send, false, 'tsunami dimatikan eksplisit tetap tidak dikirim');
  assert.equal(tsunamiMati.blockedBy, 'type');

  const gempaMati = deliveryGate({
    type: 'gempa', urgent: true, city: JAKARTA, now: malamWib,
    preferences: prefsDengan({ gempa: false }, quiet)
  });
  assert.equal(gempaMati.send, false);

  const nonUrgent = deliveryGate({
    type: 'hujan', urgent: false, city: JAKARTA, now: malamWib,
    preferences: prefsDengan({}, quiet)
  });
  assert.equal(nonUrgent.send, false);
  assert.equal(nonUrgent.blockedBy, 'quiet');

  const urgent = deliveryGate({
    type: 'tsunami', urgent: true, city: JAKARTA, now: malamWib,
    preferences: prefsDengan({}, quiet)
  });
  assert.equal(urgent.send, true, 'urgent keselamatan menembus jam tenang');
  assert.equal(urgent.quiet, true);

  assert.equal(deliveryGate({ type: 'tidak-ada', city: JAKARTA, now: malamWib }).send, false);
});

// --- Riwayat ---

test('riwayat: sanitasi whitelist, batas 50, terbaru dulu, hanya milik sendiri', () => {
  const bersih = sanitizeHistoryEntry({
    id: 'x1', title: 'Judul', body: 'Isi', type: 'hujan', city: { name: 'Bogor' },
    source: 'Open-Meteo', reason: 'Alasan', tag: 'hujan-bogor',
    createdAt: '2026-12-13T10:00:00Z',
    endpoint: 'https://push.example.com/rahasia', keys: { p256dh: 'k', auth: 'a' }
  });
  assert.deepEqual(Object.keys(bersih).sort(), ['body', 'city', 'createdAt', 'id', 'reason', 'sentAt', 'source', 'tag', 'title', 'type']);
  assert.equal(bersih.city, 'Bogor');
  assert.equal(bersih.createdAt, bersih.sentAt);
  assert.equal(sanitizeHistoryEntry({ title: '', body: '' }), null);
  assert.equal(sanitizeHistoryEntry(null), null);

  const banyak = Array.from({ length: 60 }, (_, i) => ({
    id: `e${i}`, title: `Peringatan ${i}`, body: 'Isi', type: 'gempa', city: 'Jakarta',
    createdAt: new Date(Date.parse('2026-12-13T00:00:00Z') + i * 60000).toISOString()
  }));
  const riwayat = appendHistoryEntries([], banyak);
  assert.equal(riwayat.length, 50);
  assert.equal(riwayat[0].id, 'e59', 'terbaru dulu');
  assert.equal(riwayat[49].id, 'e10');
  const tanpaDuplikat = appendHistoryEntries(riwayat, [banyak[59]]);
  assert.equal(tanpaDuplikat.filter((e) => e.id === 'e59').length, 1);

  const subs = [
    pelanggan({ history: [{ id: 'a1', title: 'Milik A', body: 'Isi', type: 'gempa', city: 'Jakarta' }] }),
    pelanggan({ endpoint: 'https://push.example.com/b', history: [{ id: 'b1', title: 'Milik B', body: 'Isi', type: 'hujan', city: 'Bogor' }] })
  ];
  assert.deepEqual(historyForEndpoint(subs, 'https://push.example.com/a').map((e) => e.id), ['a1']);
  assert.deepEqual(historyForEndpoint(subs, 'https://push.example.com/tidak-ada'), []);
});

// --- Revisi BMKG (murni) ---

test('revisi BMKG: tsunami baru dan magnitudo naik >= 0,5 saja yang memicu ulang', () => {
  const sebelumnya = { magnitude: 5.6, tsunami: false };
  assert.equal(quakeRevisionDecision(sebelumnya, gempa(), { now: SEKARANG }).retrigger, false, 'peringatan sama tidak diulang');
  assert.equal(quakeRevisionDecision(sebelumnya, gempa({ magnitude: 6.0 }), { now: SEKARANG }).retrigger, false, 'naik 0,4 belum cukup');
  const naik = quakeRevisionDecision(sebelumnya, gempa({ magnitude: 6.1 }), { now: SEKARANG });
  assert.equal(naik.retrigger, true);
  assert.equal(naik.kind, 'magnitudo-naik');
  const tsunamiBaru = quakeRevisionDecision(sebelumnya, gempa({ potensi: 'Berpotensi tsunami' }), { now: SEKARANG });
  assert.equal(tsunamiBaru.retrigger, true);
  assert.equal(tsunamiBaru.kind, 'tsunami-baru');
  assert.equal(
    quakeRevisionDecision({ magnitude: 5.6, tsunami: true }, gempa({ potensi: 'Berpotensi tsunami' }), { now: SEKARANG }).retrigger,
    false,
    'tsunami yang sudah diketahui tidak diulang'
  );
  assert.equal(
    quakeRevisionDecision(sebelumnya, gempa({ potensi: 'Berpotensi tsunami' }), { now: GEMPA_EPOCH + 7 * 3600 * 1000 }).retrigger,
    false,
    'revisi kejadian basi tidak jadi alarm baru'
  );
  assert.equal(quakeRevisionDecision(null, gempa(), { now: SEKARANG }).retrigger, false);
  assert.equal(quakeEventKey(gempa()), quakeEventKey(gempa({ lat: -6.54, lon: 107.04 })), 'geser koordinat kecil tetap kejadian sama');
});

// --- Jadwal laporan per zona (murni) ---

test('laporan harian mengikuti zona kota utama, tidak dobel per hari lokal', () => {
  const pukul2330Z = Date.parse('2026-12-12T23:30:00Z'); // 06:30 WIB, 07:30 WITA, 08:30 WIT (13 Des)
  const state = normalizePushState({});
  const wib = dailyReportDecision(pelanggan({ city: JAKARTA }), state, { now: pukul2330Z, hour: 7, recipientKey: 'a' });
  const wita = dailyReportDecision(pelanggan({ city: MAKASSAR }), state, { now: pukul2330Z, hour: 7, recipientKey: 'b' });
  const wit = dailyReportDecision(pelanggan({ city: JAYAPURA }), state, { now: pukul2330Z, hour: 7, recipientKey: 'c' });
  assert.equal(wib.due, false);
  assert.equal(wita.due, true);
  assert.equal(wit.due, true);
  assert.equal(wita.localDate, '2026-12-13');

  state.dailyReports.b = '2026-12-13';
  assert.equal(dailyReportDecision(pelanggan({ city: MAKASSAR }), state, { now: pukul2330Z, hour: 7, recipientKey: 'b' }).due, false, 'sudah terkirim hari lokal ini');
  assert.equal(
    dailyReportDecision(pelanggan({ city: MAKASSAR }), state, { now: pukul2330Z + 24 * 3600 * 1000, hour: 7, recipientKey: 'b' }).due,
    true,
    'hari lokal berikutnya jatuh tempo lagi'
  );

  // State lama lastDailyDigest (WITA global) menjadi lantai anti-dobel.
  const stateLama = normalizePushState({ lastDailyDigest: '2026-12-13' });
  assert.equal(dailyReportDecision(pelanggan({ city: MAKASSAR }), stateLama, { now: pukul2330Z, hour: 7, recipientKey: 'b' }).due, false);
  assert.equal(
    dailyReportDecision(pelanggan({ city: MAKASSAR }), stateLama, { now: pukul2330Z + 24 * 3600 * 1000, hour: 7, recipientKey: 'b' }).due,
    true
  );
});

test('state: normalisasi kompatibel dan pemangkasan terbatas', () => {
  const state = normalizePushState({ sentQuakes: ['a', 42, 'b'], lastDailyDigest: '2026-12-13', asing: 1 });
  assert.deepEqual(state.sentQuakes, ['a', 'b']);
  assert.equal(state.lastDailyDigest, '2026-12-13');
  assert.equal(state.asing, 1, 'field tak dikenal dipertahankan');
  state.lastRainWarn = { lama: 1, baru: SEKARANG };
  state.dailyReports = { x: '2020-01-01', y: '2026-12-13' };
  prunePushState(state, SEKARANG);
  assert.deepEqual(Object.keys(state.lastRainWarn), ['baru']);
  assert.deepEqual(Object.keys(state.dailyReports), ['y']);
});

// --- Rate limit ---

test('rate limit: kelas endpoint, batas, Retry-After, reset jendela, per IP', () => {
  assert.equal(rateLimitClassForPath('/api/push/subscribe'), 'subscribe');
  assert.equal(rateLimitClassForPath('/api/push/history'), 'history');
  assert.equal(rateLimitClassForPath('/api/hotspots'), 'api');
  assert.equal(rateLimitClassForPath('/index.html'), null);

  const limiter = createRateLimiter({ max: 3, windowMs: 60000 });
  const t0 = 1_000_000;
  assert.equal(limiter.check('1.2.3.4', t0).allowed, true);
  assert.equal(limiter.check('1.2.3.4', t0 + 1000).remaining, 1);
  assert.equal(limiter.check('1.2.3.4', t0 + 2000).allowed, true);
  const ditolak = limiter.check('1.2.3.4', t0 + 3000);
  assert.equal(ditolak.allowed, false);
  assert.equal(ditolak.retryAfterSec, 57);
  assert.equal(limiter.check('5.6.7.8', t0 + 3000).allowed, true, 'IP lain tidak ikut kena');
  assert.equal(limiter.check('1.2.3.4', t0 + 60000).allowed, true, 'jendela baru setelah reset');

  const registry = createRateLimiters();
  let terakhir;
  for (let i = 0; i < 21; i++) terakhir = registry.check('/api/push/subscribe', '9.9.9.9', t0);
  assert.equal(terakhir.allowed, false, 'subscribe lebih ketat dari API umum');
  assert.equal(terakhir.className, 'subscribe');
  assert.equal(registry.check('/api/hotspots', '9.9.9.9', t0).allowed, true);
  assert.equal(registry.check('/assets/app.js', '9.9.9.9', t0).allowed, true, 'statis tidak dibatasi');
});

test('rate limit: IP klien dari x-forwarded-for proxy Railway', () => {
  assert.equal(
    clientIpFromHeaders({ 'x-forwarded-for': '203.0.113.7, 10.0.0.1' }, '10.0.0.2'),
    '203.0.113.7',
    'entri pertama adalah klien asal'
  );
  assert.equal(
    clientIpFromHeaders({ 'x-forwarded-for': '203.0.113.7' }, '10.0.0.2', { trustProxy: false }),
    '10.0.0.2',
    'tanpa proxy tepercaya header diabaikan'
  );
  assert.equal(clientIpFromHeaders({ 'x-forwarded-for': 'bukan-ip' }, '::ffff:192.0.2.1'), '192.0.2.1');
  assert.equal(clientIpFromHeaders({}, undefined), 'unknown');
});

// --- Integrasi pemeriksa gempa ---

test('gempa: semua lokasi dievaluasi, satu payload paling relevan per endpoint', async () => {
  const { terkirim, send } = pengumpulKirim();
  const riwayat = [];
  const state = {};
  const sub = pelanggan({ city: JAKARTA, locations: [JAKARTA, MAKASSAR] });
  // Gempa dekat Makassar, di luar radius Jakarta.
  const q = gempa({ lat: -5.3, lon: 119.6, wilayah: 'Sulawesi Selatan' });
  const n = await checkEarthquakes(state, send, {
    subscribers: [sub], quakes: [q], now: SEKARANG,
    recordHistory: (s, p) => riwayat.push(p)
  });
  assert.equal(n, 1);
  assert.equal(terkirim.length, 1, 'tanpa payload dobel');
  assert.equal(terkirim[0].payload.cityName, 'Makassar');
  assert.equal(terkirim[0].payload.type, 'gempa');
  assert.equal(riwayat.length, 1, 'peringatan nyata dicatat ke riwayat');
  assert.equal(riwayat[0].source, 'BMKG');
});

test('gempa tsunami: satu payload tsunami; jenis tsunami mati jatuh ke payload gempa', async () => {
  const q = gempa({ magnitude: 7.0, potensi: 'Berpotensi tsunami' });

  const a = pengumpulKirim();
  await checkEarthquakes({}, a.send, {
    subscribers: [pelanggan({ locations: [JAKARTA, MAKASSAR] })],
    quakes: [q], now: SEKARANG, recordHistory: () => {}
  });
  assert.equal(a.terkirim.length, 1, 'tsunami+gempa tidak dobel ke endpoint sama');
  assert.equal(a.terkirim[0].payload.type, 'tsunami');
  assert.equal(a.terkirim[0].payload.urgent, true);

  const b = pengumpulKirim();
  await checkEarthquakes({}, b.send, {
    subscribers: [pelanggan({ preferences: prefsDengan({ tsunami: false }) })],
    quakes: [q], now: SEKARANG, recordHistory: () => {}
  });
  assert.equal(b.terkirim.length, 1);
  assert.equal(b.terkirim[0].payload.type, 'gempa', 'pengguna yang mematikan tsunami tetap dapat gempa bila aktif');

  const c = pengumpulKirim();
  const stateC = {};
  const subMati = pelanggan({ preferences: prefsDengan({ tsunami: false, gempa: false }) });
  await checkEarthquakes(stateC, c.send, {
    subscribers: [subMati], quakes: [q], now: SEKARANG, recordHistory: () => {}
  });
  assert.equal(c.terkirim.length, 0, 'kedua jenis mati: tidak dikirim walau urgent');
  // Mengaktifkan lagi tidak mengulang peringatan biasa yang sama...
  await checkEarthquakes(stateC, c.send, {
    subscribers: [pelanggan()], quakes: [q], now: SEKARANG, recordHistory: () => {}
  });
  assert.equal(c.terkirim.length, 0);
  // ...tetapi revisi magnitudo naik >= 0,5 memicu ulang.
  await checkEarthquakes(stateC, c.send, {
    subscribers: [pelanggan()], quakes: [{ ...q, magnitude: 7.6 }], now: SEKARANG, recordHistory: () => {}
  });
  assert.equal(c.terkirim.length, 1);
  assert.match(c.terkirim[0].payload.title, /Pembaruan|TSUNAMI/);
});

test('gempa: jam tenang menunda non-urgent, urgent menembus', async () => {
  const quiet = { enabled: true, start: '17:00', end: '18:00' }; // 17:30 WIB sekarang
  const sub = pelanggan({ preferences: prefsDengan({}, quiet) });
  const state = {};
  const a = pengumpulKirim();
  await checkEarthquakes(state, a.send, {
    subscribers: [sub], quakes: [gempa()], now: SEKARANG, recordHistory: () => {}
  });
  assert.equal(a.terkirim.length, 0, 'M5,6 non-urgent dibungkam jam tenang');
  await checkEarthquakes(state, a.send, {
    subscribers: [sub], quakes: [gempa()], now: SEKARANG + 3600 * 1000, recordHistory: () => {}
  });
  assert.equal(a.terkirim.length, 1, 'setelah jam tenang berakhir dan masih segar, terkirim');

  const b = pengumpulKirim();
  await checkEarthquakes({}, b.send, {
    subscribers: [sub], quakes: [gempa({ magnitude: 6.5 })], now: SEKARANG, recordHistory: () => {}
  });
  assert.equal(b.terkirim.length, 1, 'gempa urgent M>=6 menembus jam tenang');
});

test('gempa: revisi tsunami baru memicu ulang sekali, pengulangan biasa tidak', async () => {
  const state = {};
  const { terkirim, send } = pengumpulKirim();
  const deps = { subscribers: [pelanggan()], now: SEKARANG, recordHistory: () => {} };
  await checkEarthquakes(state, send, { ...deps, quakes: [gempa()] });
  await checkEarthquakes(state, send, { ...deps, quakes: [gempa()] });
  assert.equal(terkirim.length, 1, 'dedup peringatan sama');
  await checkEarthquakes(state, send, { ...deps, quakes: [gempa({ potensi: 'Berpotensi tsunami' })] });
  assert.equal(terkirim.length, 2, 'potensi tsunami baru memicu ulang');
  assert.equal(terkirim[1].payload.type, 'tsunami');
  assert.match(terkirim[1].payload.body, /Pembaruan BMKG/);
  await checkEarthquakes(state, send, { ...deps, quakes: [gempa({ potensi: 'Berpotensi tsunami' })] });
  assert.equal(terkirim.length, 2, 'revisi yang sama tidak diulang');
});

test('gempa: state sentQuakes lama kompatibel (baseline lalu revisi)', async () => {
  const q = gempa();
  const state = { sentQuakes: [q.id] };
  const { terkirim, send } = pengumpulKirim();
  const deps = { subscribers: [pelanggan()], now: SEKARANG, recordHistory: () => {} };
  await checkEarthquakes(state, send, { ...deps, quakes: [q] });
  assert.equal(terkirim.length, 0, 'kejadian lama tidak dikirim ulang setelah upgrade');
  await checkEarthquakes(state, send, { ...deps, quakes: [gempa({ magnitude: 6.2 })] });
  assert.equal(terkirim.length, 1, 'magnitudo naik 0,6 dari baseline memicu ulang');
});

// --- Integrasi pemeriksa per lokasi ---

test('hujan lebat per lokasi favorit, tag beda kota, cooldown per penerima', async () => {
  const state = {};
  const { terkirim, send } = pengumpulKirim();
  const sub = pelanggan({ city: JAKARTA, locations: [JAKARTA, MAKASSAR] });
  const deps = {
    subscribers: [sub], now: SEKARANG, recordHistory: () => {},
    fetchRain: async () => 12
  };
  assert.equal(await checkHeavyRain(state, send, deps), 2);
  assert.deepEqual(terkirim.map((t) => t.payload.cityName).sort(), ['Jakarta', 'Makassar']);
  assert.notEqual(terkirim[0].payload.tag, terkirim[1].payload.tag, 'tag membedakan kota');
  assert.equal(await checkHeavyRain(state, send, deps), 0, 'cooldown mencegah spam');

  const mati = pengumpulKirim();
  assert.equal(await checkHeavyRain({}, mati.send, {
    ...deps,
    subscribers: [pelanggan({ preferences: prefsDengan({ hujan: false }) })]
  }), 0, 'jenis hujan dimatikan');

  // Jam tenang menunda tanpa menandai cooldown.
  const stateQuiet = {};
  const quietSub = pelanggan({ preferences: prefsDengan({}, { enabled: true, start: '17:00', end: '18:00' }) });
  const q = pengumpulKirim();
  assert.equal(await checkHeavyRain(stateQuiet, q.send, { ...deps, subscribers: [quietSub] }), 0);
  assert.equal(await checkHeavyRain(stateQuiet, q.send, {
    ...deps, subscribers: [quietSub], now: SEKARANG + 3600 * 1000
  }), 1, 'terkirim setelah jam tenang berakhir');
});

test('bakal hujan, udara, karhutla menghormati jenis dan lokasi favorit', async () => {
  const sub = pelanggan({ city: JAKARTA, locations: [JAKARTA, MAKASSAR] });

  const hujan = pengumpulKirim();
  assert.equal(await checkRainIncoming({}, hujan.send, {
    subscribers: [sub], now: SEKARANG, recordHistory: () => {},
    fetchOutlook: async () => ({ jam: '19:00', zona: 'WIB', prob: 80, mm: 1.2, minProb: 60 })
  }), 2);

  const udara = pengumpulKirim();
  const stateUdara = {};
  const depsUdara = {
    subscribers: [sub], now: SEKARANG, recordHistory: () => {},
    fetchAir: async () => ({ aqi: 70, label: 'Tidak sehat' })
  };
  assert.equal(await checkAir(stateUdara, udara.send, depsUdara), 2);
  assert.equal(await checkAir(stateUdara, udara.send, { ...depsUdara, now: SEKARANG + 7 * 3600 * 1000 }), 0, 'kategori sama tidak diulang');

  const udaraMati = pengumpulKirim();
  assert.equal(await checkAir({}, udaraMati.send, {
    ...depsUdara,
    subscribers: [pelanggan({ preferences: prefsDengan({ udara: false }) })]
  }), 0);

  const titikApi = [
    { lat: -6.25, lon: 106.9, conf: 'h' }, { lat: -6.3, lon: 106.95, conf: 'h' }, { lat: -6.15, lon: 106.8, conf: 'h' },
    { lat: -5.2, lon: 119.5, conf: 'h' }, { lat: -5.1, lon: 119.4, conf: 'h' }, { lat: -5.25, lon: 119.45, conf: 'h' }
  ];
  const api = pengumpulKirim();
  assert.equal(await checkWildfires({}, api.send, {
    subscribers: [sub], now: SEKARANG, recordHistory: () => {}, hotspots: titikApi
  }), 2, 'karhutla per lokasi favorit');
  const apiMati = pengumpulKirim();
  assert.equal(await checkWildfires({}, apiMati.send, {
    subscribers: [pelanggan({ preferences: prefsDengan({ karhutla: false }) })],
    now: SEKARANG, recordHistory: () => {}, hotspots: titikApi
  }), 0);
});

test('perubahan: per lokasi favorit, nasional sekali per endpoint, pemetaan jenis', async () => {
  const sub = pelanggan({ city: JAKARTA, locations: [JAKARTA, MAKASSAR, BOGOR] });
  const state = {
    perubahan: {
      terakhir: {},
      snapshot: {
        [cityKey(JAKARTA)]: { suhu: 30, kode: 0, kondisi: 'Cerah', aqi: 10, aqiLabel: 'Baik', ts: SEKARANG },
        [cityKey(MAKASSAR)]: { suhu: 30, kode: 0, kondisi: 'Cerah', aqi: 10, aqiLabel: 'Baik', ts: SEKARANG },
        [cityKey(BOGOR)]: { suhu: 30, kode: 0, kondisi: 'Cerah', aqi: 10, aqiLabel: 'Baik', ts: SEKARANG }
      },
      gunung: { Merapi: 2 },
      titikPanas: 100
    }
  };
  const { terkirim, send } = pengumpulKirim();
  await checkDataChanges(state, send, {
    subscribers: [sub], now: SEKARANG, recordHistory: () => {},
    fetchCuaca: async () => ({ suhu: 31, kode: 0, kondisi: 'Cerah', angin: 5 }),
    fetchAir: async () => ({ aqi: 10, label: 'Baik' }),
    fetchGunung: async () => ({ Merapi: 3 }),
    fetchTitikPanas: async () => 200
  });
  const perJenis = {};
  for (const t of terkirim) perJenis[t.payload.type] = (perJenis[t.payload.type] || 0) + 1;
  assert.equal(perJenis.perubahan, 3, 'suhu berubah di 3 lokasi favorit');
  assert.equal(perJenis.gunung, 1, 'gunung nasional sekali per endpoint walau 3 lokasi');
  assert.equal(perJenis.karhutla, 1, 'titik panas nasional sekali per endpoint');

  const mati = pengumpulKirim();
  const state2 = JSON.parse(JSON.stringify(state));
  state2.perubahan.terakhir = {};
  state2.perubahan.gunung = { Merapi: 2 };
  state2.perubahan.titikPanas = 100;
  for (const key of Object.keys(state2.perubahan.snapshot)) state2.perubahan.snapshot[key].suhu = 30;
  await checkDataChanges(state2, mati.send, {
    subscribers: [pelanggan({
      city: JAKARTA, locations: [JAKARTA, MAKASSAR],
      preferences: prefsDengan({ gunung: false, perubahan: false, karhutla: false })
    })],
    now: SEKARANG, recordHistory: () => {},
    fetchCuaca: async () => ({ suhu: 31, kode: 0, kondisi: 'Cerah', angin: 5 }),
    fetchAir: async () => ({ aqi: 10, label: 'Baik' }),
    fetchGunung: async () => ({ Merapi: 3 }),
    fetchTitikPanas: async () => 200
  });
  assert.equal(mati.terkirim.length, 0, 'semua jenis terkait dimatikan');
});

test('pengelompokan lokasi: endpoint sama tidak dobel di kota yang sama', () => {
  const sub = pelanggan({ city: JAKARTA, locations: [JAKARTA, JAKARTA, MAKASSAR] });
  const groups = groupSubscribersByLocation([sub, sub]);
  assert.equal(groups.get(cityKey(JAKARTA)).entries.length, 1);
  assert.equal(groups.get(cityKey(MAKASSAR)).entries.length, 1);
});

// --- Integrasi laporan harian per zona ---

test('laporan harian integrasi: zona penerima, penanda anti-dobel, gerbang laporan', async () => {
  const pukul2330Z = Date.parse('2026-12-12T23:30:00Z'); // 06:30 WIB, 08:30 WIT
  const state = {};
  const { terkirim, send } = pengumpulKirim();
  const subs = [
    pelanggan({ endpoint: 'https://push.example.com/wib', city: JAKARTA }),
    pelanggan({ endpoint: 'https://push.example.com/wit', city: JAYAPURA })
  ];
  const deps = {
    subscribers: subs, now: pukul2330Z, recordHistory: () => {},
    fetchInfo: async () => ({ weather: { desc: 'Berawan', temp: '30°C' }, quake: null, udara: null, hazard: null })
  };
  assert.equal(await checkDailyReports(state, send, deps), 1, 'hanya WIT yang sudah pukul 07:00 lokal');
  assert.equal(terkirim[0].payload.cityName, 'Jayapura');
  assert.equal(terkirim[0].payload.type, 'laporan');
  assert.match(terkirim[0].payload.tag, /2026-12-13/);
  assert.equal(await checkDailyReports(state, send, deps), 0, 'tidak dobel di hari lokal yang sama');
  assert.equal(
    await checkDailyReports(state, send, { ...deps, now: pukul2330Z + 3600 * 1000 }),
    1,
    'WIB menyusul saat pukul 07:30 lokalnya'
  );

  const mati = pengumpulKirim();
  const stateMati = {};
  assert.equal(await checkDailyReports(stateMati, mati.send, {
    ...deps,
    subscribers: [pelanggan({ city: JAYAPURA, preferences: prefsDengan({ laporan: false }) })]
  }), 0, 'jenis laporan dimatikan');
  assert.equal(Object.keys(stateMati.dailyReports).length, 1, 'ditandai final hari itu');

  // Jam tenang menunda laporan sampai berakhir di hari lokal sama.
  const tunda = pengumpulKirim();
  const stateTunda = {};
  const subQuiet = pelanggan({
    city: JAYAPURA,
    preferences: prefsDengan({}, { enabled: true, start: '08:00', end: '09:00' })
  });
  assert.equal(await checkDailyReports(stateTunda, tunda.send, { ...deps, subscribers: [subQuiet] }), 0);
  assert.equal(await checkDailyReports(stateTunda, tunda.send, {
    ...deps, subscribers: [subQuiet], now: pukul2330Z + 3600 * 1000
  }), 1, 'terkirim setelah jam tenang berakhir');
});
