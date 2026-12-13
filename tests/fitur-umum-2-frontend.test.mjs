import assert from 'node:assert/strict';
import test from 'node:test';

import {
  MAX_FAVORITE_LOCATIONS,
  NOTIFICATION_TYPE_KEYS,
  addFavoriteLocation,
  defaultNotificationPreferences,
  isFavoriteLocation,
  isQuietHoursActive,
  loadFavoriteLocations,
  loadNotificationPreferences,
  normalizeFavoriteLocations,
  normalizeNotificationPreferences,
  normalizeTime,
  pushRegistrationSignature,
  removeFavoriteLocation,
  saveFavoriteLocations,
  saveNotificationPreferences
} from '../src/utils/notificationPrefs.js';
import {
  fetchAlertHistory,
  getPushEndpoint,
  normalizeAlertHistory,
  registerDisasterPush,
  urlBase64ToUint8Array
} from '../src/utils/push.js';

const jakarta = { name: 'Jakarta Pusat', province: 'DKI Jakarta', lat: -6.1805, lon: 106.8284 };
const makassar = { name: 'Makassar', province: 'Sulawesi Selatan', lat: -5.1477, lon: 119.4327 };

function fakeStorage() {
  const data = new Map();
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value))
  };
}

test('preferensi default: semua jenis aktif, jam tenang nonaktif 22:00-06:00', () => {
  const prefs = defaultNotificationPreferences();
  assert.deepEqual(Object.keys(prefs.types).sort(), [...NOTIFICATION_TYPE_KEYS].sort());
  assert.ok(Object.values(prefs.types).every((value) => value === true));
  assert.deepEqual(prefs.quietHours, { enabled: false, start: '22:00', end: '06:00' });
  // Default dari input kosong/rusak sama persis.
  assert.deepEqual(normalizeNotificationPreferences(null), prefs);
  assert.deepEqual(normalizeNotificationPreferences('rusak'), prefs);
  assert.deepEqual(normalizeNotificationPreferences({}), prefs);
});

test('normalisasi preferensi: pilihan pengguna dipertahankan, sisanya default aman', () => {
  const prefs = normalizeNotificationPreferences({
    types: { gempa: false, hujan: 'ya', asing: false },
    quietHours: { enabled: true, start: '7:05', end: '25:99' }
  });
  assert.equal(prefs.types.gempa, false, 'jenis yang dimatikan tetap mati');
  assert.equal(prefs.types.hujan, true, 'nilai non-boolean tidak mematikan peringatan');
  assert.equal(prefs.types.tsunami, true);
  assert.equal('asing' in prefs.types, false, 'jenis tak dikenal dibuang');
  assert.deepEqual(prefs.quietHours, { enabled: true, start: '07:05', end: '06:00' });

  // enabled hanya true bila boolean true persis.
  assert.equal(
    normalizeNotificationPreferences({ quietHours: { enabled: 'true' } }).quietHours.enabled,
    false
  );
});

test('normalizeTime hanya menerima jam valid HH:MM', () => {
  assert.equal(normalizeTime('22:00', 'x'), '22:00');
  assert.equal(normalizeTime('0:00', 'x'), '00:00');
  assert.equal(normalizeTime('23:59', 'x'), '23:59');
  assert.equal(normalizeTime('24:00', 'x'), 'x');
  assert.equal(normalizeTime('12:60', 'x'), 'x');
  assert.equal(normalizeTime('siang', 'x'), 'x');
  assert.equal(normalizeTime(2200, 'x'), 'x');
  assert.equal(normalizeTime(undefined, 'x'), 'x');
});

test('jam tenang lokal: rentang malam melewati tengah malam', () => {
  const prefs = normalizeNotificationPreferences({
    quietHours: { enabled: true, start: '22:00', end: '06:00' }
  });
  const pukul = (jam, menit = 0) => new Date(2026, 11, 13, jam, menit);
  assert.equal(isQuietHoursActive(prefs, pukul(23, 30)), true);
  assert.equal(isQuietHoursActive(prefs, pukul(5, 59)), true);
  assert.equal(isQuietHoursActive(prefs, pukul(6, 0)), false);
  assert.equal(isQuietHoursActive(prefs, pukul(12, 0)), false);
  assert.equal(isQuietHoursActive(prefs, pukul(22, 0)), true);
  // Nonaktif / rentang kosong tidak pernah menahan.
  assert.equal(isQuietHoursActive(defaultNotificationPreferences(), pukul(23, 0)), false);
  assert.equal(
    isQuietHoursActive(
      normalizeNotificationPreferences({ quietHours: { enabled: true, start: '22:00', end: '22:00' } }),
      pukul(22, 0)
    ),
    false
  );
});

test('favorit: tambah, cegah duplikat, batas 5, hapus', () => {
  let result = addFavoriteLocation([], jakarta);
  assert.equal(result.added, true);
  assert.deepEqual(result.locations, [jakarta]);

  // Nama beda huruf besar/kecil di titik yang sama = duplikat.
  result = addFavoriteLocation(result.locations, { ...jakarta, name: 'jakarta pusat' });
  assert.equal(result.added, false);
  assert.equal(result.reason, 'duplicate');
  assert.equal(result.locations.length, 1);

  // Titik praktis sama walau nama beda (hasil GPS) = duplikat.
  result = addFavoriteLocation(result.locations, {
    name: 'Lokasi GPS',
    province: '',
    lat: jakarta.lat + 0.0001,
    lon: jakarta.lon
  });
  assert.equal(result.reason, 'duplicate');

  // Nama+provinsi sama walau koordinat bergeser = duplikat.
  result = addFavoriteLocation(result.locations, { ...jakarta, lat: -6.3, lon: 106.9 });
  assert.equal(result.reason, 'duplicate');

  // Lokasi invalid ditolak.
  assert.equal(addFavoriteLocation([], { name: '', lat: 0, lon: 0 }).reason, 'invalid');
  assert.equal(addFavoriteLocation([], { name: 'X', lat: 999, lon: 0 }).reason, 'invalid');
  assert.equal(addFavoriteLocation([], null).reason, 'invalid');

  // Batas maks 5.
  const lima = [jakarta, makassar,
    { name: 'Surabaya', province: 'Jawa Timur', lat: -7.25, lon: 112.75 },
    { name: 'Medan', province: 'Sumatera Utara', lat: 3.59, lon: 98.67 },
    { name: 'Jayapura', province: 'Papua', lat: -2.55, lon: 140.7 }];
  assert.equal(normalizeFavoriteLocations(lima).length, MAX_FAVORITE_LOCATIONS);
  const penuh = addFavoriteLocation(lima, { name: 'Denpasar', province: 'Bali', lat: -8.65, lon: 115.21 });
  assert.equal(penuh.added, false);
  assert.equal(penuh.reason, 'full');
  assert.equal(penuh.locations.length, MAX_FAVORITE_LOCATIONS);

  // Hapus & cek keanggotaan.
  assert.equal(isFavoriteLocation(lima, makassar), true);
  const tanpaMakassar = removeFavoriteLocation(lima, makassar);
  assert.equal(tanpaMakassar.length, 4);
  assert.equal(isFavoriteLocation(tanpaMakassar, makassar), false);
});

test('normalisasi daftar favorit membuang invalid/duplikat dan memotong ke 5', () => {
  const hasil = normalizeFavoriteLocations([
    jakarta,
    { ...jakarta },
    { name: 'Rusak', lat: 'x', lon: 0 },
    makassar,
    { name: 'Surabaya', province: 'Jawa Timur', lat: -7.25, lon: 112.75 },
    { name: 'Medan', province: 'Sumatera Utara', lat: 3.59, lon: 98.67 },
    { name: 'Jayapura', province: 'Papua', lat: -2.55, lon: 140.7 },
    { name: 'Denpasar', province: 'Bali', lat: -8.65, lon: 115.21 }
  ]);
  assert.equal(hasil.length, MAX_FAVORITE_LOCATIONS);
  assert.deepEqual(hasil.map((l) => l.name), ['Jakarta Pusat', 'Makassar', 'Surabaya', 'Medan', 'Jayapura']);
  assert.deepEqual(normalizeFavoriteLocations('bukan array'), []);
  assert.deepEqual(normalizeFavoriteLocations(undefined), []);
});

test('preferensi & favorit persisten lewat storage (round-trip ternormalisasi)', () => {
  const storage = fakeStorage();
  assert.deepEqual(loadNotificationPreferences(storage), defaultNotificationPreferences());
  assert.deepEqual(loadFavoriteLocations(storage), []);

  const prefs = normalizeNotificationPreferences({
    types: { udara: false },
    quietHours: { enabled: true, start: '23:30', end: '05:30' }
  });
  saveNotificationPreferences(prefs, storage);
  assert.deepEqual(loadNotificationPreferences(storage), prefs);

  saveFavoriteLocations([jakarta, jakarta, makassar], storage);
  assert.deepEqual(loadFavoriteLocations(storage), [jakarta, makassar]);

  // Isi storage rusak tidak melempar error dan kembali ke default aman.
  const rusak = { getItem: () => '{bukan json', setItem: () => {} };
  assert.deepEqual(loadNotificationPreferences(rusak), defaultNotificationPreferences());
  assert.deepEqual(loadFavoriteLocations(rusak), []);
});

test('sidik jari pendaftaran push berubah hanya bila kota/favorit/preferensi berubah', () => {
  const prefs = defaultNotificationPreferences();
  const dasar = pushRegistrationSignature(jakarta, [makassar], prefs);
  assert.equal(pushRegistrationSignature({ ...jakarta }, [{ ...makassar }], { ...prefs }), dasar);
  assert.notEqual(pushRegistrationSignature(makassar, [makassar], prefs), dasar);
  assert.notEqual(pushRegistrationSignature(jakarta, [], prefs), dasar);
  assert.notEqual(
    pushRegistrationSignature(jakarta, [makassar], {
      ...prefs,
      types: { ...prefs.types, gempa: false }
    }),
    dasar
  );
  assert.notEqual(
    pushRegistrationSignature(jakarta, [makassar], {
      ...prefs,
      quietHours: { enabled: true, start: '22:00', end: '06:00' }
    }),
    dasar
  );
});

test('normalizeAlertHistory hanya meneruskan field kontrak sebagai teks', () => {
  assert.deepEqual(normalizeAlertHistory('bukan array'), []);
  assert.deepEqual(normalizeAlertHistory(null), []);
  const hasil = normalizeAlertHistory([
    {
      id: 7,
      type: 'gempa',
      title: 'Gempa M5,6',
      body: 'Isi',
      city: 'Makassar',
      source: 'BMKG',
      reason: 'radius dampak',
      createdAt: '2026-12-13T10:00:00Z',
      rahasia: 'tidak diteruskan'
    },
    null,
    'sampah',
    { title: 'Tanpa field lain' }
  ]);
  assert.equal(hasil.length, 2);
  assert.deepEqual(hasil[0], {
    id: '7',
    type: 'gempa',
    title: 'Gempa M5,6',
    body: 'Isi',
    city: 'Makassar',
    source: 'BMKG',
    reason: 'radius dampak',
    createdAt: '2026-12-13T10:00:00Z'
  });
  assert.equal(hasil[1].id, null);
  assert.equal(hasil[1].body, '');
});

test('fetchAlertHistory: tanpa subscription tidak mengarang riwayat', async () => {
  // Di Node tidak ada window/service worker -> endpoint null.
  assert.equal(await getPushEndpoint(), null);
  const hasil = await fetchAlertHistory();
  assert.deepEqual(hasil, { ok: false, reason: 'no-subscription', history: [] });
});

test('fetchAlertHistory: kirim {endpoint}, bedakan kosong vs gagal server vs jaringan', async () => {
  const fetchAsli = globalThis.fetch;
  try {
    let bodyTerkirim = null;
    globalThis.fetch = async (url, options) => {
      assert.equal(url, '/api/push/history');
      bodyTerkirim = JSON.parse(options.body);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          history: [{ type: 'hujan', title: 'Hujan lebat', createdAt: '2026-12-13T10:00:00Z' }]
        })
      };
    };
    const ok = await fetchAlertHistory('https://push.example.com/abc');
    assert.deepEqual(bodyTerkirim, { endpoint: 'https://push.example.com/abc' });
    assert.equal(ok.ok, true);
    assert.equal(ok.history.length, 1);
    assert.equal(ok.history[0].title, 'Hujan lebat');

    globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: true, history: [] }) });
    assert.deepEqual(await fetchAlertHistory('https://push.example.com/abc'), { ok: true, history: [] });

    globalThis.fetch = async () => ({ ok: false, status: 500, json: async () => ({}) });
    const gagalServer = await fetchAlertHistory('https://push.example.com/abc');
    assert.equal(gagalServer.ok, false);
    assert.equal(gagalServer.reason, 'server-error');
    assert.deepEqual(gagalServer.history, []);

    // Bentuk respons tak sesuai kontrak dianggap gagal, bukan kosong.
    globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: true }) });
    assert.equal((await fetchAlertHistory('https://push.example.com/abc')).ok, false);

    globalThis.fetch = async () => { throw new Error('offline'); };
    const gagalJaringan = await fetchAlertHistory('https://push.example.com/abc');
    assert.deepEqual(gagalJaringan, { ok: false, reason: 'network', history: [] });
  } finally {
    globalThis.fetch = fetchAsli;
  }
});

test('registerDisasterPush mengirim locations+preferences sesuai kontrak, kompatibel tanpa options', async () => {
  const fetchAsli = globalThis.fetch;
  const publicKey = Buffer.alloc(65, 7).toString('base64url');
  const subscription = {
    endpoint: 'https://push.example.com/abc',
    options: { applicationServerKey: urlBase64ToUint8Array(publicKey).buffer },
    toJSON: () => ({
      endpoint: 'https://push.example.com/abc',
      keys: { p256dh: 'kunci', auth: 'auth' }
    })
  };
  const registration = {
    pushManager: {
      getSubscription: async () => subscription,
      subscribe: async () => { throw new Error('tidak boleh subscribe ulang'); }
    }
  };
  const navigatorAsli = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  globalThis.window = { PushManager: function PushManager() {} };
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      serviceWorker: {
        register: async () => registration,
        ready: Promise.resolve(registration),
        getRegistration: async () => registration
      }
    }
  });
  const payloads = [];
  globalThis.fetch = async (url, options) => {
    if (url === '/api/push/public-key') {
      return { ok: true, status: 200, json: async () => ({ publicKey }) };
    }
    assert.equal(url, '/api/push/subscribe');
    payloads.push(JSON.parse(options.body));
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };

  try {
    assert.equal(await getPushEndpoint(), 'https://push.example.com/abc');

    const prefs = normalizeNotificationPreferences({
      types: { laporan: false },
      quietHours: { enabled: true, start: '22:00', end: '06:00' }
    });
    const hasil = await registerDisasterPush(jakarta, {
      locations: [makassar, makassar, { name: 'Rusak', lat: 'x', lon: 0 }],
      preferences: prefs
    });
    assert.deepEqual(hasil, { ok: true });
    assert.deepEqual(payloads[0].city, jakarta);
    assert.deepEqual(payloads[0].locations, [makassar], 'favorit ternormalisasi & tanpa duplikat');
    assert.deepEqual(payloads[0].preferences, prefs);
    assert.equal(payloads[0].subscription.endpoint, 'https://push.example.com/abc');

    // Pemanggil lama tanpa options: bentuk lama persis, tanpa kunci baru.
    await registerDisasterPush(jakarta);
    assert.equal('locations' in payloads[1], false);
    assert.equal('preferences' in payloads[1], false);
  } finally {
    globalThis.fetch = fetchAsli;
    delete globalThis.window;
    if (navigatorAsli) Object.defineProperty(globalThis, 'navigator', navigatorAsli);
    else delete globalThis.navigator;
  }
});

test('registerDisasterPush tanpa dukungan browser gagal jujur', async () => {
  assert.deepEqual(await registerDisasterPush(jakarta), { ok: false, reason: 'unsupported' });
});
