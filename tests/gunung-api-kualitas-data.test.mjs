import assert from 'node:assert/strict';
import test from 'node:test';

import { SEMUA_GUNUNG_API } from '../src/utils/volcanoes.js';
import { calculateDistance } from '../src/utils/geo.js';
import { getNearbyVolcanoes, refreshVolcanoStatuses } from '../src/services/volcano.js';

// Normalisasi sama seperti pencocokan MAGMA di services/volcano.js:
// buang awalan "Gunung", tanda hubung jadi spasi, huruf kecil.
function normalisasi(nama) {
  return String(nama || '')
    .toLowerCase()
    .replace(/^gunung\s+/, '')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

test('gunung api: tidak ada duplikat nama ternormalisasi, alias, atau id', () => {
  const terlihat = new Map();
  for (const v of SEMUA_GUNUNG_API) {
    for (const nama of [v.name, ...(v.aliases || [])]) {
      const kunci = normalisasi(nama);
      assert.ok(kunci, `nama kosong pada ${v.id}`);
      assert.ok(
        !terlihat.has(kunci),
        `nama/alias duplikat "${nama}" (${v.id}) bentrok dengan ${terlihat.get(kunci)}`
      );
      terlihat.set(kunci, v.id);
    }
  }
  const ids = SEMUA_GUNUNG_API.map((v) => v.id);
  assert.equal(new Set(ids).size, ids.length, 'id gunung api duplikat');
});

test('gunung api: tidak ada duplikat koordinat (pasangan < 1 km)', () => {
  // Pasangan sah terdekat adalah Lewotobi Laki-laki/Perempuan (~2 km) dan
  // Hobal/Ile Werung (~2 km); duplikat lama berjarak 0,08-0,21 km.
  for (let i = 0; i < SEMUA_GUNUNG_API.length; i += 1) {
    for (let j = i + 1; j < SEMUA_GUNUNG_API.length; j += 1) {
      const a = SEMUA_GUNUNG_API[i];
      const b = SEMUA_GUNUNG_API[j];
      const jarak = calculateDistance(a.lat, a.lon, b.lat, b.lon);
      assert.ok(
        jarak >= 1,
        `koordinat nyaris sama: ${a.name} dan ${b.name} berjarak ${jarak} km`
      );
    }
  }
});

test('gunung api: deduplikasi Ile/Ili Lewotolok dan Lewotobi Laki/Laki-laki', () => {
  const nama = SEMUA_GUNUNG_API.map((v) => normalisasi(v.name));
  assert.equal(nama.filter((n) => n === 'ili lewotolok').length, 1);
  assert.ok(!nama.includes('ile lewotolok'), 'varian Ile Lewotolok harus jadi alias, bukan entri');
  assert.equal(nama.filter((n) => n === 'lewotobi laki laki').length, 1);
  assert.ok(!nama.includes('lewotobi laki'), 'varian Lewotobi Laki harus jadi alias, bukan entri');
  for (const v of SEMUA_GUNUNG_API) {
    assert.ok(!/^laki\b/i.test(v.province || ''), `provinsi rusak pada ${v.name}: ${v.province}`);
  }
  // 62 entri lama - 2 duplikat + 9 gunung MAGMA yang dilengkapi = 69 (jumlah MAGMA saat audit).
  assert.equal(SEMUA_GUNUNG_API.length, 69);
});

test('gunung api: 9 gunung MAGMA yang dilengkapi punya koordinat valid (Smithsonian GVP)', () => {
  const diharapkan = {
    'bur ni telong': [4.769, 96.821],
    dieng: [-7.2, 109.879],
    hobal: [-8.5381, 123.5919],
    'ile werung': [-8.532, 123.573],
    inielika: [-8.73, 120.98],
    'kie besi': [0.32, 127.4],
    lamongan: [-7.981, 113.341],
    lereboleng: [-8.365, 122.833],
    'peut sague': [4.903, 96.289],
  };
  for (const [nama, [lat, lon]] of Object.entries(diharapkan)) {
    const v = SEMUA_GUNUNG_API.find((g) => normalisasi(g.name) === nama);
    assert.ok(v, `gunung ${nama} belum ada di daftar lokal`);
    assert.equal(v.lat, lat, `lat ${nama}`);
    assert.equal(v.lon, lon, `lon ${nama}`);
    assert.ok(Number.isFinite(v.lat) && v.lat >= -11 && v.lat <= 6.5, `lat ${nama} di luar Indonesia`);
    assert.ok(Number.isFinite(v.lon) && v.lon >= 95 && v.lon <= 141, `lon ${nama} di luar Indonesia`);
  }
  for (const v of SEMUA_GUNUNG_API) {
    assert.ok(Number.isFinite(v.lat) && Number.isFinite(v.lon), `koordinat tidak valid: ${v.name}`);
  }
});

test('gunung api: note statis tidak mengandung klaim status/radius/evakuasi lama', () => {
  const terlarang = /\b(level|awas|siaga|waspada|normal|steril|evakuasi|radius)\b/i;
  for (const v of SEMUA_GUNUNG_API) {
    if (!v.note) continue;
    assert.ok(!terlarang.test(v.note), `note basi pada ${v.name}: "${v.note}"`);
    assert.match(v.note, /ikuti MAGMA PVMBG/, `note ${v.name} harus mengarahkan ke MAGMA terkini`);
  }
  // lastEruption tidak boleh berupa deskripsi aktivitas berjalan yang basi:
  // hanya tahun, atau arahan ke MAGMA.
  for (const v of SEMUA_GUNUNG_API) {
    if (!v.lastEruption) continue;
    assert.ok(
      /^\d{4}(\s\(.+\))?$/.test(v.lastEruption) || v.lastEruption === 'Lihat MAGMA PVMBG',
      `lastEruption basi pada ${v.name}: "${v.lastEruption}"`
    );
  }
});

test('gunung api: status live MAGMA cocok lewat nama resmi dan alias varian', async () => {
  const fetchAsli = globalThis.fetch;
  const statuses = {
    'Ile Lewotolok': 2,
    'Lewotobi Laki': 3,
    Iliwerung: 1,
    'Peuet Sague': 1,
    'Arjuno-Welirang': 2,
    'Bur Ni Telong': 2,
  };
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      available: true,
      stale: false,
      source: 'PVMBG / MAGMA Indonesia (ESDM)',
      fetchedAt: new Date().toISOString(),
      jalur: 'langsung',
      statuses,
      daftar: Object.entries(statuses).map(([nama, level]) => ({ nama, wilayah: 'Indonesia', level })),
    }),
  });
  try {
    const hasil = await refreshVolcanoStatuses(true);
    assert.equal(hasil.ok, true);
    const { allVolcanoes } = getNearbyVolcanoes(-8.5, 122.8);
    const level = (nama) => allVolcanoes.find((v) => normalisasi(v.name) === nama)?.statusLevel;
    assert.equal(level('ili lewotolok'), 2, 'alias Ile Lewotolok harus cocok');
    assert.equal(level('lewotobi laki laki'), 3, 'alias Lewotobi Laki harus cocok');
    assert.equal(level('ile werung'), 1, 'alias Iliwerung harus cocok');
    assert.equal(level('peut sague'), 1, 'alias Peuet Sague harus cocok');
    assert.equal(level('arjuno welirang'), 2, 'varian tanda hubung Arjuno-Welirang harus cocok');
    assert.equal(level('bur ni telong'), 2);
    // Nama varian dari MAGMA tidak boleh muncul lagi sebagai entri tanpa koordinat.
    const tanpaKoordinat = allVolcanoes.filter((v) => v.tanpaKoordinat).map((v) => v.name);
    assert.deepEqual(tanpaKoordinat, []);
  } finally {
    globalThis.fetch = fetchAsli;
  }
});
