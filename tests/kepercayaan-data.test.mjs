import assert from 'node:assert/strict';
import test from 'node:test';

import { apiCache } from '../src/utils/apiCache.js';
import { combineMeta, describeMeta, makeMeta, sourceStatus } from '../src/utils/dataMeta.js';
import { formatFullCurrentDate } from '../src/utils/format.js';
import { calculateDistance } from '../src/utils/geo.js';
import { calculateEcoHealthScore } from '../src/utils/healthIndex.js';
import { calculateFdrs, getNearbyHotspots } from '../src/utils/karhutla.js';
import { isSameApplicationServerKey, urlBase64ToUint8Array } from '../src/utils/push.js';
import {
  formatTimeInZone,
  parseNaiveLocalToEpoch,
  timezoneForLongitude
} from '../src/utils/timezone.js';
import { isValidQuake, mergeEarthquakes, parseBmkgEpoch } from '../src/services/bmkg.js';
import {
  affectedRadiusKm,
  heavyRainDecision,
  isAuthorizedAdmin,
  isCooldownActive,
  parseBmkgEpoch as parsePushBmkgEpoch,
  parseOpenMeteoLocalEpoch,
  quakeAlertDecision,
  validateSubscriptionInput,
  wildfireDecision
} from '../server/pushRules.mjs';

test('cache: get hanya segar, getStale memberi fallback bertanda stale', () => {
  apiCache.clear();
  apiCache.set('uji-segar', { nilai: 1 }, 60_000);
  assert.deepEqual(apiCache.get('uji-segar'), { nilai: 1 });
  assert.equal(apiCache.getStale('uji-segar').stale, false);

  apiCache.set('uji-basi', { nilai: 2 }, -1_000);
  assert.equal(apiCache.get('uji-basi'), null, 'data kedaluwarsa tidak boleh tampil sebagai segar');
  const stale = apiCache.getStale('uji-basi');
  assert.deepEqual(stale.data, { nilai: 2 });
  assert.equal(stale.stale, true);
  assert.ok(stale.cachedAt);
});

test('metadata: stale, partial, dan belum terhubung dibedakan', () => {
  const now = Date.parse('2026-12-13T10:00:00Z');
  const segar = makeMeta({ source: 'BMKG', fetchedAt: '2026-12-13T09:55:00Z', timezone: 'Asia/Jakarta' });
  assert.match(describeMeta(segar, now), /Sumber: BMKG • diperbarui 16\.55 WIB/);
  assert.equal(sourceStatus(segar).code, 'ok');

  const basi = makeMeta({ source: 'BMKG', fetchedAt: '2026-12-13T07:00:00Z', stale: true, error: 'gagal' });
  assert.match(describeMeta(basi, now), /data lama/);
  assert.equal(sourceStatus(basi).code, 'stale');

  const belum = makeMeta({ source: 'NASA FIRMS', error: 'gagal' });
  assert.match(describeMeta(belum, now), /belum berhasil dimuat/);
  assert.equal(sourceStatus(belum).code, 'error');

  const gabungan = combineMeta([segar, basi], 'BMKG + Open-Meteo');
  assert.equal(gabungan.stale, true);
  assert.equal(gabungan.fetchedAt, '2026-12-13T07:00:00Z', 'waktu gabungan memakai yang tertua');
});

test('zona waktu mengikuti longitude dan waktu lokal Open-Meteo', () => {
  assert.equal(timezoneForLongitude(106.8), 'Asia/Jakarta');
  assert.equal(timezoneForLongitude(119.4), 'Asia/Makassar');
  assert.equal(timezoneForLongitude(140.7), 'Asia/Jayapura');
  assert.equal(formatTimeInZone('2026-12-13T10:00:00Z', 'Asia/Makassar'), '18.00 WITA');
  assert.equal(
    parseNaiveLocalToEpoch('2026-12-13T18:00', 8 * 3600),
    Date.parse('2026-12-13T10:00:00Z')
  );
  assert.equal(
    parseOpenMeteoLocalEpoch('2026-12-13T19:00', 9 * 3600),
    Date.parse('2026-12-13T10:00:00Z')
  );
  assert.match(formatFullCurrentDate(new Date('2026-12-13T10:00:00Z'), 'Asia/Jayapura'), /WIT/);
});

test('Eco-Health memaparkan komponen, bobot, dan komponen terlemah', () => {
  const hasil = calculateEcoHealthScore(180, 31, 85, 9, 80);
  assert.equal(hasil.components.length, 3);
  assert.deepEqual(hasil.components.map((c) => c.weight), [0.5, 0.25, 0.25]);
  assert.ok(hasil.worstComponent);
  assert.equal(
    hasil.worstComponent.score,
    Math.min(...hasil.components.map((c) => c.score))
  );
});

test('FDRS tanpa data cuaca adalah Tidak Diketahui, bukan Aman', () => {
  assert.equal(calculateFdrs(null).code, 'TIDAK_DIKETAHUI');
  assert.equal(calculateFdrs({ current: {} }).code, 'TIDAK_DIKETAHUI');
  assert.notEqual(
    calculateFdrs({ current: { temp: 30, humidity: 80, windSpeed: 5, precipitation: 10 } }).code,
    'TIDAK_DIKETAHUI'
  );
});

test('jarak invalid bukan 0 km dan koordinat khatulistiwa diterima', () => {
  assert.equal(calculateDistance(NaN, 100, 0, 100), Infinity);
  assert.ok(calculateDistance(0, 100, 0, 101) > 100);
  const hasil = getNearbyHotspots(
    [{ lat: 0.1, lon: 100.1 }, { lat: 'x', lon: 100 }],
    0,
    100
  );
  assert.equal(hasil.allHotspots.length, 1);
  assert.equal(hasil.totalInIndo, 2);
});

test('parser waktu BMKG menghormati sufiks zona', () => {
  assert.equal(
    parseBmkgEpoch('13 Des 2026', '17:00:00 WIB'),
    Date.parse('2026-12-13T10:00:00Z')
  );
  assert.equal(
    parseBmkgEpoch('13 Des 2026', '18:00:00 WITA'),
    Date.parse('2026-12-13T10:00:00Z')
  );
  assert.equal(
    parsePushBmkgEpoch('13 Des 2026', '19:00:00 WIT'),
    Date.parse('2026-12-13T10:00:00Z')
  );
  assert.equal(parseBmkgEpoch('bukan tanggal', '17:00'), null);
});

test('validasi dan dedup gempa tidak menelan kejadian berbeda', () => {
  const dasar = {
    id: 'a', lat: -6.2, lon: 106.8, magnitude: 5.6,
    epoch: Date.parse('2026-12-13T10:00:00Z')
  };
  assert.equal(isValidQuake(dasar), true);
  assert.equal(isValidQuake({ ...dasar, lat: 40 }), false);
  assert.equal(isValidQuake({ ...dasar, magnitude: 0 }), false);

  const kembar = { ...dasar, id: 'b', lat: -6.25, magnitude: 5.7, epoch: dasar.epoch + 2 * 60_000 };
  const berbeda = { ...dasar, id: 'c', lat: -2, lon: 120, magnitude: 5.6, epoch: dasar.epoch + 2 * 60_000 };
  const hasil = mergeEarthquakes([[dasar], [kembar, berbeda]]);
  assert.equal(hasil.length, 2);
});

test('radius dampak dan cooldown anti-false-alarm', () => {
  assert.equal(affectedRadiusKm(4), 150);
  assert.equal(affectedRadiusKm(5), 250);
  assert.equal(affectedRadiusKm(9), 800);
  const now = 1_000_000;
  assert.equal(isCooldownActive(now - 1_000, 60_000, now), true);
  assert.equal(isCooldownActive(now - 61_000, 60_000, now), false);
  assert.equal(isCooldownActive(0, 60_000, now), false);
});

test('keputusan gempa: radius, dedup, umur, magnitudo, tsunami, alasan', () => {
  const now = Date.parse('2026-12-13T10:30:00Z');
  const kota = { name: 'Jakarta', lat: -6.2088, lon: 106.8456 };
  const gempa = {
    id: 'g1', lat: -6.5, lon: 107.0, magnitude: 5.6,
    potensi: 'Tidak berpotensi tsunami',
    epoch: Date.parse('2026-12-13T10:00:00Z')
  };
  const kirim = quakeAlertDecision(gempa, kota, { now });
  assert.equal(kirim.send, true);
  assert.match(kirim.reason, /radius dampak 340 km/);
  assert.match(kirim.reason, /BMKG/);

  assert.equal(quakeAlertDecision(gempa, kota, { now, sentQuakeIds: ['g1'] }).send, false);
  assert.equal(quakeAlertDecision({ ...gempa, magnitude: 4.9 }, kota, { now }).send, false);
  assert.equal(
    quakeAlertDecision({ ...gempa, epoch: now - 7 * 3600_000 }, kota, { now }).send,
    false,
    'gempa lama tidak disiarkan sebagai peringatan baru'
  );
  const jauh = { ...gempa, lat: -2, lon: 140 };
  assert.equal(quakeAlertDecision(jauh, kota, { now }).send, false);
  const tsunami = quakeAlertDecision(
    { ...jauh, potensi: 'Berpotensi tsunami' }, kota, { now }
  );
  assert.equal(tsunami.send, true);
  assert.match(tsunami.reason, /potensi tsunami/);
  const belumDiketahui = quakeAlertDecision(
    { ...jauh, potensi: 'Potensi tsunami belum diketahui' }, kota, { now }
  );
  assert.equal(belumDiketahui.send, false, 'potensi belum diketahui bukan klaim tsunami');
});

test('keputusan hujan lebat dan karhutla membawa alasan ambang', () => {
  assert.equal(heavyRainDecision(9.9).send, false);
  const hujan = heavyRainDecision(12);
  assert.equal(hujan.send, true);
  assert.match(hujan.reason, /12 mm\/jam/);
  assert.equal(wildfireDecision(2).send, false);
  const api = wildfireDecision(3);
  assert.equal(api.send, true);
  assert.match(api.reason, /NASA FIRMS/);
});

test('validasi langganan push menolak endpoint dan koordinat berbahaya', () => {
  const valid = {
    subscription: {
      endpoint: 'https://push.example.com/abc',
      keys: { p256dh: 'kunci', auth: 'auth' }
    },
    city: { name: 'Makassar', province: 'Sulawesi Selatan', lat: -5.14, lon: 119.43 }
  };
  assert.equal(validateSubscriptionInput(valid), null);
  assert.ok(validateSubscriptionInput({
    ...valid,
    subscription: { ...valid.subscription, endpoint: 'http://push.example.com/abc' }
  }));
  assert.ok(validateSubscriptionInput({
    ...valid,
    city: { ...valid.city, lat: 40 }
  }));
  assert.ok(validateSubscriptionInput({
    ...valid,
    subscription: { ...valid.subscription, keys: { p256dh: 'x'.repeat(600), auth: 'a' } }
  }));
});

test('otorisasi admin simulasi/uji push', () => {
  const req = (key) => ({ headers: new Headers(key ? { 'x-sim-key': key } : {}) });
  assert.equal(isAuthorizedAdmin(req('rahasia-uji'), 'rahasia-uji'), true);
  assert.equal(isAuthorizedAdmin(req('salah'), 'rahasia-uji'), false);
  assert.equal(isAuthorizedAdmin(req('rahasia-uji'), ''), false);
  assert.equal(isAuthorizedAdmin(req(null), 'rahasia-uji'), false);
});

test('perbandingan kunci VAPID byte-per-byte', () => {
  const publicKey = Buffer.from([1, 2, 3, 4, 5]).toString('base64url');
  const sama = { options: { applicationServerKey: urlBase64ToUint8Array(publicKey).buffer } };
  const beda = { options: { applicationServerKey: new Uint8Array([1, 2, 3, 4, 6]).buffer } };
  assert.equal(isSameApplicationServerKey(sama, publicKey), true);
  assert.equal(isSameApplicationServerKey(beda, publicKey), false);
});
