import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  appendSafetyStatus,
  buildEmergencySummary,
  buildSafetyShareText,
  fetchSafetySummary,
  getOrCreateDeviceId,
  latestSafetyEntry,
  loadSafetyState,
  markSafetyEntriesSynced,
  pendingSafetyEntries,
  saveSafetyState,
  syncSafetyStatus
} from '../src/utils/safetyStatus.js';
import {
  applyDangerHysteresis,
  detectNearbyDanger,
  earthquakeThreatScore,
  evaluateEarthquakeDanger,
  evaluateHotspotDanger,
  evaluateVolcanoDanger,
  evaluateWeatherDanger,
  isDangerDismissed,
  loadDismissedDanger,
  saveDismissedDanger,
  tierForScore
} from '../src/utils/nearbyDanger.js';
import {
  createSafetyStatusHandler,
  createSafetySummaryHandler,
  parseSafetySummaryQuery,
  summarizeSafetyEntries,
  validateSafetyStatusInput
} from '../server/safetyStatus.mjs';
import { rateLimitClassForPath } from '../server/rateLimit.mjs';

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key)
  };
}

const LOCATION = {
  name: 'Matawai, Kota Waingapu',
  detail: 'Matawai, Kota Waingapu, Sumba Timur',
  province: 'Nusa Tenggara Timur',
  lat: -9.6545,
  lon: 120.2631
};
const NOW = Date.parse('2026-12-17T12:00:00Z');

/** Gempa sejauh kmKm ke utara lokasi uji. */
function quakeAt(kmNorth, overrides = {}) {
  return {
    magnitude: 6.0,
    depth: '10 km',
    wilayah: 'laut dekat Sumba',
    potensi: 'Tidak berpotensi tsunami',
    lat: LOCATION.lat + kmNorth / 111,
    lon: LOCATION.lon,
    epoch: NOW - 10 * 60000,
    dateTime: '17 Des 2026 19:50 WITA',
    sumber: 'BMKG',
    ...overrides
  };
}

// --- Status aman offline (fondasi tetap dijaga) ---

test('status aman tersimpan lokal dulu dan belum diklaim terkirim', () => {
  const storage = memoryStorage();
  const { state, entry } = appendSafetyStatus(loadSafetyState(storage), {
    status: 'aman',
    location: LOCATION,
    gpsLocation: { lat: -9.6545123, lon: 120.2631456, accuracy: 12 },
    eventId: 'gempa-uji-1',
    now: new Date(NOW)
  });
  saveSafetyState(state, storage);
  assert.equal(entry.status, 'aman');
  assert.equal(entry.syncedAt, null);
  assert.equal(entry.isTraining, false);
  assert.equal(entry.eventId, 'gempa-uji-1');
  assert.equal(entry.lat, -9.655); // dibulatkan ±100 m
  assert.equal(pendingSafetyEntries(loadSafetyState(storage)).length, 1);
});

test('sinkronisasi hanya menandai entri yang dikonfirmasi server', async () => {
  const storage = memoryStorage();
  let state = loadSafetyState(storage);
  state = appendSafetyStatus(state, { status: 'aman', location: LOCATION }).state;
  state = appendSafetyStatus(state, { status: 'butuh-bantuan', location: LOCATION }).state;
  saveSafetyState(state, storage);
  const [newest] = state.entries;
  const result = await syncSafetyStatus({
    storage,
    fetchImpl: async () =>
      new Response(
        JSON.stringify({ ok: true, acceptedIds: [newest.id], receivedAt: '2026-12-17T12:05:00Z' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
  });
  assert.equal(result.sent, 1);
  assert.equal(result.pending, 1);
  assert.equal(pendingSafetyEntries(loadSafetyState(storage)).length, 1);
});

test('offline: status tetap antre, tidak ditandai terkirim', async () => {
  const storage = memoryStorage();
  const { state } = appendSafetyStatus(loadSafetyState(storage), {
    status: 'butuh-bantuan',
    location: LOCATION
  });
  saveSafetyState(state, storage);
  const result = await syncSafetyStatus({
    storage,
    fetchImpl: async () => {
      throw new Error('offline');
    }
  });
  assert.equal(result.ok, false);
  assert.equal(loadSafetyState(storage).entries[0].syncedAt, null);
});

test('id perangkat anonim stabil; penanda sinkron tidak mengubah entri lain', () => {
  const storage = memoryStorage();
  assert.equal(getOrCreateDeviceId(storage), getOrCreateDeviceId(storage));
  let state = loadSafetyState(storage);
  state = appendSafetyStatus(state, { status: 'aman', location: LOCATION }).state;
  const marked = markSafetyEntriesSynced(state, ['id-lain'], '2026-12-17T12:05:00Z');
  assert.equal(marked.entries[0].syncedAt, null);
});

test('entri latihan lama tidak tampil sebagai status terakhir', () => {
  const storage = memoryStorage();
  saveSafetyState(
    {
      entries: [
        {
          id: 'status-lama-latihan',
          status: 'aman',
          createdAt: new Date(NOW).toISOString(),
          isTraining: true,
          locationLabel: 'Matawai',
          lat: LOCATION.lat,
          lon: LOCATION.lon
        }
      ]
    },
    storage
  );
  assert.equal(latestSafetyEntry(loadSafetyState(storage)), null);
});

test('teks bagikan WhatsApp tanpa label latihan', () => {
  const { entry } = appendSafetyStatus(loadSafetyState(memoryStorage()), {
    status: 'aman',
    location: LOCATION
  });
  const text = buildSafetyShareText({ entry, location: LOCATION });
  assert.match(text, /Saya Aman/);
  assert.doesNotMatch(text, /LATIHAN|SIMULASI/);
});

test('layar status tanpa bahaya dekat tidak mengklaim aman', () => {
  const summary = buildEmergencySummary({ danger: null, earthquake: null, location: LOCATION });
  assert.equal(summary.hasEvent, false);
  assert.match(summary.detail, /bukan tanda aman/);
});

// --- Skor ancaman & tiga tingkat ---

test('tingkat skor: <35 tidak tampil, 35-54 waspada, >=55 darurat', () => {
  assert.equal(tierForScore(0), null);
  assert.equal(tierForScore(34), null);
  assert.equal(tierForScore(35), 'waspada');
  assert.equal(tierForScore(54), 'waspada');
  assert.equal(tierForScore(55), 'darurat');
  assert.equal(tierForScore(100), 'darurat');
});

test('gempa dekat kuat = darurat dengan skor tinggi', () => {
  const danger = evaluateEarthquakeDanger(quakeAt(15, { magnitude: 6.1, depth: '18 km' }), LOCATION, NOW);
  assert.ok(danger);
  assert.equal(danger.tier, 'darurat');
  assert.ok(danger.score >= 80, `skor ${danger.score}`);
  assert.match(danger.scoreText, /Tingkat bahaya perkiraan GeoSiaga/);
  assert.match(danger.mmiText, /perkiraan GeoSiaga, bukan data resmi BMKG/);
});

test('gempa jauh lemah tidak tampil', () => {
  assert.equal(evaluateEarthquakeDanger(quakeAt(800, { magnitude: 5.0 }), LOCATION, NOW), null);
  assert.equal(evaluateEarthquakeDanger(quakeAt(300, { magnitude: 4.6 }), LOCATION, NOW), null);
});

test('gempa menengah agak jauh = waspada (banner kuning), bukan panel merah', () => {
  const danger = evaluateEarthquakeDanger(
    quakeAt(300, { magnitude: 6.5, depth: '100 km' }),
    LOCATION,
    NOW
  );
  assert.ok(danger);
  assert.equal(danger.tier, 'waspada');
  assert.ok(danger.score >= 35 && danger.score <= 54, `skor ${danger.score}`);
});

test('gempa kecil sangat dekat dibatasi waspada, tidak jadi panel merah', () => {
  const danger = evaluateEarthquakeDanger(quakeAt(20, { magnitude: 4.6 }), LOCATION, NOW);
  assert.ok(danger);
  assert.equal(danger.tier, 'waspada');
  assert.ok(danger.score <= 54);
});

test('potensi tsunami eksplisit menaikkan skor jadi darurat; tanpa tsunami hanya waspada', () => {
  const base = quakeAt(500, { magnitude: 7.0, depth: '20 km' });
  const without = evaluateEarthquakeDanger(base, LOCATION, NOW);
  assert.equal(without.tier, 'waspada');
  const withTsunami = evaluateEarthquakeDanger(
    { ...base, potensi: 'Berpotensi tsunami' },
    LOCATION,
    NOW
  );
  assert.equal(withTsunami.kind, 'tsunami');
  assert.equal(withTsunami.tier, 'darurat');
  assert.ok(withTsunami.score - without.score >= 10);
  // "Tidak berpotensi" dan "belum diketahui" bukan pemicu tsunami.
  const unknown = evaluateEarthquakeDanger(
    { ...base, potensi: 'Potensi tsunami belum diketahui' },
    LOCATION,
    NOW
  );
  assert.equal(unknown.kind, 'gempa');
});

test('gempa lama >12 jam tidak memicu walau dekat dan kuat', () => {
  const old = quakeAt(15, { magnitude: 6.5, epoch: NOW - 13 * 3600000 });
  assert.equal(evaluateEarthquakeDanger(old, LOCATION, NOW), null);
  assert.equal(earthquakeThreatScore(old, LOCATION, NOW), null);
});

test('skor gempa meluruh seiring umur kejadian', () => {
  const fresh = earthquakeThreatScore(quakeAt(80, { magnitude: 5.8 }), LOCATION, NOW);
  const older = earthquakeThreatScore(
    quakeAt(80, { magnitude: 5.8, epoch: NOW - 8 * 3600000 }),
    LOCATION,
    NOW
  );
  assert.ok(older.score < fresh.score);
});

test('data gempa basi tidak memicu panel merah, maksimal waspada berlabel', () => {
  const stale = quakeAt(15, {
    magnitude: 6.5,
    meta: { source: 'BMKG', stale: true, fetchedAt: new Date(NOW - 3600000).toISOString() }
  });
  const danger = evaluateEarthquakeDanger(stale, LOCATION, NOW);
  assert.ok(danger);
  assert.equal(danger.tier, 'waspada');
  assert.equal(danger.stale, true);
  assert.match(danger.sourceLine, /data lama tersimpan/);
});

test('gunung api: level III dekat darurat, III jauh waspada, II tidak tampil, basi maksimal waspada', () => {
  const volcano = (statusLevel, distanceKm) => ({
    id: 'gunung-uji',
    name: 'Gunung Uji',
    statusLevel,
    distanceKm,
    lat: LOCATION.lat,
    lon: LOCATION.lon,
    status: { description: 'Aktivitas meningkat.', recommendation: 'Jauhi zona bahaya.' }
  });
  assert.equal(evaluateVolcanoDanger([volcano(3, 20)], LOCATION).tier, 'darurat');
  assert.equal(evaluateVolcanoDanger([volcano(3, 80)], LOCATION).tier, 'waspada');
  assert.equal(evaluateVolcanoDanger([volcano(4, 80)], LOCATION).tier, 'darurat');
  assert.equal(evaluateVolcanoDanger([volcano(2, 5)], LOCATION), null);
  assert.equal(evaluateVolcanoDanger([volcano(4, 10)], LOCATION, { stale: true }).tier, 'waspada');
  // Kenaikan level = id kejadian baru.
  assert.notEqual(
    evaluateVolcanoDanger([volcano(3, 20)], LOCATION).id,
    evaluateVolcanoDanger([volcano(4, 20)], LOCATION).id
  );
});

test('hotspot FIRMS: sangat dekat darurat, jauh/rendah/lama tidak tampil', () => {
  const hotspot = (distanceKm, overrides = {}) => ({
    lat: LOCATION.lat + distanceKm / 111,
    lon: LOCATION.lon,
    distanceKm,
    confidence: 'Tinggi',
    confidenceRaw: 'h',
    acqDate: '2026-12-17',
    acqTime: '1100',
    ...overrides
  });
  assert.equal(evaluateHotspotDanger([hotspot(3)], LOCATION, NOW).tier, 'darurat');
  assert.equal(evaluateHotspotDanger([hotspot(20, { confidence: 'Sedang', confidenceRaw: 'n' })], LOCATION, NOW).tier, 'waspada');
  assert.equal(evaluateHotspotDanger([hotspot(100)], LOCATION, NOW), null);
  assert.equal(
    evaluateHotspotDanger([hotspot(3, { confidence: 'Rendah', confidenceRaw: 'l' })], LOCATION, NOW),
    null
  );
  assert.equal(
    evaluateHotspotDanger([hotspot(3, { acqDate: '2026-12-15' })], LOCATION, NOW),
    null
  );
});

test('cuaca ekstrem: hujan sangat lebat darurat, hujan petir BMKG darurat, ringan tidak tampil, basi waspada', () => {
  const heavy = evaluateWeatherDanger({
    weather: { current: { precipitation: 25, weatherCode: 65 } },
    location: LOCATION,
    now: NOW
  });
  assert.equal(heavy.tier, 'darurat');
  const bmkgStorm = evaluateWeatherDanger({
    weather: { current: { precipitation: 0, weatherCode: 3 } },
    bmkgWeather: { available: true, weatherDesc: 'Hujan Petir', fetchedAt: new Date(NOW).toISOString() },
    location: LOCATION,
    now: NOW
  });
  assert.equal(bmkgStorm.tier, 'darurat');
  const light = evaluateWeatherDanger({
    weather: { current: { precipitation: 1, weatherCode: 61 } },
    bmkgWeather: { available: true, weatherDesc: 'Hujan Ringan', fetchedAt: new Date(NOW).toISOString() },
    location: LOCATION,
    now: NOW
  });
  assert.equal(light, null);
  const stale = evaluateWeatherDanger({
    weather: { current: { precipitation: 0, weatherCode: 3 } },
    bmkgWeather: {
      available: true,
      weatherDesc: 'Hujan Petir',
      fetchedAt: new Date(NOW - 8 * 3600000).toISOString()
    },
    location: LOCATION,
    now: NOW
  });
  assert.equal(stale.tier, 'waspada');
  assert.equal(stale.stale, true);
});

test('prioritas: bahaya skor tertinggi tampil utama, lain diringkas', () => {
  const danger = detectNearbyDanger({
    earthquakes: [quakeAt(15, { magnitude: 6.1, depth: '18 km' })],
    weather: { current: { precipitation: 12, weatherCode: 65 } },
    location: LOCATION,
    now: NOW
  });
  assert.equal(danger.kind, 'gempa');
  assert.equal(danger.tier, 'darurat');
  assert.equal(danger.others.length, 1);
  assert.equal(danger.others[0].kind, 'cuaca-ekstrem');
});

test('tanpa bahaya dekat: detectNearbyDanger null (bukan klaim aman)', () => {
  const danger = detectNearbyDanger({
    earthquakes: [quakeAt(900, { magnitude: 5.2 })],
    volcanoes: [],
    hotspots: [],
    weather: { current: { precipitation: 0, weatherCode: 1 } },
    location: LOCATION,
    now: NOW
  });
  assert.equal(danger, null);
});

test('alarm push darurat selalu darurat', () => {
  const danger = detectNearbyDanger({
    alarm: { id: 'alarm-1', title: 'PERINGATAN DARURAT', body: 'Gempa dekat.' },
    location: LOCATION,
    now: NOW
  });
  assert.equal(danger.tier, 'darurat');
  assert.equal(danger.score, 90);
});

test('histeresis: darurat tidak berkedip turun hanya karena skor bergeser sedikit', () => {
  const previous = { id: 'gempa-x', tier: 'darurat', score: 58 };
  const nowWaspada = { id: 'gempa-x', tier: 'waspada', score: 50 };
  assert.equal(applyDangerHysteresis(nowWaspada, previous).tier, 'darurat');
  const dropped = { id: 'gempa-x', tier: 'waspada', score: 40 };
  assert.equal(applyDangerHysteresis(dropped, previous).tier, 'waspada');
  const otherEvent = { id: 'gempa-y', tier: 'waspada', score: 50 };
  assert.equal(applyDangerHysteresis(otherEvent, previous).tier, 'waspada');
});

// --- Tandai aman: hilang, eskalasi muncul lagi ---

test('setelah Saya Aman panel kejadian sama hilang dan diingat di perangkat', () => {
  const storage = memoryStorage();
  const danger = evaluateEarthquakeDanger(quakeAt(15, { magnitude: 6.1, depth: '18 km' }), LOCATION, NOW);
  const dismissal = saveDismissedDanger(
    { eventId: danger.id, level: danger.score, tier: danger.tier, status: 'aman', at: new Date(NOW).toISOString() },
    storage
  );
  assert.equal(isDangerDismissed(danger, dismissal), true);
  assert.equal(isDangerDismissed(danger, loadDismissedDanger(storage)), true);
  // Skor bergeser sedikit (turun) tetap tersembunyi.
  assert.equal(isDangerDismissed({ ...danger, score: danger.score - 5 }, dismissal), true);
});

test('eskalasi nyata memunculkan lagi: skor naik >=10 atau waspada jadi darurat', () => {
  const base = quakeAt(500, { magnitude: 7.0, depth: '20 km' });
  const waspada = evaluateEarthquakeDanger(base, LOCATION, NOW);
  const dismissal = {
    eventId: waspada.id,
    level: waspada.score,
    tier: waspada.tier,
    status: 'aman',
    at: new Date(NOW).toISOString()
  };
  assert.equal(isDangerDismissed(waspada, dismissal), true);
  const escalated = evaluateEarthquakeDanger({ ...base, potensi: 'Berpotensi tsunami' }, LOCATION, NOW);
  assert.equal(escalated.id, waspada.id); // kejadian sama, memburuk
  assert.equal(isDangerDismissed(escalated, dismissal), false);
  // Bahaya baru (id berbeda) selalu tampil.
  const other = evaluateEarthquakeDanger(quakeAt(15, { magnitude: 6.1 }), LOCATION, NOW);
  assert.equal(isDangerDismissed(other, dismissal), false);
});

test('Butuh Bantuan tidak menyembunyikan panel', () => {
  const danger = evaluateEarthquakeDanger(quakeAt(15, { magnitude: 6.1 }), LOCATION, NOW);
  const dismissal = {
    eventId: danger.id,
    level: danger.score,
    tier: danger.tier,
    status: 'butuh-bantuan',
    at: new Date(NOW).toISOString()
  };
  assert.equal(isDangerDismissed(danger, dismissal), false);
});

// --- Agregat hitungan aman / butuh bantuan ---

function storedEntry(deviceId, status, hoursAgo, overrides = {}) {
  return {
    id: `status-${deviceId}-${hoursAgo}`,
    deviceId,
    status,
    createdAt: new Date(NOW - hoursAgo * 3600000).toISOString(),
    isTraining: false,
    locationLabel: 'Matawai, Kota Waingapu',
    lat: LOCATION.lat,
    lon: LOCATION.lon,
    ...overrides
  };
}

test('agregat: dedupe per perangkat ambil status terakhir dalam jendela', () => {
  const entries = [
    storedEntry('perangkat-a', 'butuh-bantuan', 3),
    storedEntry('perangkat-a', 'aman', 1), // terakhir: aman
    storedEntry('perangkat-b', 'butuh-bantuan', 2),
    storedEntry('perangkat-c', 'aman', 30) // di luar jendela 24 jam
  ];
  const summary = summarizeSafetyEntries(entries, { lat: LOCATION.lat, lon: LOCATION.lon, now: NOW });
  assert.equal(summary.aman, 1);
  assert.equal(summary.butuhBantuan, 1);
  assert.equal(summary.total, 2);
  assert.equal(summary.scope, 'radius');
  assert.equal(summary.radiusKm, 50);
});

test('agregat: entri latihan lama dikecualikan dari hitungan nyata', () => {
  const entries = [
    storedEntry('perangkat-a', 'aman', 1, { isTraining: true }),
    storedEntry('perangkat-b', 'aman', 1)
  ];
  const summary = summarizeSafetyEntries(entries, { lat: LOCATION.lat, lon: LOCATION.lon, now: NOW });
  assert.equal(summary.aman, 1);
});

test('agregat: radius menyaring jauh dan tanpa koordinat; nasional menghitung semua', () => {
  const entries = [
    storedEntry('perangkat-dekat', 'aman', 1),
    storedEntry('perangkat-jauh', 'aman', 1, { lat: -6.18, lon: 106.83 }),
    storedEntry('perangkat-tanpa-koordinat', 'butuh-bantuan', 1, { lat: null, lon: null })
  ];
  const radius = summarizeSafetyEntries(entries, { lat: LOCATION.lat, lon: LOCATION.lon, radiusKm: 50, now: NOW });
  assert.equal(radius.aman, 1);
  assert.equal(radius.butuhBantuan, 0);
  const nasional = summarizeSafetyEntries(entries, { now: NOW });
  assert.equal(nasional.scope, 'nasional');
  assert.equal(nasional.radiusKm, null);
  assert.equal(nasional.aman, 2);
  assert.equal(nasional.butuhBantuan, 1);
});

test('agregat: respons hanya angka, tanpa field pribadi', () => {
  const summary = summarizeSafetyEntries([storedEntry('perangkat-a', 'aman', 1)], {
    lat: LOCATION.lat,
    lon: LOCATION.lon,
    now: NOW
  });
  assert.deepEqual(
    Object.keys(summary).sort(),
    ['aman', 'butuhBantuan', 'hours', 'ok', 'radiusKm', 'scope', 'total', 'updatedAt', 'windowStart']
  );
  const serialized = JSON.stringify(summary);
  assert.doesNotMatch(serialized, /perangkat-a|Matawai|120\.263|-9\.65/);
});

test('agregat nol ditampilkan apa adanya', () => {
  const summary = summarizeSafetyEntries([], { lat: LOCATION.lat, lon: LOCATION.lon, now: NOW });
  assert.equal(summary.aman, 0);
  assert.equal(summary.butuhBantuan, 0);
});

test('validasi query summary menolak koordinat/parameter tidak valid', () => {
  const params = (obj) => new URLSearchParams(obj);
  assert.equal(parseSafetySummaryQuery(params({ lat: '-9.65' })).ok, false);
  assert.equal(parseSafetySummaryQuery(params({ lat: '50', lon: '120' })).ok, false);
  assert.equal(parseSafetySummaryQuery(params({ lat: '-9.65', lon: '120.26', radiusKm: '0' })).ok, false);
  assert.equal(parseSafetySummaryQuery(params({ hours: '999' })).ok, false);
  const ok = parseSafetySummaryQuery(params({ lat: '-9.65', lon: '120.26' }));
  assert.equal(ok.ok, true);
  assert.equal(ok.radiusKm, 50);
  assert.equal(ok.hours, 24);
  assert.equal(parseSafetySummaryQuery(params({})).lat, null);
});

test('endpoint summary: baca agregat dari data tersimpan, validasi, metode', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'geosiaga-summary-'));
  const post = createSafetyStatusHandler({ dataDir, now: () => NOW });
  const get = createSafetySummaryHandler({ dataDir, now: () => NOW });
  const { entry } = appendSafetyStatus(loadSafetyState(memoryStorage()), {
    status: 'aman',
    location: LOCATION,
    now: new Date(NOW - 60000)
  });
  const posted = await post(
    new Request('http://localhost/api/safety-status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId: 'perangkat-12345678', entries: [entry] })
    })
  );
  assert.equal(posted.status, 200);

  const res = await get(
    new Request(`http://localhost/api/safety-status/summary?lat=${LOCATION.lat}&lon=${LOCATION.lon}`)
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.aman, 1);
  assert.equal(body.butuhBantuan, 0);
  assert.doesNotMatch(JSON.stringify(body), /perangkat-12345678|Matawai/);

  const invalid = await get(new Request('http://localhost/api/safety-status/summary?lat=50&lon=120'));
  assert.equal(invalid.status, 400);
  const wrongMethod = await get(
    new Request('http://localhost/api/safety-status/summary', { method: 'POST', body: '{}' })
  );
  assert.equal(wrongMethod.status, 405);
});

test('endpoint status menyimpan idempoten; validasi menolak yang tidak valid', async () => {
  assert.equal(validateSafetyStatusInput({ deviceId: 'x', entries: [] }).ok, false);
  const dataDir = await mkdtemp(join(tmpdir(), 'geosiaga-safety-'));
  const handler = createSafetyStatusHandler({ dataDir, now: () => NOW });
  const { entry } = appendSafetyStatus(loadSafetyState(memoryStorage()), {
    status: 'butuh-bantuan',
    location: LOCATION,
    gpsLocation: { lat: -9.6545123, lon: 120.2631456, accuracy: 9 },
    now: new Date(NOW - 60000)
  });
  const makeRequest = () =>
    new Request('http://localhost/api/safety-status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId: 'perangkat-12345678', entries: [entry] })
    });
  assert.equal((await handler(makeRequest())).status, 200);
  assert.equal((await handler(makeRequest())).status, 200);
  const stored = JSON.parse(await readFile(join(dataDir, 'safety-status.json'), 'utf8'));
  assert.equal(stored.entries.length, 1);
  assert.equal(stored.entries[0].lat, -9.655);
});

test('kelas rate-limit endpoint status dan summary', () => {
  assert.equal(rateLimitClassForPath('/api/safety-status'), 'safetyStatus');
  assert.equal(rateLimitClassForPath('/api/safety-status/summary'), 'safetySummary');
});

test('fetchSafetySummary klien: angka agregat, gagal jujur bukan nol', async () => {
  const ok = await fetchSafetySummary({
    lat: LOCATION.lat,
    lon: LOCATION.lon,
    fetchImpl: async (url) => {
      assert.match(url, /\/api\/safety-status\/summary\?/);
      assert.match(url, /radiusKm=50/);
      return new Response(
        JSON.stringify({ ok: true, aman: 3, butuhBantuan: 1, total: 4, scope: 'radius', radiusKm: 50, hours: 24, updatedAt: new Date(NOW).toISOString() }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.aman, 3);
  const failed = await fetchSafetySummary({
    lat: LOCATION.lat,
    lon: LOCATION.lon,
    fetchImpl: async () => {
      throw new Error('offline');
    }
  });
  assert.equal(failed.ok, false);
  assert.equal(failed.aman, undefined);
});

// --- UI bersih dari mode latihan ---

test('UI: tidak ada tombol/tautan mode latihan, ada tautan Status keselamatan', async () => {
  const app = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8');
  const emergency = await readFile(
    new URL('../src/components/common/EmergencyMode.jsx', import.meta.url),
    'utf8'
  );
  for (const source of [app, emergency]) {
    assert.doesNotMatch(source, /Mulai Latihan|latihan=1|LATIHAN \/ SIMULASI|GraduationCap/);
  }
  assert.match(app, /Status keselamatan/);
  assert.match(app, /tier === 'darurat'/);
  assert.match(app, /tier === 'waspada'/);
  assert.match(emergency, /bukan data resmi semua warga/);
});
