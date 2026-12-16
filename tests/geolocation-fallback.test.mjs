import assert from 'node:assert/strict';
import test from 'node:test';

import {
  GEOLOCATION_STAGES,
  getCurrentPosition,
  reverseGeocode
} from '../src/utils/geo.js';
import {
  gpsErrorMessage,
  gpsPositionSummary,
  normalizeGpsLocation
} from '../src/utils/gpsLocation.js';

const NOW = Date.UTC(2026, 11, 16, 11, 23, 0);

function position({ lat = -9.6545, lon = 120.2631, accuracy = 25, timestamp = NOW } = {}) {
  return {
    coords: { latitude: lat, longitude: lon, accuracy },
    timestamp
  };
}

function geoError(code) {
  return { code, message: `mock geolocation error ${code}` };
}

/** Mock navigator.geolocation: outcomes dikonsumsi berurutan per panggilan. */
function mockGeolocation(outcomes) {
  const calls = [];
  return {
    calls,
    getCurrentPosition(success, error, options) {
      calls.push({ ...options });
      const outcome = outcomes[calls.length - 1];
      assert.ok(outcome, `panggilan geolocation ke-${calls.length} tidak diharapkan`);
      if (outcome.error) error(outcome.error);
      else success(outcome.position);
    }
  };
}

test('geolocation: tahapan cache -> GPS presisi -> jaringan dengan timeout longgar', () => {
  assert.deepEqual(
    GEOLOCATION_STAGES.map((stage) => stage.id),
    ['cache', 'gps', 'network']
  );
  const [cache, gps, network] = GEOLOCATION_STAGES;
  assert.ok(cache.options.maximumAge > 0, 'posisi cache perangkat harus boleh dipakai');
  assert.equal(gps.options.enableHighAccuracy, true);
  assert.ok(gps.options.timeout >= 15000, 'GPS HP kelas bawah perlu waktu mengunci >10 detik');
  assert.equal(network.options.enableHighAccuracy, false);
  assert.ok(network.options.timeout >= 15000, 'fallback jaringan perlu timeout longgar');
});

test('geolocation: posisi cache yang masih segar langsung dipakai dan dilabeli jujur', async () => {
  const geolocation = mockGeolocation([
    { position: position({ accuracy: 35, timestamp: NOW - 30_000 }) }
  ]);
  const statuses = [];

  const result = await getCurrentPosition({
    geolocation,
    now: () => NOW,
    onStatus: (status) => statuses.push(status)
  });

  assert.equal(geolocation.calls.length, 1);
  assert.equal(result.latitude, -9.6545);
  assert.equal(result.longitude, 120.2631);
  assert.equal(result.accuracy, 35);
  assert.equal(result.timestamp, NOW - 30_000);
  assert.equal(result.positionAt, new Date(NOW - 30_000).toISOString());
  assert.equal(result.isCached, true);
  assert.match(result.sourceLabel, /tersimpan|cache/i);
  assert.match(statuses[0].message, /tersimpan|cache/i);
});

test('geolocation: GPS presisi timeout lalu fallback jaringan berhasil', async () => {
  const geolocation = mockGeolocation([
    { error: geoError(3) },
    { error: geoError(3) },
    { position: position({ accuracy: 850, timestamp: NOW }) }
  ]);
  const statuses = [];

  const result = await getCurrentPosition({
    geolocation,
    now: () => NOW,
    onStatus: (status) => statuses.push(status)
  });

  assert.equal(geolocation.calls.length, 3);
  assert.equal(geolocation.calls[1].enableHighAccuracy, true);
  assert.equal(geolocation.calls[2].enableHighAccuracy, false);
  assert.equal(result.accuracy, 850);
  assert.equal(result.isCached, false);
  assert.match(result.sourceLabel, /jaringan|Wi-Fi/i);
  assert.deepEqual(statuses.map((status) => status.stage), ['cache', 'gps', 'network']);
  assert.match(statuses[2].message, /jaringan|Wi-Fi/i);
});

test('geolocation: cache lama tetap jadi cadangan jujur bila GPS dan jaringan gagal', async () => {
  const geolocation = mockGeolocation([
    { position: position({ accuracy: 45, timestamp: NOW - 4 * 60_000 }) },
    { error: geoError(3) },
    { error: geoError(2) }
  ]);

  const result = await getCurrentPosition({ geolocation, now: () => NOW });

  assert.equal(geolocation.calls.length, 3, 'cache lama tidak langsung mengakhiri pencarian posisi segar');
  assert.equal(result.timestamp, NOW - 4 * 60_000);
  assert.equal(result.isCached, true);
  assert.match(result.sourceLabel, /tersimpan|cache/i);
});

test('geolocation: izin ditolak berhenti segera, tidak mengulang permintaan', async () => {
  const geolocation = mockGeolocation([{ error: geoError(1) }]);

  await assert.rejects(
    getCurrentPosition({ geolocation, now: () => NOW }),
    (error) => error.code === 1 && error.attempts?.length === 1
  );
  assert.equal(geolocation.calls.length, 1);
  assert.match(gpsErrorMessage({ code: 1 }), /Izin lokasi ditolak/);
  assert.match(gpsErrorMessage({ code: 1 }), /pengaturan/i);
  assert.match(gpsErrorMessage({ code: 1 }), /manual/);
});

test('geolocation: lokasi perangkat mati dicoba semua tahap lalu pesan tindakan jelas', async () => {
  const geolocation = mockGeolocation([
    { error: geoError(2) },
    { error: geoError(2) },
    { error: geoError(2) }
  ]);

  await assert.rejects(
    getCurrentPosition({ geolocation, now: () => NOW }),
    (error) => error.code === 2 && error.attempts?.length === 3
  );
  const message = gpsErrorMessage({ code: 2, attempts: ['cache', 'gps', 'network'] });
  assert.match(message, /saklar Lokasi|layanan lokasi/i);
  assert.match(message, /nyalakan/i);
  assert.match(message, /manual/);
});

test('geolocation: timeout semua tahap memberi petunjuk keluar ruangan dan manual', async () => {
  const geolocation = mockGeolocation([
    { error: geoError(3) },
    { error: geoError(3) },
    { error: geoError(3) }
  ]);

  await assert.rejects(
    getCurrentPosition({ geolocation, now: () => NOW }),
    (error) => error.code === 3 && error.attempts?.length === 3
  );
  const message = gpsErrorMessage({ code: 3, attempts: ['cache', 'gps', 'network'] });
  assert.match(message, /timeout/i);
  assert.match(message, /luar ruangan|jendela/i);
  assert.match(message, /manual/);
});

test('geolocation: tidak didukung dan konteks tidak aman dibedakan', async () => {
  await assert.rejects(
    getCurrentPosition({ geolocation: null, now: () => NOW }),
    (error) => error.code === 'unsupported'
  );
  assert.match(gpsErrorMessage({ code: 'unsupported' }), /tidak mendukung/);
  assert.match(gpsErrorMessage({ code: 'unsupported' }), /manual/);

  await assert.rejects(
    getCurrentPosition({
      geolocation: mockGeolocation([]),
      isSecureContext: false,
      now: () => NOW
    }),
    (error) => error.code === 'insecure'
  );
  assert.match(gpsErrorMessage({ code: 'insecure' }), /HTTPS/);
});

test('GPS tersimpan: waktu posisi, sumber, dan status cache tidak hilang', () => {
  const normalized = normalizeGpsLocation({
    name: 'Matawai',
    detail: 'Matawai, Kota Waingapu, Sumba Timur, Nusa Tenggara Timur',
    lat: -9.6545,
    lon: 120.2631,
    accuracy: 850,
    savedAt: new Date(NOW).toISOString(),
    positionAt: new Date(NOW - 60_000).toISOString(),
    positionSource: 'jaringan/Wi-Fi (perkiraan)',
    isCached: true,
    isGps: true
  });

  assert.equal(normalized.positionAt, new Date(NOW - 60_000).toISOString());
  assert.equal(normalized.positionSource, 'jaringan/Wi-Fi (perkiraan)');
  assert.equal(normalized.isCached, true);
  const summary = gpsPositionSummary(normalized);
  assert.match(summary, /akurasi ±850 m/);
  assert.match(summary, /sumber: jaringan\/Wi-Fi \(perkiraan\)/);
  assert.match(summary, /waktu posisi:.*19\.22 WITA/);
});

test('reverse geocode GPS: label kelurahan lengkap, bukan hanya kota', async () => {
  const originalFetch = globalThis.fetch;
  let requestedUrl = '';
  globalThis.fetch = async (url) => {
    requestedUrl = String(url);
    return {
      ok: true,
      json: async () => ({
        name: 'Matawai',
        display_name: 'Matawai, Kota Waingapu, Sumba Timur, Nusa Tenggara Timur, Indonesia',
        address: {
          suburb: 'Matawai',
          city: 'Waingapu',
          municipality: 'Kota Waingapu',
          county: 'Sumba Timur',
          state: 'Nusa Tenggara Timur'
        }
      })
    };
  };
  try {
    const place = await reverseGeocode(-9.65451, 120.26311);
    assert.match(requestedUrl, /addressdetails=1/);
    assert.equal(place.name, 'Matawai');
    assert.match(place.detail, /Matawai/);
    assert.match(place.detail, /Kota Waingapu/);
    assert.match(place.detail, /Sumba Timur/);
    assert.match(place.detail, /Nusa Tenggara Timur/);
    assert.equal(place.province, 'Nusa Tenggara Timur');
  } finally {
    globalThis.fetch = originalFetch;
  }
});
