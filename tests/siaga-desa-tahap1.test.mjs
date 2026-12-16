import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  TRAINING_LABEL,
  appendSafetyStatus,
  buildEmergencySummary,
  buildSafetyShareText,
  buildTrainingScenario,
  getOrCreateDeviceId,
  loadSafetyState,
  markSafetyEntriesSynced,
  pendingSafetyEntries,
  saveSafetyState,
  syncSafetyStatus
} from '../src/utils/safetyStatus.js';
import {
  createSafetyStatusHandler,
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

test('status aman tersimpan lokal dulu dan belum diklaim terkirim', () => {
  const storage = memoryStorage();
  const { state, entry } = appendSafetyStatus(loadSafetyState(storage), {
    status: 'aman',
    location: LOCATION,
    gpsLocation: { lat: -9.6545123, lon: 120.2631456, accuracy: 12 },
    now: new Date('2026-12-16T12:00:00Z')
  });
  saveSafetyState(state, storage);
  assert.equal(entry.status, 'aman');
  assert.equal(entry.syncedAt, null);
  assert.equal(entry.lat, -9.655); // dibulatkan ±100 m
  assert.equal(entry.lon, 120.263);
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
        JSON.stringify({ ok: true, acceptedIds: [newest.id], receivedAt: '2026-12-16T12:05:00Z' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
  });
  assert.equal(result.sent, 1);
  assert.equal(result.pending, 1);
  const after = loadSafetyState(storage);
  assert.equal(after.entries.find((e) => e.id === newest.id).syncedAt, '2026-12-16T12:05:00Z');
  assert.equal(pendingSafetyEntries(after).length, 1);
});

test('offline/gagal jaringan: status tetap antre, tidak ditandai terkirim', async () => {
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
  assert.equal(result.pending, 1);
  assert.equal(loadSafetyState(storage).entries[0].syncedAt, null);
});

test('id perangkat anonim stabil di perangkat yang sama', () => {
  const storage = memoryStorage();
  const first = getOrCreateDeviceId(storage);
  assert.equal(getOrCreateDeviceId(storage), first);
  assert.match(first, /^perangkat-/);
});

test('skenario latihan selalu berlabel dan bukan sumber BMKG', () => {
  const scenario = buildTrainingScenario(LOCATION, new Date('2026-12-16T12:00:00Z'));
  assert.equal(scenario.isTraining, true);
  assert.match(scenario.title, new RegExp(TRAINING_LABEL.replace('/', '\\/')));
  assert.match(scenario.sumber, /bukan data BMKG/);
  const summary = buildEmergencySummary({ earthquake: scenario, location: LOCATION, isTraining: true });
  assert.match(summary.title, /LATIHAN/);
  assert.match(summary.sourceLine, /bukan data BMKG/);
  assert.ok(summary.distanceKm > 0 && summary.distanceKm < 40);
  assert.match(summary.mmiText, /perkiraan GeoSiaga, bukan data resmi BMKG/);
  assert.match(summary.guidance[0], /LATIHAN evakuasi tsunami/);
});

test('mode darurat tanpa data kejadian tidak mengklaim aman', () => {
  const summary = buildEmergencySummary({ earthquake: null, location: LOCATION });
  assert.equal(summary.hasEvent, false);
  assert.match(summary.detail, /bukan berarti keadaan aman/);
});

test('ringkasan gempa resmi menyebut sumber BMKG dan jarak', () => {
  const summary = buildEmergencySummary({
    earthquake: {
      magnitude: 6.0,
      depth: '10 km',
      wilayah: 'laut dekat Sumba',
      potensi: 'Berpotensi tsunami',
      lat: -9.8,
      lon: 120.1,
      epoch: Date.now() - 5 * 60000,
      dateTime: '16 Des 2026 19:00 WITA',
      sumber: 'BMKG'
    },
    location: LOCATION
  });
  assert.match(summary.headline, /Gempa M 6,0/);
  assert.match(summary.distanceText, /km dari/);
  assert.match(summary.sourceLine, /Sumber resmi: BMKG/);
  assert.match(summary.guidance[0], /potensi tsunami/);
});

test('teks bagikan latihan berlabel dan memuat status', () => {
  const { entry } = appendSafetyStatus(loadSafetyState(memoryStorage()), {
    status: 'aman',
    location: LOCATION,
    isTraining: true
  });
  const text = buildSafetyShareText({ entry, location: LOCATION, isTraining: true });
  assert.match(text, /LATIHAN \/ SIMULASI/);
  assert.match(text, /Saya Aman/);
  assert.match(text, /bukan kejadian nyata/);
});

test('validasi server menolak status dan perangkat tidak valid', () => {
  assert.equal(validateSafetyStatusInput({ deviceId: 'x', entries: [] }).ok, false);
  assert.equal(
    validateSafetyStatusInput({
      deviceId: 'perangkat-12345678',
      entries: [{ id: 'a', status: 'ngawur', createdAt: new Date().toISOString() }]
    }).ok,
    false
  );
});

test('endpoint server menyimpan, idempoten, dan menandai latihan', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'geosiaga-safety-'));
  const handler = createSafetyStatusHandler({ dataDir });
  const { entry } = appendSafetyStatus(loadSafetyState(memoryStorage()), {
    status: 'butuh-bantuan',
    location: LOCATION,
    gpsLocation: { lat: -9.6545123, lon: 120.2631456, accuracy: 9 },
    isTraining: true
  });
  const payload = { deviceId: 'perangkat-12345678', entries: [entry] };
  const makeRequest = () =>
    new Request('http://localhost/api/safety-status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

  const first = await handler(makeRequest());
  assert.equal(first.status, 200);
  const firstBody = await first.json();
  assert.deepEqual(firstBody.acceptedIds, [entry.id]);

  const second = await handler(makeRequest());
  assert.equal(second.status, 200);

  const stored = JSON.parse(await readFile(join(dataDir, 'safety-status.json'), 'utf8'));
  assert.equal(stored.entries.length, 1); // kiriman ulang tidak menggandakan
  assert.equal(stored.entries[0].isTraining, true);
  assert.equal(stored.entries[0].lat, -9.655);
  assert.ok(stored.entries[0].receivedAt);
});

test('endpoint status aman punya kelas rate-limit sendiri', () => {
  assert.equal(rateLimitClassForPath('/api/safety-status'), 'safetyStatus');
});

test('penanda sinkronisasi tidak mengubah entri lain', () => {
  let state = loadSafetyState(memoryStorage());
  state = appendSafetyStatus(state, { status: 'aman', location: LOCATION }).state;
  const marked = markSafetyEntriesSynced(state, ['id-lain'], '2026-12-16T12:05:00Z');
  assert.equal(marked.entries[0].syncedAt, null);
});
