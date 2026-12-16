import assert from 'node:assert/strict';
import test from 'node:test';

import {
  firmsAgeLabel,
  firmsAgeMs,
  firmsDetectionText,
  parseFirmsAcqEpoch
} from '../src/utils/firmsAge.js';
import {
  PRECACHE_PUBLIC_ASSETS,
  buildPrecacheUrls,
  precacheVersion
} from '../src/utils/precacheManifest.js';

// --- Umur deteksi FIRMS -------------------------------------------------

const NOW = Date.UTC(2026, 11, 13, 7, 30); // 2026-12-13 07:30 UTC

test('firmsAge: parse acqDate+acqTime UTC menjadi epoch', () => {
  assert.equal(parseFirmsAcqEpoch('2026-12-13', '0430'), Date.UTC(2026, 11, 13, 4, 30));
  assert.equal(parseFirmsAcqEpoch('2026-12-13', '430'), Date.UTC(2026, 11, 13, 4, 30));
  assert.equal(parseFirmsAcqEpoch('2026-12-13', 430), Date.UTC(2026, 11, 13, 4, 30));
  assert.equal(parseFirmsAcqEpoch('2026-12-13', '04:30'), Date.UTC(2026, 11, 13, 4, 30));
  assert.equal(parseFirmsAcqEpoch('2026-12-13', '0005'), Date.UTC(2026, 11, 13, 0, 5));
});

test('firmsAge: label umur Bahasa Indonesia', () => {
  assert.equal(firmsAgeLabel('2026-12-13', '0730', NOW), 'baru saja terdeteksi');
  assert.equal(firmsAgeLabel('2026-12-13', '0729', NOW), 'terdeteksi 1 menit lalu');
  assert.equal(firmsAgeLabel('2026-12-13', '0645', NOW), 'terdeteksi 45 menit lalu');
  assert.equal(firmsAgeLabel('2026-12-13', '0430', NOW), 'terdeteksi 3 jam lalu');
  assert.equal(firmsAgeLabel('2026-12-13', '0410', NOW), 'terdeteksi 3 jam 20 menit lalu');
  assert.equal(firmsAgeLabel('2026-12-12', '0730', NOW), 'terdeteksi 1 hari lalu');
  assert.equal(firmsAgeLabel('2026-12-11', '0430', NOW), 'terdeteksi 2 hari 3 jam lalu');
  assert.equal(firmsAgeMs('2026-12-13', '0430', NOW), 3 * 60 * 60 * 1000);
});

test('firmsAge: data invalid tidak menghasilkan umur karangan', () => {
  const invalid = [
    [null, '0430'],
    [undefined, '0430'],
    ['', '0430'],
    ['13-12-2026', '0430'],
    ['2026-13-01', '0430'],
    ['2026-02-30', '0430'], // tanggal tidak nyata
    ['2026-12-13', null],
    ['2026-12-13', ''],
    ['2026-12-13', 'abcd'],
    ['2026-12-13', '2460'],
    ['2026-12-13', '1260'],
    ['2026-12-13', 9999],
    ['2026-12-13', -100]
  ];
  for (const [date, time] of invalid) {
    assert.equal(parseFirmsAcqEpoch(date, time), null, `${date} ${time}`);
    assert.equal(firmsAgeLabel(date, time, NOW), null, `${date} ${time}`);
  }
  assert.equal(firmsDetectionText(null, NOW), 'waktu deteksi tidak diketahui');
  assert.equal(firmsDetectionText({}, NOW), 'waktu deteksi tidak diketahui');
  assert.equal(
    firmsDetectionText({ acqDate: 'bukan-tanggal', acqTime: '0430' }, NOW),
    'waktu deteksi tidak diketahui'
  );
});

test('firmsAge: waktu di masa depan ditampilkan jujur tanpa umur', () => {
  assert.equal(firmsAgeLabel('2026-12-13', '0830', NOW), null);
  assert.equal(
    firmsDetectionText({ acqDate: '2026-12-13', acqTime: '0830' }, NOW),
    '2026-12-13 08:30 UTC · umur deteksi tidak dapat dipastikan'
  );
  assert.equal(
    firmsDetectionText({ acqDate: '2026-12-13', acqTime: '0430' }, NOW),
    '2026-12-13 04:30 UTC · terdeteksi 3 jam lalu'
  );
});

// --- Precache service worker ---------------------------------------------

test('precache: shell + aset build, tanpa API/sourcemap/sw.js', () => {
  const urls = buildPrecacheUrls([
    'index.html',
    'assets/index-AbC123.js',
    'assets/index-AbC123.css',
    'assets/EmergencyGuideModal-XyZ789.js',
    'assets/IndonesiaMap-QwE456.js',
    'assets/IndonesiaMap-QwE456.css',
    'assets/index-AbC123.js.map',
    'sw.js',
    'precache-manifest.json',
    'og-image.png',
    'api/hotspots.js'
  ]);

  // Shell dan panduan darurat wajib ada agar bisa dibuka offline.
  for (const expected of [
    '/',
    '/index.html',
    '/logo.svg',
    '/manifest.webmanifest',
    '/assets/index-AbC123.js',
    '/assets/EmergencyGuideModal-XyZ789.js'
  ]) {
    assert.ok(urls.includes(expected), `hilang: ${expected}`);
  }
  // Tidak boleh ada API, sourcemap, SW itu sendiri, atau gambar sosial.
  for (const url of urls) {
    assert.ok(!url.startsWith('/api/'), url);
    assert.ok(!url.endsWith('.map'), url);
    assert.notEqual(url, '/sw.js');
    assert.notEqual(url, '/og-image.png');
  }
  // Unik dan terurut.
  assert.equal(new Set(urls).size, urls.length);
  assert.deepEqual(urls, [...urls].sort());
});

test('precache: aset public bawaan tidak memuat URL eksternal/API', () => {
  for (const url of PRECACHE_PUBLIC_ASSETS) {
    assert.ok(url.startsWith('/') && !url.startsWith('//'), url);
    assert.ok(!url.startsWith('/api/'), url);
  }
  assert.deepEqual(buildPrecacheUrls([]), [...PRECACHE_PUBLIC_ASSETS].sort());
  assert.deepEqual(buildPrecacheUrls(null, []), []);
});

test('precache: versi cache berubah saat aset hash berubah', () => {
  const a = precacheVersion(buildPrecacheUrls(['assets/index-AAA.js']));
  const b = precacheVersion(buildPrecacheUrls(['assets/index-BBB.js']));
  const a2 = precacheVersion(buildPrecacheUrls(['assets/index-AAA.js']));
  assert.notEqual(a, b);
  assert.equal(a, a2);
});

// --- Cadangan pra-migrasi ------------------------------------------------
import { mkdtemp, readFile as readTmp, writeFile as writeTmp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join as joinPath } from 'node:path';
import { backupFileOnce } from '../server/push.mjs';

test('backupFileOnce: membuat salinan sekali dan tidak menimpanya', async () => {
  const dir = await mkdtemp(joinPath(tmpdir(), 'geosiaga-backup-'));
  const file = joinPath(dir, 'push-subscribers.json');
  const backup = `${file}.v1-backup.json`;
  await writeTmp(file, '{"subscribers":[{"endpoint":"lama"}]}');
  assert.equal(await backupFileOnce(file, backup), true);
  await writeTmp(file, '{"subscribers":[{"schemaVersion":2}]}');
  assert.equal(await backupFileOnce(file, backup), false);
  assert.match(await readTmp(backup, 'utf8'), /"lama"/);
  assert.equal(await backupFileOnce(joinPath(dir, 'tidak-ada.json'), joinPath(dir, 'x.bak')), false);
});
