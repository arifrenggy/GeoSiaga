import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createFacilitiesHandler,
  localPackEntry,
  OVERPASS_ATTEMPT_TIMEOUT_MS,
  OVERPASS_MIRROR_URLS,
  OVERPASS_TOTAL_BUDGET_MS
} from '../api/facilities.js';
import { buildOverpassQuery } from '../src/utils/facilities.js';

const MATAWAI = 'http://localhost/api/facilities?lat=-9.655&lon=120.263';
const okJson = (payload) => ({
  ok: true,
  status: 200,
  text: async () => JSON.stringify(payload)
});
const SAMPLE = {
  elements: [
    {
      type: 'way',
      id: 189632850,
      center: { lat: -9.6663, lon: 120.2464 },
      tags: { amenity: 'hospital', name: 'RSUD Umbu Rara Meha' }
    }
  ]
};
const silentLogger = { warn() {} };

test('fasilitas: anggaran timeout total di bawah batas klien 30 detik', () => {
  assert.ok(OVERPASS_TOTAL_BUDGET_MS < 30000);
  assert.ok(OVERPASS_ATTEMPT_TIMEOUT_MS <= OVERPASS_TOTAL_BUDGET_MS);
  const query = buildOverpassQuery(-9.655, 120.263, 10000, 7);
  assert.match(query, /\[timeout:7\]/);
});

test('fasilitas: cermin membalas 200 HTML error -> lanjut ke cermin berikutnya', async () => {
  const urls = [];
  const logs = [];
  const handler = createFacilitiesHandler({
    logger: { warn: (line) => logs.push(line) },
    fetchImpl: async (url) => {
      urls.push(url);
      if (url.includes('overpass-api.de')) {
        return { ok: false, status: 502, text: async () => '# 502 Gateway Timeout' };
      }
      if (url.includes('openstreetmap.fr')) {
        return { ok: true, status: 200, text: async () => '<html>Error runtime</html>' };
      }
      return okJson(SAMPLE);
    }
  });
  const res = await handler(new Request(MATAWAI));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.facilities[0].name, 'RSUD Umbu Rara Meha');
  assert.equal(urls.length, 3);
  assert.ok(logs.some((l) => l.includes('host=overpass.openstreetmap.fr') && l.includes('hasil=non-json')));
  assert.ok(!logs.join(' ').includes('120.263'), 'koordinat pengguna tidak dicatat di log');
});

test('fasilitas: semua cermin gagal di Waingapu -> paket lokal berlabel jujur', async () => {
  const handler = createFacilitiesHandler({
    logger: silentLogger,
    fetchImpl: async () => {
      throw new Error('jaringan mati');
    }
  });
  const res = await handler(new Request(MATAWAI));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.localFallback, true);
  assert.equal(body.stale, true);
  assert.match(body.source, /paket lokal/);
  assert.match(body.note, /paket data lokal wilayah Waingapu/);
  assert.ok(body.facilities.some((f) => f.name === 'RSUD Umbu Rara Meha'));
  assert.ok(body.facilities.every((f) => f.distanceKm <= 10));
});

test('fasilitas: semua cermin gagal di luar wilayah paket -> error jujur, bukan kosong', async () => {
  const handler = createFacilitiesHandler({
    logger: silentLogger,
    fetchImpl: async () => ({ ok: false, status: 502, text: async () => 'penuh' })
  });
  const res = await handler(new Request('http://localhost/api/facilities?lat=-6.181&lon=106.828'));
  assert.equal(res.status, 502);
  const body = await res.json();
  assert.equal(body.available, false);
  assert.equal(body.facilities, undefined);
});

test('fasilitas: 429 tidak ditembak ulang ke endpoint sama, pesan rate limit jujur', async () => {
  const urls = [];
  const handler = createFacilitiesHandler({
    logger: silentLogger,
    fetchImpl: async (url) => {
      urls.push(url);
      return { ok: false, status: 429, text: async () => 'rate limited' };
    }
  });
  const res = await handler(new Request('http://localhost/api/facilities?lat=-6.181&lon=106.828'));
  assert.equal(res.status, 503);
  assert.match((await res.json()).error, /rate limit/);
  assert.equal(new Set(urls).size, urls.length, 'tidak ada endpoint yang dicoba dua kali');
});

test('fasilitas: paket lokal hanya untuk titik dekat Waingapu', () => {
  assert.ok(localPackEntry({ lat: -9.655, lon: 120.263 }));
  assert.equal(localPackEntry({ lat: -6.181, lon: 106.828 }), null);
  assert.ok(OVERPASS_MIRROR_URLS[0].includes('openstreetmap.fr'));
});
