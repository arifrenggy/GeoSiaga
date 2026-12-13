import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, readdir, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  createAdminWebhook,
  createHealthTracker,
  sanitizeHealthError
} from '../server/health.mjs';
import {
  backupDateStamp,
  backupFileName,
  backupsToPrune,
  ensureDailyBackup
} from '../server/pushBackup.mjs';
import {
  applyDeliveryHealth,
  buildSubscriptionRecord,
  migrateSubscriber,
  subscriptionHealthForEndpoint
} from '../server/pushRules.mjs';
import { rateLimitClassForPath } from '../server/rateLimit.mjs';
import {
  _pendingCountsForTest,
  createSelfTestLimiters,
  payloadUjiMandiri,
  pushSelfTestHandler,
  pushStatusHandler,
  pushSubscriptionHealthHandler
} from '../server/push.mjs';
import {
  detectEndpointChange,
  endpointFingerprint,
  normalizeSubscriptionHealth,
  requestSelfTestAlarm
} from '../src/utils/push.js';
import { normalizeServerHealth, serverHealthSummary } from '../src/utils/serverHealth.js';

const NOW = Date.UTC(2026, 11, 13, 5, 0); // 2026-12-13 12:00 WIB
const JAKARTA = { name: 'Jakarta', province: 'DKI Jakarta', lat: -6.2, lon: 106.8 };
const silentLogger = { log() {}, warn() {}, error() {} };

function subscriber(endpoint = 'https://push.example.com/perangkat-ini', extra = {}) {
  return {
    schemaVersion: 2,
    endpoint,
    keys: { p256dh: 'kunci-p256dh', auth: 'kunci-auth' },
    city: JAKARTA,
    ...extra
  };
}

function jsonRequest(body, headers = {}) {
  return new Request('https://lokal/api/push/self-test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body)
  });
}

// --- Kesehatan sumber & watcher -------------------------------------------

test('health: belum dicek, berhasil, gagal, gagal berulang, dan basi dibedakan jujur', () => {
  let now = NOW;
  const tracker = createHealthTracker({ now: () => now, logger: silentLogger });
  tracker.setWatcherActive(true, { intervalMinutes: 5, at: now });
  tracker.cycleStarted(now);
  tracker.cycleFinished({ ok: true, at: now + 1000 });

  let snap = tracker.snapshot({ at: now + 1000 });
  const bmkg0 = snap.sumber.find((s) => s.id === 'bmkg');
  assert.equal(bmkg0.status, 'belum-dicek');
  assert.equal(bmkg0.terakhirBerhasil, null);
  assert.equal(snap.watcher.aktif, true);
  assert.equal(snap.watcher.basi, false);
  assert.equal(snap.watcher.jumlahSiklus, 1);

  tracker.recordSource('bmkg', true, { at: now });
  snap = tracker.snapshot({ at: now + 60 * 1000 });
  assert.equal(snap.sumber.find((s) => s.id === 'bmkg').status, 'ok');

  tracker.recordSource('bmkg', false, { error: new Error('BMKG 503'), at: now + 1000 });
  snap = tracker.snapshot({ at: now + 2000 });
  let bmkg = snap.sumber.find((s) => s.id === 'bmkg');
  assert.equal(bmkg.status, 'gagal');
  assert.equal(bmkg.kegagalanBerurutan, 1);
  assert.equal(bmkg.kesalahanTerakhir, 'BMKG 503');
  assert.ok(bmkg.terakhirBerhasil, 'keberhasilan terakhir tetap ditampilkan');

  tracker.recordSource('bmkg', false, { error: 'BMKG 503', at: now + 2000 });
  tracker.recordSource('bmkg', false, { error: 'BMKG 503', at: now + 3000 });
  snap = tracker.snapshot({ at: now + 4000 });
  bmkg = snap.sumber.find((s) => s.id === 'bmkg');
  assert.equal(bmkg.status, 'gagal-berulang');
  assert.equal(bmkg.kegagalanBerurutan, 3);
  assert.equal(bmkg.riwayat.length, 4);
  assert.deepEqual(bmkg.riwayat.map((h) => h.ok), [false, false, false, true]);

  tracker.recordSource('bmkg', true, { at: now + 5000 });
  // 20 menit kemudian tanpa pemeriksaan baru: BMKG (interval 5 mnt) basi,
  // heartbeat watcher juga basi.
  now = now + 20 * 60 * 1000;
  snap = tracker.snapshot({ at: now });
  assert.equal(snap.sumber.find((s) => s.id === 'bmkg').status, 'basi');
  assert.equal(snap.watcher.basi, true);

  tracker.markNotConfigured('nasa-firms', { at: now });
  snap = tracker.snapshot({ at: now });
  assert.equal(snap.sumber.find((s) => s.id === 'nasa-firms').status, 'tidak-dikonfigurasi');
});

test('health: serialize/restore mempertahankan riwayat, watcher tidak mengaku aktif', () => {
  const tracker = createHealthTracker({ now: () => NOW, logger: silentLogger });
  tracker.setWatcherActive(true, { intervalMinutes: 5, at: NOW });
  tracker.cycleStarted(NOW);
  tracker.cycleFinished({ ok: false, error: 'state rusak', at: NOW + 500 });
  tracker.recordSource('open-meteo', false, { error: 'Open-Meteo 500', at: NOW });

  const restored = createHealthTracker({ now: () => NOW, logger: silentLogger });
  assert.equal(restored.restore(tracker.serialize()), true);
  const snap = restored.snapshot({ at: NOW + 1000 });
  assert.equal(snap.watcher.aktif, false, 'proses baru belum membuktikan watcher hidup');
  assert.equal(snap.watcher.jumlahSiklus, 1);
  assert.equal(snap.watcher.siklusTerakhirOk, false);
  const meteo = snap.sumber.find((s) => s.id === 'open-meteo');
  assert.equal(meteo.status, 'gagal');
  assert.equal(meteo.kesalahanTerakhir, 'Open-Meteo 500');

  assert.equal(restored.restore(null), false);
  assert.equal(restored.restore('rusak'), false);
});

test('health: pesan error dibersihkan dari URL (bisa memuat kunci FIRMS)', () => {
  const cleaned = sanitizeHealthError(
    new Error('gagal https://firms.example.com/api/RAHASIA123/area timeout')
  );
  assert.ok(!cleaned.includes('RAHASIA123'));
  assert.ok(cleaned.includes('[url]'));
});

test('webhook admin: tanpa URL tidak kirim, cooldown anti-spam, kegagalan tidak melempar', async () => {
  let calls = 0;
  const noUrl = createAdminWebhook({
    getUrl: () => '',
    fetchImpl: async () => { calls++; return { ok: true }; },
    logger: silentLogger
  });
  assert.equal(noUrl.configured(), false);
  assert.equal(await noUrl.notify('gagal-berulang:bmkg', { event: 'x' }), false);
  assert.equal(calls, 0);

  let now = NOW;
  const sent = [];
  const webhook = createAdminWebhook({
    getUrl: () => 'https://admin.example.com/hook',
    cooldownMs: 60 * 60 * 1000,
    now: () => now,
    fetchImpl: async (url, init) => { sent.push(JSON.parse(init.body)); return { ok: true }; },
    logger: silentLogger
  });
  assert.equal(webhook.configured(), true);
  assert.equal(await webhook.notify('gagal-berulang:bmkg', { event: 'source_repeated_failure' }), true);
  assert.equal(await webhook.notify('gagal-berulang:bmkg', { event: 'source_repeated_failure' }), false);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].app, 'GeoSiaga');
  now += 61 * 60 * 1000;
  assert.equal(await webhook.notify('gagal-berulang:bmkg', { event: 'source_repeated_failure' }), true);
  assert.equal(sent.length, 2);

  const failing = createAdminWebhook({
    getUrl: () => 'https://admin.example.com/hook',
    fetchImpl: async () => { throw new Error('jaringan mati'); },
    logger: silentLogger
  });
  assert.equal(await failing.notify('pulih:bmkg', { event: 'source_recovered' }), false);

  const httpOnly = createAdminWebhook({ getUrl: () => 'http://admin.example.com/hook', logger: silentLogger });
  assert.equal(httpOnly.configured(), false, 'webhook non-localhost wajib HTTPS');
});

test('health: transisi gagal berulang memicu webhook sekali, pulih memicu sekali', async () => {
  const events = [];
  const webhook = {
    configured: () => true,
    notify: async (key, payload) => { events.push([key, payload.event]); return true; }
  };
  const tracker = createHealthTracker({ now: () => NOW, logger: silentLogger, webhook });
  tracker.recordSource('bmkg', false, { error: 'x' });
  tracker.recordSource('bmkg', false, { error: 'x' });
  assert.equal(events.length, 0);
  tracker.recordSource('bmkg', false, { error: 'x' });
  tracker.recordSource('bmkg', false, { error: 'x' });
  assert.deepEqual(events, [['gagal-berulang:bmkg', 'source_repeated_failure']]);
  tracker.recordSource('bmkg', true);
  assert.deepEqual(events[1], ['pulih:bmkg', 'source_recovered']);
});

// --- Cadangan harian --------------------------------------------------------

test('backup: nama per tanggal Jakarta, retensi, dan pola pra-migrasi tidak disentuh', () => {
  // 2026-12-13 17:30 UTC = 2026-12-14 00:30 WIB
  assert.equal(backupDateStamp(Date.UTC(2026, 11, 13, 17, 30)), '2026-12-14');
  assert.equal(
    backupFileName('/data/push-subscribers.json', NOW),
    'push-subscribers.2026-12-13.json'
  );
  const names = [
    'push-subscribers.2026-12-13.json',
    'push-subscribers.2026-12-12.json',
    'push-subscribers.2026-12-11.json',
    'push-state.2026-12-13.json',
    'push-state.2026-12-12.json',
    'push-state.2026-12-01.json',
    'push-subscribers.json.v1-backup.json',
    'push-state.json.pre-v2-backup.json',
    'catatan.txt'
  ];
  assert.deepEqual(backupsToPrune(names, 2), [
    'push-state.2026-12-01.json',
    'push-subscribers.2026-12-11.json'
  ]);
});

test('backup: idempoten per hari, retensi 7, pra-migrasi utuh, file hilang dilewati', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'geosiaga-backup-'));
  try {
    const subsFile = join(dir, 'push-subscribers.json');
    const stateFile = join(dir, 'push-state.json');
    await writeFile(subsFile, '{"subscribers":["awal"]}');
    await writeFile(stateFile, '{"sentQuakes":[]}');
    // Cadangan pra-migrasi v1 di direktori data: tidak boleh ditimpa/dihapus.
    await writeFile(`${subsFile}.v1-backup.json`, 'pra-migrasi');
    await writeFile(`${stateFile}.pre-v2-backup.json`, 'pra-migrasi-state');
    // Cadangan harian lama melebihi retensi + satu file pra-migrasi nyasar di backups/
    await mkdir(join(dir, 'backups'));
    for (let d = 1; d <= 9; d++) {
      await writeFile(join(dir, 'backups', `push-subscribers.2026-12-0${d}.json`), `lama-${d}`);
    }
    await writeFile(join(dir, 'backups', 'push-subscribers.json.v1-backup.json'), 'jangan-sentuh');

    const first = await ensureDailyBackup({
      dataDir: dir, files: [subsFile, stateFile], now: NOW, retention: 7
    });
    assert.deepEqual(first.created.sort(), [
      'push-state.2026-12-13.json',
      'push-subscribers.2026-12-13.json'
    ]);
    assert.equal(first.errors.length, 0);
    // 9 lama + 1 baru = 10, simpan 7 terbaru -> 3 terlama dipangkas
    assert.deepEqual(first.pruned, [
      'push-subscribers.2026-12-01.json',
      'push-subscribers.2026-12-02.json',
      'push-subscribers.2026-12-03.json'
    ]);

    // Sumber berubah di hari yang sama: cadangan hari ini TIDAK ditimpa.
    await writeFile(subsFile, '{"subscribers":["berubah"]}');
    const second = await ensureDailyBackup({
      dataDir: dir, files: [subsFile, stateFile], now: NOW + 3600 * 1000, retention: 7
    });
    assert.equal(second.created.length, 0);
    assert.equal(second.skipped.length, 2);
    assert.equal(
      await readFile(join(dir, 'backups', 'push-subscribers.2026-12-13.json'), 'utf8'),
      '{"subscribers":["awal"]}'
    );

    // Hari berikutnya membuat cadangan baru.
    const nextDay = await ensureDailyBackup({
      dataDir: dir, files: [subsFile, stateFile], now: NOW + 24 * 3600 * 1000, retention: 7
    });
    assert.ok(nextDay.created.includes('push-subscribers.2026-12-14.json'));

    assert.equal(await readFile(`${subsFile}.v1-backup.json`, 'utf8'), 'pra-migrasi');
    assert.equal(await readFile(`${stateFile}.pre-v2-backup.json`, 'utf8'), 'pra-migrasi-state');
    assert.equal(
      await readFile(join(dir, 'backups', 'push-subscribers.json.v1-backup.json'), 'utf8'),
      'jangan-sentuh'
    );
    const remaining = (await readdir(join(dir, 'backups')))
      .filter((n) => /^push-subscribers\.\d{4}-\d{2}-\d{2}\.json$/.test(n));
    assert.equal(remaining.length, 7);

    // File sumber belum ada: dilewati, bukan error.
    const emptyDir = await mkdtemp(join(tmpdir(), 'geosiaga-backup-kosong-'));
    try {
      const result = await ensureDailyBackup({
        dataDir: emptyDir,
        files: [join(emptyDir, 'push-subscribers.json')],
        now: NOW
      });
      assert.equal(result.created.length, 0);
      assert.equal(result.skipped.length, 1);
      assert.equal(result.errors.length, 0);
    } finally {
      await rm(emptyDir, { recursive: true, force: true });
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// --- Kesehatan langganan ----------------------------------------------------

test('delivery health: migrasi & subscribe ulang mempertahankan, waktu tidak mundur', () => {
  const lama = migrateSubscriber(subscriber());
  assert.equal(lama.lastDeliveredAt, null);
  assert.equal(lama.lastDeliveryKind, null);

  const dengan = migrateSubscriber(subscriber('https://push.example.com/a', {
    lastDeliveredAt: '2026-12-13T01:00:00.000Z',
    lastDeliveryKind: 'gempa'
  }));
  assert.equal(dengan.lastDeliveredAt, '2026-12-13T01:00:00.000Z');
  assert.equal(dengan.lastDeliveryKind, 'gempa');

  const rusak = migrateSubscriber(subscriber('https://push.example.com/b', {
    lastDeliveredAt: 'bukan-tanggal',
    lastDeliveryKind: 'aneh'
  }));
  assert.equal(rusak.lastDeliveredAt, null);
  assert.equal(rusak.lastDeliveryKind, null);

  const rebuilt = buildSubscriptionRecord({
    existing: dengan,
    subscription: { endpoint: dengan.endpoint, keys: { p256dh: 'baru', auth: 'baru' } },
    city: JAKARTA
  });
  assert.equal(rebuilt.lastDeliveredAt, '2026-12-13T01:00:00.000Z');

  const subs = [dengan, subscriber('https://push.example.com/lain')];
  const updated = applyDeliveryHealth(subs, new Map([
    [dengan.endpoint, { at: NOW, kind: 'uji-mandiri' }],
    ['https://push.example.com/tidak-ada', { at: NOW, kind: 'gempa' }]
  ]));
  assert.equal(updated, 1);
  assert.equal(subs[0].lastDeliveredAt, new Date(NOW).toISOString());
  assert.equal(subs[0].lastDeliveryKind, 'uji-mandiri');
  // Catatan lebih lama tidak menimpa yang lebih baru.
  assert.equal(applyDeliveryHealth(subs, new Map([
    [dengan.endpoint, { at: NOW - 1000, kind: 'gempa' }]
  ])), 0);
  assert.equal(subs[0].lastDeliveryKind, 'uji-mandiri');
});

test('subscription health: hanya milik endpoint sendiri, tanpa endpoint/kunci', async () => {
  const subs = [subscriber('https://push.example.com/saya', {
    lastDeliveredAt: '2026-12-13T01:00:00.000Z',
    lastDeliveryKind: 'laporan'
  })];
  const mine = subscriptionHealthForEndpoint(subs, 'https://push.example.com/saya');
  assert.equal(mine.registered, true);
  assert.equal(mine.lastDeliveryKind, 'laporan');
  assert.equal(mine.city.name, 'Jakarta');
  assert.ok(!JSON.stringify(mine).includes('push.example.com'));
  assert.ok(!JSON.stringify(mine).includes('kunci'));

  const unknown = subscriptionHealthForEndpoint(subs, 'https://push.example.com/orang-lain');
  assert.equal(unknown.registered, false);
  assert.equal(unknown.lastDeliveredAt, null);

  const res = await pushSubscriptionHealthHandler(
    jsonRequest({ endpoint: 'https://push.example.com/saya' }),
    { subscribers: subs }
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.health.registered, true);

  const bad = await pushSubscriptionHealthHandler(jsonRequest({}), { subscribers: subs });
  assert.equal(bad.status, 400);
});

// --- Uji alarm mandiri ------------------------------------------------------

test('self-test: payload berlabel UJI jelas dan bukan peringatan nyata', () => {
  const payload = payloadUjiMandiri();
  assert.match(payload.title, /UJI ALARM/);
  assert.match(payload.title, /bukan peringatan nyata/);
  assert.match(payload.body, /Tidak ada bencana sungguhan/);
  assert.equal(payload.tag, 'uji-mandiri');
});

test('self-test: hanya ke endpoint terdaftar pemanggil, tidak masuk riwayat', async () => {
  const subs = [
    subscriber('https://push.example.com/saya'),
    subscriber('https://push.example.com/orang-lain')
  ];
  const sent = [];
  const deps = {
    subscribers: subs,
    limiters: createSelfTestLimiters(),
    ip: '203.0.113.10',
    now: NOW,
    send: async (sub, payload) => { sent.push({ endpoint: sub.endpoint, payload }); return true; },
    flushDelivery: async () => 0
  };

  const before = _pendingCountsForTest();
  const res = await pushSelfTestHandler(
    jsonRequest({ endpoint: 'https://push.example.com/saya' }), deps
  );
  assert.equal(res.status, 200);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].endpoint, 'https://push.example.com/saya');
  assert.match(sent[0].payload.title, /UJI/);
  const after = _pendingCountsForTest();
  assert.equal(after.history, before.history, 'uji mandiri tidak dicatat riwayat nyata');
  assert.equal(after.deliveries, before.deliveries + 1, 'delivery tercatat sebagai kesehatan');

  // Endpoint tidak terdaftar: ditolak, tidak ada kiriman ke siapa pun.
  const unknown = await pushSelfTestHandler(
    jsonRequest({ endpoint: 'https://push.example.com/belum-daftar' }), deps
  );
  assert.equal(unknown.status, 404);
  assert.equal(sent.length, 1);

  const invalid = await pushSelfTestHandler(jsonRequest({ endpoint: 'http://x' }), deps);
  assert.equal(invalid.status, 400);
});

test('self-test: rate-limit ketat per endpoint (3/jam) dan per IP', async () => {
  const subs = [subscriber('https://push.example.com/saya')];
  let sent = 0;
  const deps = {
    subscribers: subs,
    limiters: createSelfTestLimiters(),
    ip: '203.0.113.11',
    now: NOW,
    send: async () => { sent++; return true; },
    flushDelivery: async () => 0
  };
  for (let i = 0; i < 3; i++) {
    const res = await pushSelfTestHandler(
      jsonRequest({ endpoint: 'https://push.example.com/saya' }), deps
    );
    assert.equal(res.status, 200, `uji ke-${i + 1}`);
  }
  const fourth = await pushSelfTestHandler(
    jsonRequest({ endpoint: 'https://push.example.com/saya' }), deps
  );
  assert.equal(fourth.status, 429);
  const body = await fourth.json();
  assert.ok(body.retryAfter > 0);
  assert.equal(sent, 3);

  assert.equal(rateLimitClassForPath('/api/push/self-test'), 'selfTest');
  assert.equal(rateLimitClassForPath('/api/push/subscription-health'), 'history');
});

// --- Status publik ----------------------------------------------------------

test('status: watcher/sumber/cadangan jujur, tanpa endpoint atau URL webhook', async () => {
  const tracker = createHealthTracker({ now: () => NOW, logger: silentLogger });
  tracker.recordSource('bmkg', true, { at: NOW });
  tracker.recordBackup({ created: ['push-state.2026-12-13.json'], skipped: [], pruned: [], errors: [] }, NOW);
  const res = await pushStatusHandler({
    subscribers: [subscriber()],
    state: { sentQuakes: ['q1'] },
    healthTracker: tracker,
    probeBmkg: async () => ({ count: 15, latest: '13 Des 2026 M5,1 Contoh' })
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.langganan, 1);
  assert.equal(body.gempaDiUmpanBmkg, 15);
  assert.equal(body.watcher.aktif, false);
  assert.match(body.watcher.label, /tidak aktif/);
  const bmkg = body.sumber.find((s) => s.id === 'bmkg');
  assert.equal(bmkg.status, 'ok');
  assert.equal(body.sumber.find((s) => s.id === 'open-meteo').status, 'belum-dicek');
  assert.deepEqual(body.cadangan.dibuat, ['push-state.2026-12-13.json']);
  assert.equal(body.cadangan.retensi, 7);
  assert.equal(typeof body.webhookAdminTerkonfigurasi, 'boolean');
  const text = JSON.stringify(body);
  assert.ok(!text.includes('push.example.com'));
  assert.ok(!text.includes('kunci-p256dh'));
});

// --- Klien ------------------------------------------------------------------

test('klien: sidik jari endpoint mendeteksi perubahan tanpa menyimpan endpoint', () => {
  const a = endpointFingerprint('https://push.example.com/aaa');
  const b = endpointFingerprint('https://push.example.com/bbb');
  assert.ok(a && b && a !== b);
  assert.ok(!a.includes('push.example.com'));
  assert.equal(detectEndpointChange('https://push.example.com/aaa', a), 'same');
  assert.equal(detectEndpointChange('https://push.example.com/bbb', a), 'changed');
  assert.equal(detectEndpointChange('https://push.example.com/aaa', null), 'unknown');
  assert.equal(endpointFingerprint(''), null);
});

test('klien: normalisasi kesehatan langganan & status server', () => {
  const health = normalizeSubscriptionHealth({
    registered: true,
    lastDeliveredAt: '2026-12-13T01:00:00.000Z',
    lastDeliveryKind: 'uji-mandiri',
    city: { name: 'Jakarta' },
    locationsCount: 2,
    endpoint: 'rahasia'
  });
  assert.equal(health.registered, true);
  assert.equal(health.cityName, 'Jakarta');
  assert.ok(!('endpoint' in health));
  assert.equal(normalizeSubscriptionHealth(null), null);
  assert.equal(normalizeSubscriptionHealth({ registered: 'ya' }).registered, false);

  const server = normalizeServerHealth({
    diperbarui: '2026-12-13T05:00:00.000Z',
    watcher: { aktif: true, basi: false, label: 'Pemantau berjalan', intervalMenit: 5 },
    sumber: [
      { id: 'bmkg', nama: 'BMKG', status: 'gagal-berulang', kegagalanBerurutan: 4, riwayat: [{ at: '2026-12-13T04:55:00.000Z', ok: false, error: 'BMKG 503' }] },
      { id: 'aneh', nama: 'Aneh', status: 'status-karangan' }
    ],
    cadangan: { terakhir: '2026-12-13T00:00:00.000Z', dibuat: ['a.json'], retensi: 7 }
  });
  assert.equal(server.sumber[0].status, 'gagal-berulang');
  assert.equal(server.sumber[1].status, 'belum-dicek', 'status tak dikenal tidak dianggap sehat');
  assert.match(serverHealthSummary(server), /terganggu/);
  assert.equal(normalizeServerHealth('rusak'), null);
});

test('klien: requestSelfTestAlarm memetakan 429/404 dengan jujur', async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response(
      JSON.stringify({ ok: false, error: 'terlalu sering', retryAfter: 1800 }),
      { status: 429, headers: { 'Content-Type': 'application/json' } }
    );
    const limited = await requestSelfTestAlarm('https://push.example.com/saya');
    assert.equal(limited.ok, false);
    assert.equal(limited.reason, 'rate-limited');
    assert.equal(limited.retryAfter, 1800);

    globalThis.fetch = async () => new Response(
      JSON.stringify({ ok: true, sentAt: '2026-12-13T05:00:00.000Z' }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
    const ok = await requestSelfTestAlarm('https://push.example.com/saya');
    assert.equal(ok.ok, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
