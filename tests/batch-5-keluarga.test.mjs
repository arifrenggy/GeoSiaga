import assert from 'node:assert/strict';
import test from 'node:test';

import {
  GO_BAG_MAX_ITEMS,
  addGoBagItem,
  defaultGoBagItems,
  goBagProgress,
  loadGoBagItems,
  mergeDefaultGoBagItems,
  normalizeGoBagItems,
  removeGoBagItem,
  resetGoBagChecks,
  saveGoBagItems,
  toggleGoBagItem
} from '../src/utils/goBag.js';
import {
  FAMILY_CONTACTS_MAX,
  addFamilyContact,
  buildLocationShareText,
  buildWhatsAppShareUrl,
  formatPhoneDisplay,
  gpsAgeMinutes,
  loadFamilyContacts,
  normalizeFamilyContacts,
  normalizePhoneNumber,
  removeFamilyContact,
  saveFamilyContacts
} from '../src/utils/familyContacts.js';
import {
  FACILITIES_CACHE_TTL_MS,
  buildOverpassQuery,
  facilitiesCacheKey,
  fetchNearbyFacilities,
  formatDistanceKm,
  groupFacilitiesByCategory,
  haversineKm,
  loadFacilitiesCache,
  normalizeFacilitiesCenter,
  parseOverpassFacilities,
  saveFacilitiesCache
} from '../src/utils/facilities.js';
import { createFacilitiesHandler, resolveOverpassUrl } from '../api/facilities.js';
import { rateLimitClassForPath } from '../server/rateLimit.mjs';
import { buildPrecacheUrls } from '../src/utils/precacheManifest.js';

function memoryStorage() {
  const data = new Map();
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: (key) => data.delete(key)
  };
}

const JAKARTA = { name: 'Jakarta Pusat', province: 'DKI Jakarta', lat: -6.1805, lon: 106.8284, isGps: false };
const GPS_JAKARTA = {
  name: 'Menteng',
  lat: -6.195123,
  lon: 106.830456,
  accuracy: 12,
  savedAt: '2026-12-13T12:00:00.000Z',
  isGps: true
};

// --- 8. Checklist tas siaga -------------------------------------------------

test('tas siaga: daftar bawaan memuat kebutuhan pokok dan belum tercentang', () => {
  const items = defaultGoBagItems();
  const labels = items.map((item) => item.label.toLowerCase()).join(' | ');
  for (const kata of ['air minum', 'makanan', 'obat', 'dokumen', 'senter', 'powerbank', 'pakaian', 'uang tunai', 'peluit', 'masker']) {
    assert.match(labels, new RegExp(kata), `bawaan memuat ${kata}`);
  }
  assert.ok(items.every((item) => item.checked === false && item.custom === false));
  assert.equal(new Set(items.map((item) => item.id)).size, items.length, 'id unik');
  assert.deepEqual(goBagProgress(items), { checked: 0, total: items.length, percent: 0 });
});

test('tas siaga: tambah item sendiri, centang, progres, hapus, reset centang', () => {
  let items = defaultGoBagItems();
  const added = addGoBagItem(items, '  Susu   formula  ', { id: 'susu' });
  assert.equal(added.ok, true);
  assert.equal(added.item.label, 'Susu formula', 'spasi berlebih dirapikan');
  assert.equal(added.item.custom, true);
  items = added.items;

  items = toggleGoBagItem(items, 'air-minum');
  items = toggleGoBagItem(items, 'susu');
  const progress = goBagProgress(items);
  assert.equal(progress.checked, 2);
  assert.equal(progress.percent, Math.round((2 / progress.total) * 100));

  // Centang lagi = lepas centang.
  items = toggleGoBagItem(items, 'susu');
  assert.equal(goBagProgress(items).checked, 1);

  // Reset centang mempertahankan semua item.
  const totalSebelum = items.length;
  items = resetGoBagChecks(items);
  assert.equal(items.length, totalSebelum);
  assert.equal(goBagProgress(items).checked, 0);
  assert.ok(items.some((item) => item.id === 'susu'), 'item sendiri tidak ikut terhapus reset');

  items = removeGoBagItem(items, 'susu');
  assert.ok(!items.some((item) => item.id === 'susu'));
  items = removeGoBagItem(items, 'peluit');
  assert.ok(!items.some((item) => item.id === 'peluit'), 'item bawaan bisa dihapus');
});

test('tas siaga: validasi tambah item jujur (kosong, duplikat, panjang, penuh)', () => {
  const items = defaultGoBagItems();
  assert.equal(addGoBagItem(items, '   ').reason, 'empty');
  assert.equal(addGoBagItem(items, 'peluit').reason, 'duplicate', 'duplikat tidak peka huruf');
  assert.equal(addGoBagItem(items, 'x'.repeat(81)).reason, 'too-long');
  const penuh = Array.from({ length: GO_BAG_MAX_ITEMS }, (_, i) => ({
    id: `i-${i}`,
    label: `Item ${i}`,
    custom: true,
    checked: false
  }));
  assert.equal(addGoBagItem(penuh, 'Item baru').reason, 'full');
  for (const hasil of [addGoBagItem(items, ''), addGoBagItem(items, 'Peluit')]) {
    assert.equal(hasil.ok, false);
    assert.ok(hasil.message.length > 0, 'ada pesan yang bisa ditampilkan');
    assert.equal(hasil.items.length, items.length, 'daftar tidak berubah saat ditolak');
  }
});

test('tas siaga: persisten lokal, daftar kosong dihormati, simpanan rusak -> bawaan', () => {
  const storage = memoryStorage();
  assert.deepEqual(loadGoBagItems(storage), defaultGoBagItems(), 'belum pernah menyimpan -> bawaan');

  let items = toggleGoBagItem(defaultGoBagItems(), 'masker');
  items = addGoBagItem(items, 'Baterai AA', { id: 'baterai' }).items;
  saveGoBagItems(items, storage);
  assert.deepEqual(loadGoBagItems(storage), items, 'centang + item sendiri bertahan');

  // Pengguna menghapus semua item: keputusan itu tidak dibatalkan diam-diam.
  saveGoBagItems([], storage);
  assert.deepEqual(loadGoBagItems(storage), []);
  assert.deepEqual(goBagProgress([]), { checked: 0, total: 0, percent: 0 });

  storage.setItem('geosiaga_go_bag_checklist', '{json rusak');
  assert.deepEqual(loadGoBagItems(storage), defaultGoBagItems());
  assert.equal(normalizeGoBagItems('bukan daftar'), null);
  assert.deepEqual(normalizeGoBagItems([]), []);
});

test('tas siaga: pulihkan bawaan tanpa menghapus item sendiri/centang', () => {
  let items = removeGoBagItem(defaultGoBagItems(), 'peluit');
  items = toggleGoBagItem(items, 'air-minum');
  items = addGoBagItem(items, 'Mainan anak', { id: 'mainan' }).items;

  const merged = mergeDefaultGoBagItems(items);
  assert.ok(merged.some((item) => item.id === 'peluit' && item.checked === false));
  assert.ok(merged.some((item) => item.id === 'mainan'), 'item sendiri dipertahankan');
  assert.equal(merged.find((item) => item.id === 'air-minum').checked, true, 'centang lama utuh');
  // Pulihkan dua kali tidak menggandakan.
  assert.equal(mergeDefaultGoBagItems(merged).length, merged.length);
});

// --- 9. Kontak keluarga + WhatsApp ------------------------------------------

test('nomor WA: normalisasi Indonesia 08.. -> 62.. dalam segala format', () => {
  for (const raw of [
    '0812-3456-7890',
    '0812 3456 7890',
    '(0812) 3456.7890',
    '+62 812-3456-7890',
    '6281234567890',
    '0062 812 3456 7890',
    '81234567890'
  ]) {
    const hasil = normalizePhoneNumber(raw);
    assert.equal(hasil.ok, true, raw);
    assert.equal(hasil.digits, '6281234567890', raw);
    assert.equal(hasil.likelyMobile, true, raw);
  }
  assert.equal(formatPhoneDisplay('6281234567890'), '+62 812-3456-7890');
  // Nomor internasional lain diterima (keluarga di luar negeri).
  assert.equal(normalizePhoneNumber('+65 9123 4567').digits, '6591234567');
  // Nomor rumah diterima longgar tetapi ditandai bukan seluler.
  const rumah = normalizePhoneNumber('021-5551234');
  assert.equal(rumah.ok, true);
  assert.equal(rumah.digits, '62215551234');
  assert.equal(rumah.likelyMobile, false);
});

test('nomor WA: nomor tidak masuk akal ditolak dengan pesan jujur', () => {
  for (const raw of ['', '   ', '112', '0812', '0812-3456-7890-12345', 'halo', '12345', '+62']) {
    const hasil = normalizePhoneNumber(raw);
    assert.equal(hasil.ok, false, JSON.stringify(raw));
    assert.ok(hasil.message.length > 0);
  }
  assert.match(normalizePhoneNumber('112').message, /112|panjang/i);
});

test('kontak keluarga: tambah, duplikat ditolak, hapus, persisten lokal', () => {
  const storage = memoryStorage();
  let hasil = addFamilyContact([], { name: 'Ibu', phone: '0812-3456-7890' }, { id: 'ibu' });
  assert.equal(hasil.ok, true);
  assert.deepEqual(hasil.contact, { id: 'ibu', name: 'Ibu', phone: '6281234567890' });

  const duplikat = addFamilyContact(hasil.contacts, { name: 'Mama', phone: '+6281234567890' });
  assert.equal(duplikat.ok, false);
  assert.match(duplikat.message, /Ibu/, 'menyebut kontak yang sudah ada');

  assert.equal(addFamilyContact([], { name: '', phone: '081234567890' }).ok, false);
  assert.equal(addFamilyContact([], { name: 'Ayah', phone: '112' }).ok, false);

  hasil = addFamilyContact(hasil.contacts, { name: 'Ayah', phone: '0857 1111 2222' }, { id: 'ayah' });
  saveFamilyContacts(hasil.contacts, storage);
  assert.deepEqual(loadFamilyContacts(storage), hasil.contacts);

  const tersisa = removeFamilyContact(hasil.contacts, 'ibu');
  assert.deepEqual(tersisa.map((c) => c.id), ['ayah']);

  // Simpanan rusak / nomor invalid di simpanan dibersihkan, bukan ditampilkan.
  assert.deepEqual(normalizeFamilyContacts('rusak'), []);
  assert.deepEqual(
    normalizeFamilyContacts([{ name: 'X', phone: '112' }, { name: 'Y', phone: '081234567890' }]).map((c) => c.name),
    ['Y']
  );
  const penuh = Array.from({ length: FAMILY_CONTACTS_MAX }, (_, i) => ({
    id: `k-${i}`,
    name: `Kontak ${i}`,
    phone: `6281200000${String(i).padStart(2, '0')}`
  }));
  assert.equal(addFamilyContact(penuh, { name: 'Baru', phone: '081299988877' }).reason, 'full');
});

test('teks WA: GPS tersimpan -> koordinat + tautan peta + waktu simpan', () => {
  const text = buildLocationShareText({ gpsLocation: GPS_JAKARTA, city: JAKARTA });
  assert.match(text, /-6\.195123, 106\.830456/);
  assert.match(text, /https:\/\/www\.openstreetmap\.org\/\?mlat=-6\.195123&mlon=106\.830456/);
  assert.match(text, /akurasi GPS: ±12 meter/);
  assert.match(text, /tersimpan pada/, 'penerima tahu titik GPS dari kapan');
  assert.equal(gpsAgeMinutes(GPS_JAKARTA, Date.parse('2026-12-13T14:30:00.000Z')), 150);
  assert.equal(gpsAgeMinutes({}), null);
});

test('teks WA: tanpa GPS -> kota terpilih, ditegaskan bukan titik persis', () => {
  const text = buildLocationShareText({ gpsLocation: null, city: JAKARTA });
  assert.match(text, /Jakarta Pusat, DKI Jakarta/);
  assert.match(text, /bukan titik GPS persis/);
  assert.match(text, /Peta perkiraan area:/);
  assert.doesNotMatch(text, /Koordinat GPS/);

  const kosong = buildLocationShareText({});
  assert.match(kosong, /belum tersedia/, 'tanpa lokasi apa pun tidak mengarang titik');
});

test('tautan WA: ke kontak terpilih atau umum, teks ter-encode, nomor salah -> null', () => {
  const text = 'Halo, lokasi saya: -6.195123, 106.830456 & aman';
  assert.equal(
    buildWhatsAppShareUrl({ phone: '0812-3456-7890', text }),
    `https://wa.me/6281234567890?text=${encodeURIComponent(text)}`
  );
  assert.equal(
    buildWhatsAppShareUrl({ text }),
    `https://wa.me/?text=${encodeURIComponent(text)}`
  );
  assert.equal(buildWhatsAppShareUrl({ phone: '112', text }), null);
});

// --- 10. Fasilitas terdekat --------------------------------------------------

const OVERPASS_SAMPLE = {
  elements: [
    {
      type: 'node',
      id: 1,
      lat: -6.175,
      lon: 106.83,
      tags: { amenity: 'hospital', name: 'RS Contoh', phone: '+62 21 5551234', 'addr:street': 'Jl. Merdeka', 'addr:city': 'Jakarta Pusat' }
    },
    {
      // Fasilitas yang sama sebagai bangunan: harus tergabung, bukan ganda.
      type: 'way',
      id: 2,
      center: { lat: -6.1752, lon: 106.8301 },
      tags: { amenity: 'hospital', healthcare: 'hospital', name: 'RS Contoh' }
    },
    {
      type: 'way',
      id: 3,
      center: { lat: -6.19, lon: 106.84 },
      tags: { amenity: 'fire_station', name: 'Pos Damkar Contoh' }
    },
    {
      type: 'node',
      id: 4,
      lat: -6.2,
      lon: 106.82,
      tags: { amenity: 'police' }
    },
    {
      type: 'node',
      id: 5,
      lat: -6.181,
      lon: 106.829,
      tags: { emergency: 'assembly_point', name: 'Titik Kumpul Lapangan Contoh' }
    },
    // Bukan kategori fasilitas: dilewati.
    { type: 'node', id: 6, lat: -6.18, lon: 106.828, tags: { amenity: 'cafe', name: 'Kafe' } },
    // Tanpa koordinat: dilewati.
    { type: 'way', id: 7, tags: { amenity: 'hospital', name: 'RS Tanpa Koordinat' } }
  ]
};

test('fasilitas: query Overpass gabungan, radius tetap, koordinat dibulatkan', () => {
  const query = buildOverpassQuery(-6.18054, 106.82844);
  assert.match(query, /\[out:json\]\[timeout:6\]/, 'timeout query di bawah batas fetch server');
  assert.match(query, /nwr\["amenity"="hospital"\]\(around:10000,-6\.181,106\.828\)/);
  assert.match(query, /"healthcare"="hospital"/);
  assert.match(query, /"amenity"="fire_station"/);
  assert.match(query, /"amenity"="police"/);
  assert.match(query, /"emergency"~"\^\(assembly_point\|disaster_response\)\$"/);
  assert.match(query, /out center tags 200;/);
  // Di luar Indonesia / koordinat rusak: tidak ada query.
  assert.equal(buildOverpassQuery(35.68, 139.69), null);
  assert.equal(buildOverpassQuery('bukan', 'angka'), null);
  assert.equal(buildOverpassQuery(-6.18, 106.82, 999999), null, 'radius raksasa ditolak');
  assert.deepEqual(normalizeFacilitiesCenter(-6.18054, 106.82844), { lat: -6.181, lon: 106.828 });
});

test('fasilitas: parsing Overpass, jarak, urutan, dedupe, nama kosong jujur', () => {
  const facilities = parseOverpassFacilities(OVERPASS_SAMPLE, JAKARTA);
  assert.equal(facilities.length, 4, 'kafe/tanpa koordinat dilewati, RS ganda tergabung');

  const jarak = facilities.map((f) => f.distanceKm);
  assert.deepEqual(jarak, [...jarak].sort((a, b) => a - b), 'terurut terdekat dulu');

  const rs = facilities.find((f) => f.category === 'hospital');
  assert.equal(rs.name, 'RS Contoh');
  assert.equal(rs.phone, '+62 21 5551234');
  assert.match(rs.address, /Jl\. Merdeka/);
  // Yang dipertahankan catatan terdekat (bangunan), telepon dari node
  // gandanya ikut tergabung.
  assert.match(rs.mapUrl, /^https:\/\/www\.openstreetmap\.org\/(node|way)\/\d+$/);

  const polisi = facilities.find((f) => f.category === 'police');
  assert.equal(polisi.hasName, false);
  assert.match(polisi.name, /tanpa nama di OpenStreetMap/);

  const groups = groupFacilitiesByCategory(facilities);
  assert.deepEqual(groups.map((g) => g.category), ['hospital', 'fire_station', 'police', 'emergency']);
  // Tanpa tag emergency di hasil, kategori evakuasi tidak dikarang.
  const tanpaEvakuasi = parseOverpassFacilities(
    { elements: OVERPASS_SAMPLE.elements.filter((e) => e.id !== 5) },
    JAKARTA
  );
  assert.ok(!groupFacilitiesByCategory(tanpaEvakuasi).some((g) => g.category === 'emergency'));

  assert.deepEqual(parseOverpassFacilities({ elements: [] }, JAKARTA), [], 'kosong yang sah = []');
  assert.equal(parseOverpassFacilities(null, JAKARTA), null);
  assert.equal(parseOverpassFacilities({}, JAKARTA), null);
});

test('fasilitas: jarak haversine dan format Indonesia', () => {
  assert.ok(Math.abs(haversineKm(-6.18, 106.828, -6.18, 106.828)) < 0.001);
  const satuDerajat = haversineKm(0, 100, 1, 100);
  assert.ok(satuDerajat > 110 && satuDerajat < 112, `1 derajat lintang ~111 km, dapat ${satuDerajat}`);
  assert.equal(haversineKm('x', 0, 0, 0), Infinity);
  assert.equal(formatDistanceKm(0.35), '350 m');
  assert.equal(formatDistanceKm(2.44), '2,4 km');
  assert.equal(formatDistanceKm(Infinity), null);
});

test('fasilitas: cache lokal per titik bulat + TTL, basi tetap berlabel', () => {
  const storage = memoryStorage();
  const fetchedAt = '2026-12-13T12:00:00.000Z';
  const entry = {
    center: { lat: -6.181, lon: 106.828 },
    radiusM: 10000,
    fetchedAt,
    stale: false,
    facilities: parseOverpassFacilities(OVERPASS_SAMPLE, JAKARTA)
  };
  saveFacilitiesCache(entry, { storage });

  // Titik yang sama setelah pembulatan menemukan cache yang sama.
  assert.equal(facilitiesCacheKey(-6.18054, 106.82844), '-6.181,106.828');
  const segar = loadFacilitiesCache(-6.18054, 106.82844, {
    storage,
    now: Date.parse(fetchedAt) + 60 * 1000
  });
  assert.equal(segar.fresh, true);
  assert.equal(segar.entry.facilities.length, 4);
  assert.equal(segar.entry.fetchedAt, fetchedAt);

  const basi = loadFacilitiesCache(-6.181, 106.828, {
    storage,
    now: Date.parse(fetchedAt) + FACILITIES_CACHE_TTL_MS + 1000
  });
  assert.equal(basi.fresh, false, 'lewat TTL tidak disajikan segar');
  assert.ok(basi.entry, 'entri basi tetap tersedia untuk ditampilkan berlabel');

  assert.equal(loadFacilitiesCache(-5.147, 119.432, { storage }), null, 'titik lain tidak ada cache');
  storage.setItem('geosiaga_nearby_facilities_cache', '{rusak');
  assert.equal(loadFacilitiesCache(-6.181, 106.828, { storage }), null);
});

test('fasilitas: klien hanya mengirim koordinat bulat ke proxy GeoSiaga', async () => {
  const urls = [];
  const fetchImpl = async (url) => {
    urls.push(url);
    return {
      ok: true,
      status: 200,
      json: async () => ({
        available: true,
        source: 'OpenStreetMap (via Overpass API)',
        fetchedAt: '2026-12-13T12:00:00.000Z',
        center: { lat: -6.181, lon: 106.828 },
        radiusM: 10000,
        stale: false,
        cached: false,
        facilities: parseOverpassFacilities(OVERPASS_SAMPLE, JAKARTA),
        note: 'catatan'
      })
    };
  };
  const hasil = await fetchNearbyFacilities(-6.18054, 106.82844, { fetchImpl });
  assert.deepEqual(urls, ['/api/facilities?lat=-6.181&lon=106.828'], 'presisi penuh tidak dikirim');
  assert.equal(hasil.facilities.length, 4);
  assert.equal(hasil.source, 'OpenStreetMap (via Overpass API)');

  // Di luar Indonesia: ditolak sebelum jaringan disentuh.
  await assert.rejects(
    fetchNearbyFacilities(35.68, 139.69, { fetchImpl }),
    /di luar wilayah Indonesia/
  );
  assert.equal(urls.length, 1);
});

test('fasilitas: kegagalan klien jujur (429, jaringan, timeout)', async () => {
  await assert.rejects(
    fetchNearbyFacilities(-6.181, 106.828, {
      fetchImpl: async () => ({ ok: false, status: 429, json: async () => ({ available: false }) })
    }),
    /Terlalu banyak permintaan/
  );
  await assert.rejects(
    fetchNearbyFacilities(-6.181, 106.828, {
      fetchImpl: async () => {
        throw new Error('offline');
      }
    }),
    /bukan berarti tidak ada fasilitas/
  );
  await assert.rejects(
    fetchNearbyFacilities(-6.181, 106.828, {
      fetchImpl: async () => {
        const err = new Error('timeout');
        err.name = 'TimeoutError';
        throw err;
      }
    }),
    /timeout/
  );
});

// --- Proxy server /api/facilities --------------------------------------------

function overpassOkResponse(payload = OVERPASS_SAMPLE) {
  return { ok: true, status: 200, json: async () => payload };
}

test('proxy fasilitas: sukses, cache server, query templat tetap', async () => {
  const calls = [];
  const handler = createFacilitiesHandler({
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return overpassOkResponse();
    },
    now: () => Date.parse('2026-12-13T12:00:00.000Z')
  });

  const res = await handler(new Request('http://localhost/api/facilities?lat=-6.18054&lon=106.82844'));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.available, true);
  assert.equal(body.source, 'OpenStreetMap (via Overpass API)');
  assert.equal(body.fetchedAt, '2026-12-13T12:00:00.000Z');
  assert.deepEqual(body.center, { lat: -6.181, lon: 106.828 }, 'server membulatkan ulang');
  assert.equal(body.facilities.length, 4);
  assert.match(body.note, /bukan berarti tidak ada fasilitas/);

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://overpass-api.de/api/interpreter');
  assert.match(calls[0].options.headers['User-Agent'], /GeoSiaga/);
  const sentQuery = decodeURIComponent(calls[0].options.body.replace(/^data=/, ''));
  assert.match(sentQuery, /around:10000,-6\.181,106\.828/);
  assert.doesNotMatch(sentQuery, /-6\.18054/, 'koordinat presisi penuh tidak diteruskan');

  // Permintaan kedua titik sama: dari cache server, Overpass tidak dipanggil lagi.
  const res2 = await handler(new Request('http://localhost/api/facilities?lat=-6.181&lon=106.828'));
  const body2 = await res2.json();
  assert.equal(body2.cached, true);
  assert.equal(calls.length, 1);
});

test('proxy fasilitas: koordinat invalid/luar Indonesia ditolak tanpa ke Overpass', async () => {
  let calls = 0;
  const handler = createFacilitiesHandler({
    fetchImpl: async () => {
      calls += 1;
      return overpassOkResponse();
    }
  });
  for (const url of [
    'http://localhost/api/facilities',
    'http://localhost/api/facilities?lat=abc&lon=106.8',
    'http://localhost/api/facilities?lat=35.68&lon=139.69'
  ]) {
    const res = await handler(new Request(url));
    assert.equal(res.status, 400, url);
    assert.equal((await res.json()).available, false);
  }
  assert.equal(calls, 0);
  const post = await handler(new Request('http://localhost/api/facilities?lat=-6.18&lon=106.82', { method: 'POST' }));
  assert.equal(post.status, 405);
});

test('proxy fasilitas: Overpass gagal/429/timeout -> error jujur, bukan daftar kosong', async () => {
  const kasus = [
    {
      fetchImpl: async () => ({ ok: false, status: 429, json: async () => ({}) }),
      status: 503,
      pola: /rate limit/
    },
    {
      fetchImpl: async () => ({ ok: false, status: 504, json: async () => ({}) }),
      status: 502,
      pola: /bukan berarti tidak ada fasilitas/
    },
    {
      fetchImpl: async () => {
        const err = new Error('timeout');
        err.name = 'TimeoutError';
        throw err;
      },
      status: 504,
      pola: /timeout/
    },
    {
      fetchImpl: async () => overpassOkResponse({ remark: 'runtime error: Query timed out', elements: [] }),
      status: 504,
      pola: /timeout/
    }
  ];
  for (const { fetchImpl, status, pola } of kasus) {
    const handler = createFacilitiesHandler({ fetchImpl });
    const res = await handler(new Request('http://localhost/api/facilities?lat=-6.181&lon=106.828'));
    assert.equal(res.status, status);
    const body = await res.json();
    assert.equal(body.available, false);
    assert.match(body.error, pola);
    assert.equal(body.facilities, undefined, 'kegagalan tidak menyamar jadi hasil kosong');
  }

  // Hasil kosong yang sah tetap 200 dengan daftar kosong + catatan jujur.
  const handler = createFacilitiesHandler({
    fetchImpl: async () => overpassOkResponse({ elements: [] })
  });
  const res = await handler(new Request('http://localhost/api/facilities?lat=-6.181&lon=106.828'));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body.facilities, []);
  assert.match(body.note, /bukan berarti tidak ada fasilitas/);
});

test('proxy fasilitas: cache lama disajikan berlabel stale saat Overpass mati', async () => {
  let nowMs = Date.parse('2026-12-13T12:00:00.000Z');
  let overpassHidup = true;
  const handler = createFacilitiesHandler({
    fetchImpl: async () => {
      if (!overpassHidup) throw new Error('mati');
      return overpassOkResponse();
    },
    now: () => nowMs
  });
  const url = 'http://localhost/api/facilities?lat=-6.181&lon=106.828';
  const segar = await (await handler(new Request(url))).json();
  assert.equal(segar.stale, false);

  nowMs += FACILITIES_CACHE_TTL_MS + 60 * 1000;
  overpassHidup = false;
  const res = await handler(new Request(url));
  assert.equal(res.status, 200);
  const basi = await res.json();
  assert.equal(basi.stale, true, 'cache lama tidak disajikan sebagai segar');
  assert.equal(basi.fetchedAt, segar.fetchedAt, 'waktu ambil asli dipertahankan');
  assert.match(basi.note, /hasil tersimpan/);
});

test('proxy fasilitas: URL Overpass env divalidasi, rate-limit khusus terpasang', () => {
  assert.equal(resolveOverpassUrl('https://overpass.example/api'), 'https://overpass.example/api');
  assert.equal(resolveOverpassUrl('http://tidak-aman.example/api'), 'https://overpass-api.de/api/interpreter');
  assert.equal(resolveOverpassUrl('bukan url'), 'https://overpass-api.de/api/interpreter');
  assert.equal(resolveOverpassUrl(undefined), 'https://overpass-api.de/api/interpreter');
  assert.equal(rateLimitClassForPath('/api/facilities'), 'facilities');
});

test('precache: chunk kesiapsiagaan keluarga ikut precache offline', () => {
  const urls = buildPrecacheUrls([
    'assets/index-AbC123.js',
    'assets/FamilyPreparednessModal-XyZ789.js',
    'assets/EmergencyGuideModal-QwE456.js'
  ]);
  assert.ok(urls.includes('/assets/FamilyPreparednessModal-XyZ789.js'));
  assert.ok(urls.includes('/assets/EmergencyGuideModal-QwE456.js'));
  assert.ok(!urls.some((url) => url.startsWith('/api/')), 'respons API tidak di-precache');
});

test('proxy fasilitas: server utama 502 -> cermin publik dicoba berurutan', async () => {
  const urls = [];
  const handler = createFacilitiesHandler({
    fetchImpl: async (url) => {
      urls.push(url);
      if (url.includes('overpass-api.de')) return { ok: false, status: 502, json: async () => ({}) };
      return overpassOkResponse();
    }
  });
  const res = await handler(new Request('http://localhost/api/facilities?lat=-5.148&lon=119.433'));
  assert.equal(res.status, 200);
  assert.equal((await res.json()).available, true);
  assert.deepEqual(urls, [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.openstreetmap.fr/api/interpreter'
  ]);
});
