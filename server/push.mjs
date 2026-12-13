/**
 * GeoSiaga Peringatan Dini — Push Notification berbasis daerah
 *
 * - Warga mendaftar dari aplikasi (izin notifikasi + kota utama + maks 5 favorit
 *   lokasi termasuk kota utama, preferensi jenis, jam tenang)
 * - Server memantau sumber data bencana secara berkala:
 *     1. Gempa BMKG (M >= 5) -> lokasi favorit terdekat/paling relevan,
 *        satu payload per endpoint; potensi tsunami -> semua pelanggan
 *     2. Hujan sangat lebat & bakal hujan (Open-Meteo) per lokasi favorit
 *     3. Kualitas udara per lokasi favorit
 *     4. Karhutla (NASA FIRMS) per lokasi favorit
 *     5. Perubahan data: per lokasi favorit; gunung/titik panas nasional
 *        sekali per endpoint
 *     6. Laporan berkala kota utama menurut zona kota masing-masing
 * - Semua pemeriksa menghormati preferensi jenis + jam tenang
 *   (lihat deliveryGate di server/pushRules.mjs untuk keputusannya).
 * - Riwayat peringatan maks 50 per penerima disimpan di record langganan,
 *   tanpa endpoint/kunci di dalam entri. Uji/simulasi admin TIDAK dicatat
 *   sebagai peringatan nyata dan tidak melewati gerbang preferensi, karena
 *   itu tindakan admin eksplisit berlabel uji/simulasi.
 *
 * Penyimpanan sederhana berbasis file (portabel, tanpa database):
 *   data/push-subscribers.json  - daftar langganan skema v2
 *   data/push-state.json         - dedup/cooldown/revisi/jadwal
 *
 * Keamanan race: semua mutasi daftar langganan (subscribe, unsubscribe,
 * penghapusan kedaluwarsa, flush riwayat) diserialkan dengan mutex
 * in-process dan ditulis atomik (tmp + rename). Ini aman untuk satu
 * instance server; multi-instance yang berbagi file yang sama TIDAK aman
 * dan butuh database.
 */

import webpush from 'web-push';
import volcanoesHandler from '../api/volcanoes.js';
import hotspotsHandler from '../api/hotspots.js';
import { createHash } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import { copyFile, readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAdminWebhook, createHealthTracker } from './health.mjs';
import { estimateMmi, formatMmiEstimate } from '../src/utils/mmi.js';
import { DEFAULT_BACKUP_RETENTION, ensureDailyBackup } from './pushBackup.mjs';
import { clientIpFromHeaders, createRateLimiter } from './rateLimit.mjs';
import {
  affectedRadiusKm,
  appendHistoryEntries,
  applyDeliveryHealth,
  buildSubscriptionRecord,
  cityKey,
  dailyReportDecision,
  deliveryGate,
  groupSubscribersByLocation,
  hasTsunamiPotential,
  haversineKm,
  heavyRainDecision,
  historyForEndpoint,
  isAuthorizedAdmin,
  isCooldownActive,
  isQuakeFresh,
  localTimeForCity,
  migrateSubscribers,
  normalizePushState,
  parseBmkgEpoch,
  parseOpenMeteoLocalEpoch,
  prunePushState,
  quakeAlertDecision,
  quakeEventKey,
  quakeRevisionDecision,
  recipientStateKey,
  subscriberLocations,
  subscriptionHealthForEndpoint,
  validateHistoryInput,
  validateSubscriptionInput,
  wildfireDecision,
  zoneLabelForTimezone
} from './pushRules.mjs';

export { affectedRadiusKm, haversineKm };

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const DATA_DIR = resolve(__dirname, '..', 'data');
const SUBS_FILE = join(DATA_DIR, 'push-subscribers.json');
const STATE_FILE = join(DATA_DIR, 'push-state.json');

function vapidPublicKey() { return process.env.VAPID_PUBLIC_KEY || ''; }
function vapidPrivateKey() { return process.env.VAPID_PRIVATE_KEY || ''; }
function vapidSubject() { return process.env.VAPID_SUBJECT || 'mailto:admin@geosiaga.id'; }

// Konfigurasi PUSH_* dibaca saat watcher dijalankan (setelah .env dimuat),
// bukan saat modul diimpor — supaya nilai dari .env benar-benar terbaca.
function intervalMenit() {
  const raw = String(process.env.PUSH_CHECK_INTERVAL_MIN || '').trim();
  const v = Number.parseInt(raw, 10) || 5;
  if (raw && String(v) !== raw) {
    console.log(`[push] PUSH_CHECK_INTERVAL_MIN="${raw}" tidak valid -> pakai ${v} menit`);
  }
  return v;
}

export function _configTest() {
  return {
    menit: intervalMenit(),
    status: statusConfig(),
    jamHarian: dailyHour()
  };
}

// --- Kesehatan operasional (batch 3) ---
// Webhook admin hanya dari env ADMIN_WEBHOOK_URL (tanpa default); cooldown
// anti-spam per kejadian, kegagalan webhook tidak menjatuhkan watcher.
function adminWebhookCooldownMs() {
  const menit = Number.parseInt(String(process.env.ADMIN_WEBHOOK_COOLDOWN_MIN || '').trim(), 10);
  return (Number.isFinite(menit) && menit > 0 ? menit : 60) * 60 * 1000;
}
const adminWebhook = createAdminWebhook({
  getUrl: () => process.env.ADMIN_WEBHOOK_URL,
  cooldownMs: adminWebhookCooldownMs()
});
const healthTracker = createHealthTracker({ webhook: adminWebhook });
let healthRestored = false;

function backupRetention() {
  const v = Number.parseInt(String(process.env.PUSH_BACKUP_RETENTION || '').trim(), 10);
  return Number.isInteger(v) && v > 0 ? v : DEFAULT_BACKUP_RETENTION;
}

function recordOpenMeteo(ok, error) {
  healthTracker.recordSource('open-meteo', ok, { error });
}

/** Cadangan harian langganan+state; idempoten, tidak pernah melempar. */
async function runDailyBackup() {
  try {
    const result = await ensureDailyBackup({
      dataDir: DATA_DIR,
      files: [SUBS_FILE, STATE_FILE],
      retention: backupRetention()
    });
    healthTracker.recordBackup(result);
    return result;
  } catch (err) {
    console.error('[push] Cadangan harian gagal:', err.message);
    healthTracker.recordBackup({ created: [], skipped: [], pruned: [], errors: [err.message] });
    return null;
  }
}

// --- Penyimpanan file ---
async function readJson(file, fallback) {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return fallback;
  }
}

// Tulis file diserialkan per berkas + nama tmp unik + rename atomik, agar
// penulisan bersamaan tidak saling menimpa atau meninggalkan file separuh.
const writeQueues = new Map();
function writeJson(file, data) {
  const previous = writeQueues.get(file) || Promise.resolve();
  const next = previous.catch(() => {}).then(async () => {
    await mkdir(dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
    await writeFile(tmp, JSON.stringify(data, null, 2));
    await rename(tmp, file);
  });
  writeQueues.set(file, next);
  return next;
}

// Mutex in-process untuk siklus baca-ubah-tulis daftar langganan. Tanpa ini,
// subscribe yang bersamaan dengan flush riwayat bisa saling menimpa walau
// penulisan filenya sendiri sudah diserialkan.
let subscribersLock = Promise.resolve();
function withSubscribersLock(fn) {
  const run = subscribersLock.catch(() => {}).then(fn);
  subscribersLock = run.catch(() => {});
  return run;
}

async function loadSubscribers() {
  const data = await readJson(SUBS_FILE, { subscribers: [] });
  // Migrasi lazy: record lama menjadi v2 di memori dan ikut tersimpan pada
  // penulisan berikutnya (subscribe/flush riwayat/unsubscribe).
  return migrateSubscribers(Array.isArray(data?.subscribers) ? data.subscribers : []);
}

// Cadangan sekali-jalan sebelum file langganan format lama (v1) pertama kali
// ditimpa hasil migrasi v2. Salinan disimpan di volume yang sama
// (push-subscribers.json.v1-backup.json + push-state.json.pre-v2-backup.json)
// dan tidak pernah ditimpa lagi, jadi data pra-migrasi selalu bisa dipulihkan
// manual bila migrasi bermasalah.
export async function backupFileOnce(file, backup) {
  try {
    await copyFile(file, backup, fsConstants.COPYFILE_EXCL);
    return true;
  } catch {
    return false; // backup sudah ada atau file sumber belum ada
  }
}

let preV2BackupDone = false;
async function backupBeforeV2Migration() {
  if (preV2BackupDone) return;
  preV2BackupDone = true;
  const existing = await readJson(SUBS_FILE, null);
  const list = Array.isArray(existing?.subscribers) ? existing.subscribers : [];
  if (!list.some((s) => s?.schemaVersion !== 2)) return; // sudah v2 / kosong
  const a = await backupFileOnce(SUBS_FILE, `${SUBS_FILE}.v1-backup.json`);
  const b = await backupFileOnce(STATE_FILE, `${STATE_FILE}.pre-v2-backup.json`);
  console.log(`[push] Cadangan pra-migrasi v2: langganan=${a ? 'dibuat' : 'sudah ada'}, state=${b ? 'dibuat' : 'sudah ada/tidak ada'}`);
}

async function saveSubscribers(subs) {
  await backupBeforeV2Migration();
  await writeJson(SUBS_FILE, { subscribers: subs, updatedAt: new Date().toISOString() });
}

async function loadState() {
  return normalizePushState(await readJson(STATE_FILE, {}));
}

async function saveState(state) {
  await writeJson(STATE_FILE, prunePushState(state));
}

/** Kunci penerima untuk state: hash endpoint, endpoint asli tidak disimpan. */
function recipientKey(sub) {
  return createHash('sha256').update(String(sub?.endpoint || '')).digest('hex').slice(0, 16);
}

function gate(sub, type, urgent, city, now) {
  return deliveryGate({ type, urgent, preferences: sub?.preferences, city: city || sub?.city, now });
}

// --- Riwayat: antrean flush per siklus ---
// Entri dikumpulkan selama satu siklus pemeriksa lalu ditulis sekali di
// bawah mutex, bukan baca-ubah-tulis per notifikasi. Bila proses mati
// sebelum flush, push sudah terkirim tetapi riwayatnya hilang — pilihan
// sadar demi menghindari race dan badai penulisan file.
const pendingHistory = new Map(); // endpoint -> entri kronologis
const pendingDeliveries = new Map(); // endpoint -> {at, kind} pengiriman berhasil terakhir
let historyCounter = 0;

/**
 * Catat pengiriman berhasil terakhir per langganan. Digabung ke flush
 * riwayat yang sama (satu tulis file per siklus), bukan tulis per push.
 */
function queueDelivery(sub, kind, now = Date.now()) {
  if (!sub?.endpoint) return;
  const previous = pendingDeliveries.get(sub.endpoint);
  if (previous && previous.at >= now) return;
  pendingDeliveries.set(sub.endpoint, { at: now, kind: kind || null });
}

export function _pendingCountsForTest() {
  return { history: pendingHistory.size, deliveries: pendingDeliveries.size };
}

function queueHistory(sub, payload, now = Date.now()) {
  if (!sub?.endpoint || !payload) return;
  const createdAt = new Date(now).toISOString();
  const entry = {
    id: `${createdAt}-${payload.tag || payload.type || 'peringatan'}-${++historyCounter}`,
    title: payload.title,
    body: payload.body,
    type: payload.type,
    city: payload.cityName || sub.city?.name || '',
    source: payload.source || '',
    reason: payload.reason || '',
    tag: payload.tag || '',
    createdAt
  };
  if (!pendingHistory.has(sub.endpoint)) pendingHistory.set(sub.endpoint, []);
  pendingHistory.get(sub.endpoint).push(entry);
}

export async function flushPendingHistory() {
  if (pendingHistory.size === 0 && pendingDeliveries.size === 0) return 0;
  const batch = new Map(pendingHistory);
  const deliveries = new Map(pendingDeliveries);
  pendingHistory.clear();
  pendingDeliveries.clear();
  return withSubscribersLock(async () => {
    const subs = await loadSubscribers();
    let updated = 0;
    for (const sub of subs) {
      const entries = batch.get(sub.endpoint);
      if (!entries?.length) continue;
      sub.history = appendHistoryEntries(sub.history, entries);
      updated++;
    }
    // Kesehatan langganan ikut flush yang sama: satu tulis file per siklus.
    const deliveryUpdated = applyDeliveryHealth(subs, deliveries);
    if (updated > 0 || deliveryUpdated > 0) await saveSubscribers(subs);
    return updated;
  });
}

/**
 * Kirim + catat riwayat bila berhasil. Hanya untuk peringatan nyata dari
 * pemeriksa/laporan; uji dan simulasi admin memakai sendPush langsung.
 */
async function kirimTercatat(sub, payload, ttlSeconds, { send = sendPush, now = Date.now(), recordHistory } = {}) {
  const ok = await send(sub, payload, ttlSeconds);
  if (ok !== false) {
    queueDelivery(sub, payload?.type, now);
    if (recordHistory) recordHistory(sub, payload);
    else queueHistory(sub, payload, now);
  }
  return ok;
}

// Cooldown per kota + penerima; kunci kota lama (sebelum v2) tetap dihormati
// sebagai lantai agar upgrade tidak mengirim ulang peringatan yang sama.
function cooldownAktif(stateMap, keyKota, sub, cooldownMs, now) {
  return isCooldownActive(stateMap[keyKota], cooldownMs, now) ||
    isCooldownActive(stateMap[recipientStateKey(keyKota, recipientKey(sub))], cooldownMs, now);
}

function tandaiCooldown(stateMap, keyKota, sub, now) {
  stateMap[recipientStateKey(keyKota, recipientKey(sub))] = now;
}

/**
 * Kirim payload per lokasi ke daftar entri {sub, location} dengan gerbang
 * preferensi/jam tenang dan cooldown per penerima:
 * - terkirim atau jenis dimatikan (final) -> cooldown ditandai
 * - dibungkam jam tenang atau gagal kirim -> cooldown TIDAK ditandai,
 *   supaya siklus berikutnya mencoba lagi selagi peringatan masih relevan
 */
async function kirimPerLokasi(entries, { stateMap, keyKota, cooldownMs, type, urgent = false, ttl, send, now, buatPayload, recordHistory }) {
  let sent = 0;
  for (const { sub, location } of entries) {
    if (stateMap && cooldownAktif(stateMap, keyKota, sub, cooldownMs, now)) continue;
    const keputusan = gate(sub, type, urgent, location, now);
    if (!keputusan.send) {
      if (keputusan.blockedBy === 'type' && stateMap) tandaiCooldown(stateMap, keyKota, sub, now);
      continue;
    }
    const ok = await kirimTercatat(sub, buatPayload(sub, location), ttl, { send, now, recordHistory });
    if (ok !== false) {
      sent++;
      if (stateMap) tandaiCooldown(stateMap, keyKota, sub, now);
    }
  }
  return sent;
}

// --- Handler HTTP (Web Request/Response standar, sama dengan function Vercel) ---
function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' }
  });
}

export async function pushPublicKeyHandler() {
  return jsonResponse({ publicKey: vapidPublicKey() || null });
}

export async function pushSubscribeHandler(request) {
  try {
    const body = await request.json();
    const validationError = validateSubscriptionInput(body);
    if (validationError) return jsonResponse({ error: validationError }, 400);

    const hasil = await withSubscribersLock(async () => {
      const subs = await loadSubscribers();
      const idx = subs.findIndex((s) => s.endpoint === body.subscription.endpoint);
      const record = buildSubscriptionRecord({
        existing: idx >= 0 ? subs[idx] : null,
        subscription: body.subscription,
        city: body.city,
        preferences: body.preferences,
        locations: body.locations
      });
      if (idx >= 0) subs[idx] = record;
      else subs.push(record);
      await saveSubscribers(subs);
      return { record, total: subs.length };
    });

    // Ringkasan tersimpan (tanpa endpoint/kunci) agar klien bisa menyinkronkan
    // UI dengan yang benar-benar diterima server, mis. locations terpotong batas.
    return jsonResponse({
      ok: true,
      total: hasil.total,
      schemaVersion: hasil.record.schemaVersion,
      city: hasil.record.city,
      locations: hasil.record.locations,
      preferences: hasil.record.preferences
    });
  } catch (err) {
    console.error('[push] Handler gagal:', err.message);
    return jsonResponse({ error: 'Terjadi kesalahan di server.' }, 500);
  }
}

export async function pushHistoryHandler(request) {
  try {
    const body = await request.json();
    const validationError = validateHistoryInput(body);
    if (validationError) return jsonResponse({ error: validationError }, 400);
    // Flush dulu agar peringatan yang baru terkirim siklus ini ikut terbaca.
    await flushPendingHistory().catch((err) => console.error('[push] Flush riwayat gagal:', err.message));
    const subs = await loadSubscribers();
    // Endpoint tak dikenal -> riwayat kosong, bukan 404: tidak membocorkan
    // apakah endpoint tertentu terdaftar. Endpoint sendiri adalah rahasia
    // perangkat; hanya pemiliknya yang bisa meminta riwayatnya.
    return jsonResponse({ ok: true, history: historyForEndpoint(subs, body.endpoint) });
  } catch (err) {
    console.error('[push] Handler gagal:', err.message);
    return jsonResponse({ error: 'Terjadi kesalahan di server.' }, 500);
  }
}

/**
 * Kesehatan langganan perangkat pemanggil sendiri: terdaftar atau tidak,
 * kapan pengiriman berhasil terakhir tercatat. Hanya endpoint itu yang
 * dibaca; respons tidak memuat endpoint/kunci.
 */
export async function pushSubscriptionHealthHandler(request, deps = {}) {
  try {
    const body = await request.json();
    const validationError = validateHistoryInput(body);
    if (validationError) return jsonResponse({ error: validationError }, 400);
    await flushPendingHistory().catch((err) => console.error('[push] Flush riwayat gagal:', err.message));
    const subs = deps.subscribers
      ? migrateSubscribers(deps.subscribers)
      : await (deps.loadSubscribers || loadSubscribers)();
    return jsonResponse({ ok: true, health: subscriptionHealthForEndpoint(subs, body.endpoint) });
  } catch (err) {
    console.error('[push] Handler gagal:', err.message);
    return jsonResponse({ error: 'Terjadi kesalahan di server.' }, 500);
  }
}

// Uji alarm mandiri: batas ketat per endpoint (3/jam) dan per IP (10/jam)
// di handler, di luar batas per IP lapisan server.mjs.
export function createSelfTestLimiters() {
  return {
    perEndpoint: createRateLimiter({ max: 3, windowMs: 60 * 60 * 1000 }),
    perIp: createRateLimiter({ max: 10, windowMs: 60 * 60 * 1000 })
  };
}
const selfTestLimiters = createSelfTestLimiters();

export function payloadUjiMandiri() {
  return {
    title: '🧪 UJI ALARM GeoSiaga — bukan peringatan nyata',
    body: 'Ini uji alarm mandiri dari Pengaturan Notifikasi perangkat Anda. Tidak ada bencana sungguhan. Alarm berbunyi agar Anda bisa memastikan notifikasi darurat terdengar.',
    tag: 'uji-mandiri',
    type: 'uji-mandiri',
    url: '/?alarm=1',
    vibrate: ALARM_VIBRATE,
    requireInteraction: true,
    urgent: true,
    level: 'urgent'
  };
}

/**
 * POST /api/push/self-test {endpoint}
 * Hanya mengirim SATU payload uji berlabel jelas ke endpoint pemanggil
 * sendiri yang sudah terdaftar. Tidak ada isi bebas, tidak bisa diarahkan
 * ke orang lain, tidak dicatat sebagai riwayat peringatan nyata, dan
 * tidak diulang otomatis seperti alarm darurat sungguhan.
 */
export async function pushSelfTestHandler(request, deps = {}) {
  try {
    const body = await request.json();
    const validationError = validateHistoryInput(body);
    if (validationError) return jsonResponse({ ok: false, error: validationError }, 400);

    const now = deps.now ?? Date.now();
    const limiters = deps.limiters || selfTestLimiters;
    const ip = deps.ip || clientIpFromHeaders(
      Object.fromEntries(request.headers.entries()),
      null,
      { trustProxy: String(process.env.TRUST_PROXY || '').trim() !== '0' }
    );
    const endpointKey = createHash('sha256').update(body.endpoint).digest('hex').slice(0, 16);
    const byEndpoint = limiters.perEndpoint.check(endpointKey, now);
    const byIp = limiters.perIp.check(ip, now);
    if (!byEndpoint.allowed || !byIp.allowed) {
      const retryAfter = Math.max(byEndpoint.retryAfterSec, byIp.retryAfterSec);
      return jsonResponse({
        ok: false,
        error: 'Uji alarm terlalu sering. Coba lagi nanti.',
        retryAfter
      }, 429);
    }

    const subs = deps.subscribers
      ? migrateSubscribers(deps.subscribers)
      : await (deps.loadSubscribers || loadSubscribers)();
    const sub = subs.find((s) => s.endpoint === body.endpoint);
    if (!sub) {
      return jsonResponse({
        ok: false,
        error: 'Perangkat ini belum terdaftar di server. Daftar ulang notifikasi lalu coba lagi.'
      }, 404);
    }
    const send = deps.send || sendPush;
    if (!deps.send && !(vapidPublicKey() && vapidPrivateKey())) {
      return jsonResponse({ ok: false, error: 'Push belum aktif di server (VAPID belum dikonfigurasi).' }, 503);
    }

    const ok = await send(sub, payloadUjiMandiri(), 600);
    if (ok === false) {
      return jsonResponse({
        ok: false,
        error: 'Uji alarm gagal dikirim. Langganan mungkin kedaluwarsa — daftar ulang notifikasi lalu coba lagi.'
      }, 502);
    }
    // Bukti pengiriman berhasil tercatat sebagai kesehatan langganan,
    // tetapi TIDAK masuk riwayat peringatan nyata.
    queueDelivery(sub, 'uji-mandiri', now);
    await (deps.flushDelivery || flushPendingHistory)()
      .catch((err) => console.error('[push] Flush kesehatan langganan gagal:', err.message));
    console.log('[push] Uji alarm mandiri terkirim ke satu perangkat');
    return jsonResponse({ ok: true, pesan: 'Uji alarm terkirim ke perangkat ini.', sentAt: new Date(now).toISOString() });
  } catch (err) {
    console.error('[push] Handler gagal:', err.message);
    return jsonResponse({ ok: false, error: 'Terjadi kesalahan di server.' }, 500);
  }
}

function payloadUjiAlarm() {
  return {
    title: '🚨 UJI ALARM DARURAT GeoSiaga',
    body: 'Ini notifikasi uji manual. Alarm akan berbunyi terus sampai Anda menekan Hentikan Alarm.',
    tag: 'uji-alarm',
    url: '/?alarm=1',
    vibrate: ALARM_VIBRATE,
    requireInteraction: true,
    urgent: true,
    level: 'urgent'
  };
}

export async function pushTestHandler(request) {
  // Uji alarm mengirim ke SEMUA langganan, jadi wajib kunci admin yang sama
  // dengan simulasi (header x-sim-key). Tanpa kunci, endpoint dimatikan.
  // Uji admin sengaja melewati preferensi/jam tenang dan tidak masuk riwayat.
  if (!String(process.env.PUSH_SIM_KEY || '').trim()) {
    return jsonResponse({ ok: false, pesan: 'Uji push belum aktif: set PUSH_SIM_KEY di environment' }, 503);
  }
  if (!isAuthorizedAdmin(request, process.env.PUSH_SIM_KEY)) {
    return jsonResponse({ ok: false, pesan: 'Kunci admin salah' }, 401);
  }
  const subs = await loadSubscribers();
  if (subs.length === 0) {
    return jsonResponse({ ok: false, pesan: 'Belum ada langganan' }, 404);
  }
  let ok = 0;
  for (const sub of subs) {
    const sukses = await sendPush(sub, payloadUjiAlarm(), 600);
    if (sukses) { ok++; queueDelivery(sub, 'uji-admin'); }
    ulangiAlarmDarurat(sub, payloadUjiAlarm());
  }
  await flushPendingHistory().catch(() => {});
  console.log(`[push] Uji manual: terkirim ${ok} dari ${subs.length} langganan`);
  return jsonResponse({ ok: true, terkirim: ok, total: subs.length });
}

export async function pushStatusHandler(deps = {}) {
  // Ringkasan untuk pemantauan: jumlah langganan, heartbeat watcher, dan
  // kesehatan terakhir per sumber. Tidak memuat endpoint/kunci siapa pun,
  // dan URL webhook admin tidak pernah ditampilkan (hanya terkonfigurasi/tidak).
  const subs = deps.subscribers
    ? migrateSubscribers(deps.subscribers)
    : await (deps.loadSubscribers || loadSubscribers)();
  const state = deps.state || await (deps.loadState || loadState)();
  // Kesehatan tersimpan dipulihkan sekali agar status setelah restart tetap
  // menunjukkan riwayat terakhir (dengan waktu aslinya, jadi basi terlihat basi).
  if (!healthRestored && state?.health) {
    healthTracker.restore(state.health);
    healthRestored = true;
  }
  const tracker = deps.healthTracker || healthTracker;
  const health = tracker.snapshot({ intervalMinutes: intervalMenit() });
  // Probe BMKG sesaat untuk field lama; sengaja TIDAK dicatat ke kesehatan
  // watcher agar probe yang berhasil tidak menutupi watcher yang mati.
  let gempaDiUmpan = null;
  let gempaTerbaru = null;
  try {
    const probe = deps.probeBmkg
      ? await deps.probeBmkg()
      : await (async () => {
          const res = await fetch('https://data.bmkg.go.id/DataMKG/TEWS/gempaterkini.json', { signal: AbortSignal.timeout(8000) });
          if (!res.ok) return null;
          const daftar = (await res.json())?.Infogempa?.gempa || [];
          const g = daftar[0];
          return {
            count: daftar.length,
            latest: g ? `${g.Tanggal} ${g.Jam} M${g.Magnitude} ${g.Wilayah}` : null
          };
        })();
    if (probe) {
      gempaDiUmpan = probe.count ?? null;
      gempaTerbaru = probe.latest ?? null;
    }
  } catch { /* biarkan null bila BMKG tidak terjangkau */ }
  const kotaUnik = new Set();
  let totalLokasi = 0;
  for (const sub of subs) {
    for (const location of subscriberLocations(sub)) {
      kotaUnik.add(cityKey(location));
      totalLokasi++;
    }
  }
  return jsonResponse({
    langganan: subs.length,
    kota: kotaUnik.size,
    lokasiTerdaftar: totalLokasi,
    skemaLangganan: 2,
    gempaDiUmpanBmkg: gempaDiUmpan,
    gempaTerbaru,
    gempaPernahDikirim: (state.sentQuakes || []).length,
    diperbarui: new Date().toISOString(),
    vapid: Boolean(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY),
    intervalMenit: intervalMenit(),
    watcher: health.watcher,
    sumber: health.sumber,
    cadangan: health.cadangan
      ? { ...health.cadangan, retensi: backupRetention() }
      : { terakhir: null, dibuat: [], dilewati: [], dipangkas: [], kesalahan: [], retensi: backupRetention() },
    webhookAdminTerkonfigurasi: adminWebhook.configured()
  });
}

export async function pushUnsubscribeHandler(request) {
  try {
    const body = await request.json();
    if (!body?.endpoint || typeof body.endpoint !== 'string' || body.endpoint.length > 2048) {
      return jsonResponse({ error: 'endpoint wajib diisi' }, 400);
    }
    await withSubscribersLock(async () => {
      const subs = (await loadSubscribers()).filter((s) => s.endpoint !== body.endpoint);
      await saveSubscribers(subs);
    });
    return jsonResponse({ ok: true });
  } catch (err) {
    console.error('[push] Handler gagal:', err.message);
    return jsonResponse({ error: 'Terjadi kesalahan di server.' }, 500);
  }
}

// --- Pengiriman push ---
let webpushReady = false;

function ensureWebpush() {
  if (webpushReady) return true;
  const pub = vapidPublicKey();
  const priv = vapidPrivateKey();
  if (!pub || !priv) {
    console.log('[push] VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY belum diset — push dimatikan');
    return false;
  }
  webpush.setVapidDetails(vapidSubject(), pub, priv);
  webpushReady = true;
  return true;
}

async function sendPush(sub, payload, ttlSeconds = 3600) {
  if (!ensureWebpush()) return false;
  try {
    await webpush.sendNotification(
      { endpoint: sub.endpoint, keys: sub.keys },
      JSON.stringify(payload),
      // TTL: berapa lama pesan boleh mengantre saat perangkat offline (detik).
      // Gempa 1 jam, hujan/karhutla 6 jam, tsunami 6 jam — supaya peringatan
      // kedaluwarsa tidak muncul sebagai "baru" saat sinyal kembali.
      { TTL: ttlSeconds }
    );
    return true;
  } catch (err) {
    if (err.statusCode === 404 || err.statusCode === 410) {
      // Langganan kedaluwarsa — hapus (di bawah mutex agar tidak menimpa
      // subscribe/flush riwayat yang bersamaan).
      await withSubscribersLock(async () => {
        const subs = (await loadSubscribers()).filter((s) => s.endpoint !== sub.endpoint);
        await saveSubscribers(subs);
      }).catch(() => {});
      console.log('[push] Langganan kedaluwarsa dihapus');
    } else if (err.statusCode === 429) {
      console.log('[push] Rate limit dari push service, coba lagi nanti');
    } else {
      // 400/403 biasanya langganan sudah tidak valid (browser ganti kunci / uninstall)
      let host = '?';
      try { host = new URL(sub.endpoint).host; } catch {}
      console.error(`[push] Gagal kirim (HTTP ${err.statusCode ?? '?'} ke ${host}): ${err.message}`);
      // 400/403 sering kesalahan VAPID/payload sisi server: JANGAN hapus
      // langganan, hanya 404/410 yang berarti langganan benar-benar mati.
    }
    return false;
  }
}

const ALARM_VIBRATE = [500, 200, 500, 200, 500, 200, 500];

// --- Alarm darurat berbunyi berulang otomatis (tanpa pengaturan apa pun di HP) ---
// Pengulangan adalah bagian dari alarm awal yang sudah melewati gerbang
// preferensi/jam tenang, jadi tidak digerbang ulang dan tidak dicatat
// sebagai entri riwayat terpisah.
function alarmRepeatConfig() {
  const n = Number.parseInt(String(process.env.PUSH_ALARM_REPEAT ?? '').trim(), 10);
  return {
    count: Number.isFinite(n) ? n : 4, // 0 = matikan pengulangan
    sec: Number.parseInt(String(process.env.PUSH_ALARM_REPEAT_SEC ?? '').trim(), 10) || 40,
  };
}

function ulangiAlarmDarurat(sub, payload, send = sendPush) {
  if (!payload.urgent || !payload.tag) return;
  const { count, sec } = alarmRepeatConfig();
  if (count <= 0) return;
  const ttl = payload.tag.startsWith('tsunami-') ? 21600 : 3600;
  console.log(`[push] Alarm "${payload.tag}" akan dibunyikan ulang ${count}x tiap ${sec} detik`);
  for (let i = 1; i <= count; i++) {
    setTimeout(() => {
      send(sub, { ...payload, renotify: true }, ttl);
    }, i * sec * 1000);
  }
}

// --- Pemeriksa 1: Gempa BMKG (termasuk revisi tsunami/magnitudo) ---
export function buildQuakePayloads(quake, subscriber, location = subscriber?.city, decision, revision = null) {
  const city = location || subscriber.city;
  const hasil = decision || quakeAlertDecision(quake, city);
  const distance = hasil.distanceKm;
  const m = quake.magnitude;
  // Perkiraan guncangan hanya memperkaya ALASAN; keputusan kirim/tidak
  // tetap sepenuhnya dari quakeAlertDecision (anti-false-alarm tidak
  // berubah). Data kedalaman/jarak hilang -> tidak ada klaim MMI.
  const mmiEstimate = estimateMmi({
    magnitude: m,
    depth: quake.depth,
    distanceKm: distance
  });
  const mmiReason = mmiEstimate
    ? ` Perkiraan guncangan di ${city.name}: ${formatMmiEstimate(mmiEstimate)}.`
    : '';
  const reason = `${revision ? `${revision.reason}. ${hasil.reason}` : hasil.reason}${mmiReason}`;
  const payloads = [];
  if (hasil.tsunami) {
    payloads.push({
      title: `⚠️ PERINGATAN TSUNAMI — Gempa M${m.toFixed(1)}`,
      body: `${revision ? `Pembaruan BMKG: ${revision.reason}. ` : ''}${quake.wilayah} • Kedalaman ${quake.depth} • ${quake.potensi}. Segera menjauhi pantai dan menuju tempat tinggi! (${Math.round(distance)} km dari ${city.name})`,
      tag: `tsunami-${quake.id}`,
      type: 'tsunami',
      cityName: city.name,
      url: '/?alarm=1',
      vibrate: ALARM_VIBRATE,
      requireInteraction: true,
      urgent: true,
      level: 'urgent',
      renotify: Boolean(revision),
      reason,
      source: 'BMKG'
    });
  }

  payloads.push({
    title: `🚨 ${revision ? 'Pembaruan ' : ''}Gempa M${m.toFixed(1)} — ${quake.wilayah}`,
    body: `${revision ? `Pembaruan BMKG: ${revision.reason}. ` : ''}Kedalaman ${quake.depth} • ${Math.round(distance)} km dari ${city.name}${city.province ? `, ${city.province}` : ''} • ${quake.potensi || 'Potensi tsunami belum diketahui'}. Kenapa Anda menerima ini: ${reason}`.trim(),
    tag: `gempa-${quake.id}`,
    type: 'gempa',
    cityName: city.name,
    url: m >= 6 ? '/?alarm=1' : '/',
    vibrate: ALARM_VIBRATE,
    requireInteraction: true,
    urgent: m >= 6,
    level: m >= 6 ? 'urgent' : 'alert',
    renotify: Boolean(revision),
    reason,
    source: 'BMKG'
  });

  return payloads;
}

async function fetchFeltQuakes() {
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch('https://data.bmkg.go.id/DataMKG/TEWS/gempaterkini.json', {
      signal: controller.signal,
      headers: { Accept: 'application/json' }
    });
    if (!res.ok) throw new Error(`BMKG ${res.status}`);
    const data = await res.json();
    healthTracker.recordSource('bmkg', true);
    return (data?.Infogempa?.gempa || []).map((g) => {
      const [latStr, lonStr] = (g.Coordinates || '0,0').split(',');
      return {
        id: `${g.Tanggal}_${g.Jam}_${g.Coordinates}`,
        tanggal: g.Tanggal,
        jam: g.Jam,
        epoch: parseBmkgEpoch(g.Tanggal, g.Jam),
        lat: parseFloat(latStr) || 0,
        lon: parseFloat(lonStr) || 0,
        magnitude: parseFloat(g.Magnitude) || 0,
        depth: g.Kedalaman || '-',
        wilayah: g.Wilayah || 'Indonesia',
        potensi: g.Potensi || 'Potensi tsunami belum diketahui',
        dirasakan: g.Dirasakan || '-'
      };
    });
  } catch (err) {
    healthTracker.recordSource('bmkg', false, { error: err });
    throw err;
  } finally {
    clearTimeout(t);
  }
}

/**
 * Gempa dievaluasi ke semua lokasi favorit, tetapi satu endpoint menerima
 * paling banyak SATU payload per kejadian: lokasi paling relevan dipilih
 * (tsunami: terdekat; selain itu rasio jarak/radius terkecil), dan payload
 * tsunami didahulukan dari payload gempa. Bila jenis tsunami dimatikan
 * tetapi gempa aktif, payload gempa yang dikirim, dan sebaliknya.
 *
 * State revisi: state.quakeAlerts[eventKey].recipients[hash] menyimpan
 * versi {magnitude, tsunami} terakhir yang diterima/ditolak-final tiap
 * penerima. Revisi tsunami-baru / magnitudo naik >= 0,5 memicu ulang hanya
 * ke penerima yang versi lamanya memenuhi pemicu. Penerima yang dibungkam
 * jam tenang atau gagal kirim tidak dicatat, jadi siklus berikutnya
 * mencoba lagi selagi kejadian masih segar.
 *
 * Kompatibilitas: kejadian yang hanya ada di sentQuakes lama (tanpa
 * quakeAlerts) dianggap sudah terkirim ke semua; siklus pertama hanya
 * mencatat baseline versi saat itu, revisi berikutnya bisa memicu ulang.
 */
export async function checkEarthquakes(state, send = sendPush, deps = {}) {
  Object.assign(state, normalizePushState(state));
  const now = deps.now ?? Date.now();
  const quakes = deps.quakes ?? await fetchFeltQuakes();
  const subs = deps.subscribers ? migrateSubscribers(deps.subscribers) : await loadSubscribers();
  if (subs.length === 0) return 0;

  let sent = 0;
  for (const q of quakes) {
    if (!(Number(q.magnitude) >= 5) || !isQuakeFresh(q, now)) continue;
    const eventKey = quakeEventKey(q);
    if (!eventKey) continue;
    const tsunami = hasTsunamiPotential(q.potensi);

    let entry = state.quakeAlerts[eventKey];
    if (!entry && state.sentQuakes.includes(q.id)) {
      // State lama: sudah pernah dikirim, versi sebelumnya tidak diketahui.
      // Catat baseline sekarang; jangan kirim ulang peringatan yang sama.
      state.quakeAlerts[eventKey] = {
        id: q.id, magnitude: q.magnitude, tsunami, updatedAt: now, legacy: true, recipients: {}
      };
      continue;
    }
    if (!entry || typeof entry !== 'object') {
      entry = { id: q.id, magnitude: q.magnitude, tsunami, updatedAt: now, recipients: {} };
      state.quakeAlerts[eventKey] = entry;
    }
    if (!entry.recipients || typeof entry.recipients !== 'object') entry.recipients = {};

    let deliveredAny = false;
    let pending = false;

    for (const sub of subs) {
      const key = recipientKey(sub);
      const previous = entry.recipients[key];
      let revision = null;
      if (previous) {
        revision = quakeRevisionDecision(previous, q, { now });
        if (!revision.retrigger) continue;
      } else if (entry.legacy) {
        revision = quakeRevisionDecision(
          { magnitude: entry.magnitude, tsunami: entry.tsunami }, q, { now }
        );
        if (!revision.retrigger) continue;
      }

      const candidates = subscriberLocations(sub)
        .map((location) => ({ location, decision: quakeAlertDecision(q, location, { now }) }))
        .filter((candidate) => candidate.decision.send)
        .sort((a, b) => {
          const score = (c) => c.decision.tsunami
            ? c.decision.distanceKm
            : c.decision.distanceKm / Math.max(1, c.decision.radiusKm);
          return score(a) - score(b);
        });
      if (candidates.length === 0) continue; // di luar radius semua lokasi

      let outcome = 'final'; // semua payload ditolak jenis yang dimatikan
      let attempted = false;
      for (const candidate of candidates) {
        const payloads = buildQuakePayloads(q, sub, candidate.location, candidate.decision, revision);
        for (const payload of payloads) {
          const keputusan = gate(sub, payload.type, payload.urgent, candidate.location, now);
          if (!keputusan.send) {
            if (keputusan.blockedBy === 'quiet' && outcome !== 'delivered') outcome = 'pending';
            continue;
          }
          attempted = true;
          const ok = await kirimTercatat(sub, payload, payload.type === 'tsunami' ? 21600 : 3600, {
            send, now, recordHistory: deps.recordHistory
          });
          if (ok !== false) {
            deliveredAny = true;
            sent++;
            outcome = 'delivered';
            ulangiAlarmDarurat(sub, payload, send);
          } else {
            outcome = 'pending'; // gagal kirim: coba lagi siklus berikutnya
          }
          break; // satu payload per endpoint per kejadian
        }
        if (attempted) break;
      }

      if (outcome === 'pending') {
        pending = true;
      } else {
        // Terkirim atau ditolak final oleh preferensi: catat versi ini agar
        // peringatan yang sama tidak diulang, revisi berikutnya terdeteksi.
        entry.recipients[key] = { magnitude: q.magnitude, tsunami, at: now };
      }
    }

    entry.id = q.id;
    entry.updatedAt = now;
    if (!(entry.legacy && pending)) {
      // Baseline hanya maju bila tidak ada penerima legacy yang masih
      // menunggu; kalau maju, pemicu revisi untuk mereka hilang.
      entry.magnitude = q.magnitude;
      entry.tsunami = tsunami;
      if (!pending) delete entry.legacy;
    }
    if ((deliveredAny || !pending) && !state.sentQuakes.includes(q.id)) {
      state.sentQuakes.push(q.id);
    }
  }

  state.sentQuakes = state.sentQuakes.slice(-200);
  return sent;
}

// --- Pemeriksa 2: Hujan sangat lebat per lokasi favorit ---
async function fetchMaxHourlyRain(lat, lon) {
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&hourly=precipitation&forecast_days=2&timezone=auto`;
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`Open-Meteo ${res.status}`);
    const data = await res.json();
    const times = data?.hourly?.time || [];
    const rain = data?.hourly?.precipitation || [];
    const now = Date.now();
    let max = 0;
    for (let i = 0; i < times.length; i++) {
      // Waktu Open-Meteo adalah waktu lokal kota; ubah ke epoch memakai
      // utc_offset_seconds agar tidak tergantung zona waktu server.
      const epoch = parseOpenMeteoLocalEpoch(times[i], data?.utc_offset_seconds);
      if (epoch !== null && epoch >= now - 3600 * 1000 && epoch - now <= 6 * 3600 * 1000) {
        const value = Number(rain[i]);
        if (Number.isFinite(value)) max = Math.max(max, value);
      }
    }
    recordOpenMeteo(true);
    return max; // mm/jam maksimum 6 jam ke depan
  } catch (err) {
    recordOpenMeteo(false, err);
    throw err;
  } finally {
    clearTimeout(t);
  }
}

export async function checkHeavyRain(state, send = sendPush, deps = {}) {
  Object.assign(state, normalizePushState(state));
  const now = deps.now ?? Date.now();
  const subs = deps.subscribers ? migrateSubscribers(deps.subscribers) : await loadSubscribers();
  if (subs.length === 0) return 0;
  const fetchRain = deps.fetchRain || fetchMaxHourlyRain;

  const THRESHOLD_MM = 10; // mm/jam
  const COOLDOWN_MS = 6 * 3600 * 1000;
  let sent = 0;

  for (const group of groupSubscribersByLocation(subs).values()) {
    const perluCek = group.entries.some(
      ({ sub }) => !cooldownAktif(state.lastRainWarn, group.key, sub, COOLDOWN_MS, now)
    );
    if (!perluCek) continue;

    const maxRain = await fetchRain(group.city.lat, group.city.lon);
    const decision = heavyRainDecision(maxRain, THRESHOLD_MM);
    if (!decision.send) continue;
    sent += await kirimPerLokasi(group.entries, {
      stateMap: state.lastRainWarn,
      keyKota: group.key,
      cooldownMs: COOLDOWN_MS,
      type: 'hujan',
      ttl: 21600,
      send,
      now,
      recordHistory: deps.recordHistory,
      buatPayload: (sub, location) => ({
        title: `🌧️ Peringatan Hujan Sangat Lebat — ${location.name}`,
        body: `Prakiraan hujan ekstrem hingga ${maxRain} mm/jam dalam 6 jam ke depan. Waspada banjir/longsor, hindari bantaran sungai dan titik rawan. Kenapa Anda menerima ini: ${decision.reason}.`,
        tag: `hujan-${group.key}`,
        type: 'hujan',
        cityName: location.name,
        url: '/',
        vibrate: ALARM_VIBRATE,
        requireInteraction: true,
        reason: decision.reason,
        source: 'Open-Meteo'
      })
    });
  }
  return sent;
}

// --- Pemeriksa 3: Bakal hujan di lokasi favorit (prakiraan) ---
async function fetchRainOutlook(lat, lon) {
  try {
    const res = await fetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&hourly=precipitation_probability,precipitation&forecast_days=2&timezone=auto`,
      { signal: AbortSignal.timeout(8000) }
    );
    if (!res.ok) { recordOpenMeteo(false, `Open-Meteo ${res.status}`); return null; }
    const data = await res.json();
    recordOpenMeteo(true); // berhasil walau tidak ada hujan yang diprakirakan
    const h = data?.hourly || {};
    const zona = zoneLabelForTimezone(data?.timezone) || 'waktu setempat';
    const minProb = Number.parseInt(String(process.env.PUSH_RAIN_PROB || '').trim(), 10) || 60;
    const now = Date.now();
    for (let i = 0; i < (h.time || []).length; i++) {
      const epoch = parseOpenMeteoLocalEpoch(h.time[i], data?.utc_offset_seconds);
      if (epoch === null || epoch < now - 3600 * 1000 || epoch - now > 12 * 3600 * 1000) continue;
      const prob = h.precipitation_probability?.[i] ?? 0;
      const mm = h.precipitation?.[i] ?? 0;
      if (prob >= minProb || mm >= 0.5) {
        return { jam: String(h.time[i]).slice(11, 16), zona, prob, mm, minProb };
      }
    }
  } catch (err) { recordOpenMeteo(false, err); return null; }
  return null;
}

export async function checkRainIncoming(state, send = sendPush, deps = {}) {
  Object.assign(state, normalizePushState(state));
  const now = deps.now ?? Date.now();
  const subs = deps.subscribers ? migrateSubscribers(deps.subscribers) : await loadSubscribers();
  if (subs.length === 0) return 0;
  const fetchOutlook = deps.fetchOutlook || fetchRainOutlook;
  const COOLDOWN_MS = 4 * 3600 * 1000; // jangan spam lebih dari sekali 4 jam per lokasi+penerima
  let sent = 0;

  for (const group of groupSubscribersByLocation(subs).values()) {
    const perluCek = group.entries.some(
      ({ sub }) => !cooldownAktif(state.lastRainStart, group.key, sub, COOLDOWN_MS, now)
    );
    if (!perluCek) continue;
    const out = await fetchOutlook(group.city.lat, group.city.lon);
    if (!out) continue;
    sent += await kirimPerLokasi(group.entries, {
      stateMap: state.lastRainStart,
      keyKota: group.key,
      cooldownMs: COOLDOWN_MS,
      type: 'hujan',
      ttl: 14400,
      send,
      now,
      recordHistory: deps.recordHistory,
      buatPayload: (sub, location) => ({
        title: `🌧️ Bakal Hujan di ${location.name}`,
        body: `Prakiraan hujan mulai sekitar pukul ${out.jam} ${out.zona} (peluang ${out.prob}%, curah prakiraan ${out.mm} mm/jam). Siapkan payung dan hati-hati jalan licin. Kenapa Anda menerima ini: peluang mencapai ambang ${out.minProb}% atau curah prakiraan mencapai 0,5 mm/jam dalam 12 jam ke depan (sumber Open-Meteo).`,
        tag: `hujan-mulai-${group.key}`,
        type: 'hujan',
        cityName: location.name,
        url: '/',
        vibrate: [300, 100, 300],
        requireInteraction: false,
        reason: `Peluang hujan ${out.prob}% mencapai ambang ${out.minProb}% dalam 12 jam ke depan (sumber Open-Meteo)`,
        source: 'Open-Meteo'
      })
    });
  }
  return sent;
}

// --- Pemeriksa 4: Kualitas udara berubah (segar / tidak sehat) per lokasi ---
async function fetchCityAqi(lat, lon) {
  try {
    const res = await fetch(
      `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat}&longitude=${lon}&current=european_aqi&timezone=auto`,
      { signal: AbortSignal.timeout(8000) }
    );
    if (!res.ok) { recordOpenMeteo(false, `Open-Meteo ${res.status}`); return null; }
    const aqi = (await res.json())?.current?.european_aqi;
    if (aqi == null) { recordOpenMeteo(false, 'Open-Meteo: data AQI kosong'); return null; }
    recordOpenMeteo(true);
    const label = aqi <= 20 ? 'Baik' : aqi <= 40 ? 'Cukup' : aqi <= 60 ? 'Sedang' : aqi <= 80 ? 'Tidak sehat' : aqi <= 100 ? 'Sangat tidak sehat' : 'Berbahaya';
    return { aqi: Math.round(aqi), label };
  } catch (err) { recordOpenMeteo(false, err); return null; }
}

export async function checkAir(state, send = sendPush, deps = {}) {
  Object.assign(state, normalizePushState(state));
  const now = deps.now ?? Date.now();
  const subs = deps.subscribers ? migrateSubscribers(deps.subscribers) : await loadSubscribers();
  if (subs.length === 0) return 0;
  const fetchAir = deps.fetchAir || fetchCityAqi;
  const COOLDOWN_MS = 6 * 3600 * 1000;
  const batasBuruk = Number.parseInt(String(process.env.PUSH_AIR_BAD || '').trim(), 10) || 60;
  let sent = 0;

  for (const group of groupSubscribersByLocation(subs).values()) {
    // State kategori per lokasi+penerima; kunci kota lama dipakai sebagai
    // nilai awal agar upgrade tidak mengirim ulang kategori yang sama.
    const prevUntuk = (sub) =>
      state.lastAir[recipientStateKey(group.key, recipientKey(sub))] || state.lastAir[group.key] || null;
    const perluCek = group.entries.some(({ sub }) => {
      const prev = prevUntuk(sub);
      return !prev || now - prev.ts >= COOLDOWN_MS;
    });
    if (!perluCek) continue;

    const air = await fetchAir(group.city.lat, group.city.lon);
    if (!air) continue;
    const burukSekarang = air.aqi >= batasBuruk;
    const segarSekarang = air.label === 'Baik';
    const catBaru = burukSekarang ? 'buruk' : segarSekarang ? 'segar' : 'sedang';

    for (const { sub, location } of group.entries) {
      const stateKey = recipientStateKey(group.key, recipientKey(sub));
      const prev = prevUntuk(sub);
      if (prev && now - prev.ts < COOLDOWN_MS) continue;
      if (prev && prev.cat === catBaru) {
        state.lastAir[stateKey] = { cat: catBaru, ts: now };
        continue;
      }
      let payload = null;
      if (burukSekarang) {
        payload = {
          title: `😷 Udara Tidak Sehat di ${location.name}`,
          body: `Indeks kualitas udara Eropa (European AQI) ${air.aqi} (${air.label}); skala ini berbeda dari US AQI di aplikasi. Batasi aktivitas di luar ruangan dan gunakan masker bila perlu.`,
          tag: `udara-buruk-${group.key}`,
          reason: `European AQI ${air.aqi} mencapai ambang udara buruk ${batasBuruk} dan kategorinya berubah dari pemeriksaan sebelumnya (sumber Open-Meteo)`,
          source: 'Open-Meteo'
        };
      } else if (segarSekarang) {
        payload = {
          title: `🍃 Udara Segar di ${location.name}`,
          body: `Indeks kualitas udara Eropa (European AQI) ${air.aqi} (${air.label}); skala ini berbeda dari US AQI di aplikasi. Waktu yang tepat untuk aktivitas dan olahraga di luar ruangan.`,
          tag: `udara-segar-${group.key}`,
          reason: `Kategori European AQI berubah menjadi Baik (${air.aqi}) dari pemeriksaan sebelumnya (sumber Open-Meteo)`,
          source: 'Open-Meteo'
        };
      }
      if (!payload) {
        state.lastAir[stateKey] = { cat: catBaru, ts: now };
        continue;
      }
      const keputusan = gate(sub, 'udara', false, location, now);
      if (!keputusan.send) {
        // Jenis dimatikan = final, catat kategori. Jam tenang = tunda,
        // kategori lama dipertahankan agar siklus berikutnya mencoba lagi.
        if (keputusan.blockedBy === 'type') state.lastAir[stateKey] = { cat: catBaru, ts: now };
        continue;
      }
      const ok = await kirimTercatat(sub, {
        ...payload,
        body: `${payload.body} Kenapa Anda menerima ini: ${payload.reason}.`,
        type: 'udara',
        cityName: location.name,
        url: '/',
        vibrate: [300, 100, 300],
        requireInteraction: false
      }, 10800, { send, now, recordHistory: deps.recordHistory });
      if (ok !== false) {
        sent++;
        state.lastAir[stateKey] = { cat: catBaru, ts: now };
      }
    }
  }
  return sent;
}

// --- Pemeriksa 5: Karhutla dekat lokasi favorit (NASA FIRMS) ---
async function fetchFirmsHotspots() {
  const key = process.env.FIRMS_MAP_KEY;
  if (!key) {
    healthTracker.markNotConfigured('nasa-firms');
    return [];
  }
  const url = `https://firms.modaps.eosdis.nasa.gov/api/area/csv/${key}/VIIRS_SNPP_NRT/94.5,-11.5,141.5,7.5/1`;
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      healthTracker.recordSource('nasa-firms', false, { error: `NASA FIRMS ${res.status}` });
      return [];
    }
    const csv = await res.text();
    healthTracker.recordSource('nasa-firms', true); // berhasil, walau 0 titik panas
    const lines = csv.trim().split('\n');
    if (lines.length < 2) return [];
    const cols = lines[0].split(',');
    const iLat = cols.indexOf('latitude');
    const iLon = cols.indexOf('longitude');
    const iConf = cols.indexOf('confidence');
    const out = [];
    for (let i = 1; i < lines.length; i++) {
      const v = lines[i].split(',');
      out.push({ lat: parseFloat(v[iLat]), lon: parseFloat(v[iLon]), conf: v[iConf] });
    }
    return out;
  } catch (err) {
    healthTracker.recordSource('nasa-firms', false, { error: err });
    return [];
  } finally {
    clearTimeout(t);
  }
}

export async function checkWildfires(state, send = sendPush, deps = {}) {
  Object.assign(state, normalizePushState(state));
  const now = deps.now ?? Date.now();
  if (!deps.hotspots && !process.env.FIRMS_MAP_KEY) {
    healthTracker.markNotConfigured('nasa-firms');
    return 0;
  }
  const subs = deps.subscribers ? migrateSubscribers(deps.subscribers) : await loadSubscribers();
  if (subs.length === 0) return 0;

  const hotspots = deps.hotspots ?? await fetchFirmsHotspots();
  if (hotspots.length === 0) return 0;

  const COOLDOWN_MS = 12 * 3600 * 1000;
  let sent = 0;

  for (const group of groupSubscribersByLocation(subs).values()) {
    const perluCek = group.entries.some(
      ({ sub }) => !cooldownAktif(state.lastKarhutlaWarn, group.key, sub, COOLDOWN_MS, now)
    );
    if (!perluCek) continue;
    const near = hotspots.filter(
      (h) => h.conf === 'h' && Number.isFinite(h.lat) && Number.isFinite(h.lon) &&
        haversineKm(group.city.lat, group.city.lon, h.lat, h.lon) <= 50
    );
    const decision = wildfireDecision(near.length);
    if (!decision.send) continue;
    sent += await kirimPerLokasi(group.entries, {
      stateMap: state.lastKarhutlaWarn,
      keyKota: group.key,
      cooldownMs: COOLDOWN_MS,
      type: 'karhutla',
      ttl: 21600,
      send,
      now,
      recordHistory: deps.recordHistory,
      buatPayload: (sub, location) => ({
        title: `🔥 Titik Api Aktif Dekat ${location.name}`,
        body: `${near.length} titik api satelit (kepercayaan tinggi) terdeteksi dalam radius 50 km. Waspada asap dan kebakaran lahan. Kenapa Anda menerima ini: ${decision.reason}.`,
        tag: `karhutla-${group.key}`,
        type: 'karhutla',
        cityName: location.name,
        reason: decision.reason,
        source: 'NASA FIRMS',
        url: '/',
        vibrate: ALARM_VIBRATE,
        requireInteraction: false
      })
    });
  }
  return sent;
}

let dailyTimer = null;
let reportTimer = null;
let dailyScheduleLogged = false;

// --- Laporan berkala GeoSiaga (kota utama, zona masing-masing penerima) ---
function dailyHour() {
  const raw = String(process.env.PUSH_DAILY_HOUR || '').trim();
  const parsed = Number.parseInt(raw, 10);
  return Number.isInteger(parsed) && parsed >= 0 && parsed <= 23 ? parsed : 7;
}

export function buildDailyDigest(sub, info, now = Date.now(), { tag } = {}) {
  const { city } = sub;
  const bagian = [];
  if (info.weather) {
    bagian.push(`${info.weather.desc}. Suhu ${info.weather.temp}`);
  }
  if (info.quake) {
    bagian.push(`Gempa terakhir: ${info.quake}`);
  }
  if (info.udara) {
    bagian.push(`Kualitas udara: ${info.udara}`);
  }
  bagian.push(info.hazard ? `⚠️ ${info.hazard}` : 'Tidak ada peringatan aktif yang terdeteksi pemantau GeoSiaga saat laporan dibuat');
  const local = localTimeForCity(city, now);
  return {
    title: `📋 Laporan Berkala GeoSiaga — ${city.name}`,
    body: `${bagian.join(' • ').replace(/\.$/, '')}. ${info.hazard ? 'Kondisi WASPADA.' : 'Tetap pantau sumber resmi untuk perubahan terbaru.'}`,
    // Tag memuat kota + tanggal lokal penerima: laporan dua kota/zona tidak
    // saling menimpa di perangkat yang sama.
    tag: tag || `laporan-${cityKey(city)}-${local.date}`,
    type: 'laporan',
    cityName: city.name,
    url: '/',
    vibrate: [200, 100, 200],
    requireInteraction: false,
    daily: true,
    level: 'info',
    reason: `Laporan berkala GeoSiaga untuk kota utama Anda, dijadwalkan pukul ${String(dailyHour()).padStart(2, '0')}:00 ${local.label} (cuaca & kualitas udara Open-Meteo, gempa BMKG)`,
    source: 'Open-Meteo & BMKG'
  };
}

async function fetchCityWeather(city) {
  try {
    const res = await fetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${city.lat}&longitude=${city.lon}&current=temperature_2m,weather_code,precipitation_probability`,
      { signal: AbortSignal.timeout(8000) }
    );
    if (!res.ok) { recordOpenMeteo(false, `Open-Meteo ${res.status}`); return null; }
    const cur = (await res.json())?.current || {};
    if (!Number.isFinite(cur.temperature_2m)) { recordOpenMeteo(false, 'Open-Meteo: data cuaca kosong'); return null; }
    recordOpenMeteo(true);
    return { temp: `${Math.round(cur.temperature_2m)}°C`, desc: deskripsiCuaca(cur.weather_code) };
  } catch (err) {
    recordOpenMeteo(false, err);
    return null;
  }
}

function deskripsiCuaca(code) {
  if (code >= 61 && code <= 67) return 'Potensi hujan hari ini';
  if (code >= 80 && code <= 82) return 'Hujan lokal';
  if (code >= 95) return 'Ada badai/angin kencang';
  if (code >= 2 && code <= 3) return 'Berawan';
  return 'Cuaca relatif cerah';
}

function labelUdara(aqi) {
  if (aqi <= 20) return 'Baik';
  if (aqi <= 40) return 'Cukup';
  if (aqi <= 60) return 'Sedang';
  if (aqi <= 80) return 'Tidak sehat';
  if (aqi <= 100) return 'Sangat tidak sehat';
  return 'Berbahaya';
}

export async function fetchCityAir(city) {
  try {
    const res = await fetch(
      `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${city.lat}&longitude=${city.lon}&current=european_aqi,pm10`,
      { signal: AbortSignal.timeout(8000) }
    );
    if (!res.ok) { recordOpenMeteo(false, `Open-Meteo ${res.status}`); return null; }
    const cur = (await res.json())?.current || {};
    if (cur.european_aqi == null) { recordOpenMeteo(false, 'Open-Meteo: data AQI kosong'); return null; }
    recordOpenMeteo(true);
    return `European AQI ${Math.round(cur.european_aqi)} (${labelUdara(cur.european_aqi)})`;
  } catch (err) {
    recordOpenMeteo(false, err);
    return null;
  }
}

/** Info laporan dengan cache per kota utama + gempa terakhir sekali ambil. */
function buatPengambilInfoLaporan() {
  const cacheKota = new Map();
  let quakePromise = null;
  return async (sub) => {
    const key = cityKey(sub.city);
    if (!cacheKota.has(key)) {
      cacheKota.set(key, Promise.all([fetchCityWeather(sub.city), fetchCityAir(sub.city)]));
    }
    if (!quakePromise) {
      quakePromise = fetchFeltQuakes()
        .then((quakes) => {
          const q = quakes && quakes[0];
          return q ? `M${q.magnitude.toFixed(1)} ${q.wilayah} (${q.tanggal})` : null;
        })
        .catch(() => null);
    }
    const [[weather, udara], quake] = await Promise.all([cacheKota.get(key), quakePromise]);
    return { weather, quake, udara, hazard: null };
  };
}

/**
 * Laporan harian per penerima: jatuh tempo pukul PUSH_DAILY_HOUR menurut
 * zona kota utama penerima (WIB/WITA/WIT dari longitude), bukan WITA
 * global. Dipanggil tiap siklus pemantau; penanda per penerima
 * state.dailyReports[hash]=tanggal lokal mencegah dobel per hari lokal,
 * dan state lama lastDailyDigest menjadi lantai anti-dobel (lihat
 * dailyReportDecision). Jenis laporan dimatikan = final hari itu;
 * jam tenang menunda sampai jam tenang berakhir di hari lokal yang sama.
 */
export async function checkDailyReports(state, send = sendPush, deps = {}) {
  Object.assign(state, normalizePushState(state));
  const now = deps.now ?? Date.now();
  const subs = deps.subscribers ? migrateSubscribers(deps.subscribers) : await loadSubscribers();
  if (subs.length === 0) return 0;
  const fetchInfo = deps.fetchInfo || buatPengambilInfoLaporan();
  let sent = 0;

  for (const sub of subs) {
    const key = recipientKey(sub);
    const decision = dailyReportDecision(sub, state, { now, hour: dailyHour(), recipientKey: key });
    if (!decision.due) continue;
    const keputusan = gate(sub, 'laporan', false, sub.city, now);
    if (!keputusan.send) {
      if (keputusan.blockedBy === 'type') state.dailyReports[key] = decision.localDate;
      continue;
    }
    try {
      const info = await fetchInfo(sub);
      const payload = buildDailyDigest(sub, info, now);
      const ok = await kirimTercatat(sub, payload, 21600, {
        send, now, recordHistory: deps.recordHistory
      });
      if (ok !== false) {
        sent++;
        state.dailyReports[key] = decision.localDate;
      }
    } catch (err) {
      console.error('[push] Laporan harian gagal untuk', sub.city?.name, err.message);
    }
  }
  if (sent > 0) console.log(`[push] Laporan harian terkirim ke ${sent} langganan`);
  return sent;
}

/**
 * Laporan gabungan untuk mode interval/acak (bukan jadwal harian):
 * tetap hanya kota utama, tetap menghormati jenis laporan + jam tenang.
 */
async function sendDailyDigest(send = sendPush, deps = {}) {
  const now = deps.now ?? Date.now();
  const subs = deps.subscribers ? migrateSubscribers(deps.subscribers) : await loadSubscribers();
  if (subs.length === 0) return 0;
  const fetchInfo = deps.fetchInfo || buatPengambilInfoLaporan();
  const stamp = new Date(now).toISOString().slice(0, 13);
  let sent = 0;
  for (const sub of subs) {
    if (!gate(sub, 'laporan', false, sub.city, now).send) continue;
    try {
      const info = await fetchInfo(sub);
      const payload = buildDailyDigest(sub, info, now, { tag: `laporan-${cityKey(sub.city)}-${stamp}` });
      const ok = await kirimTercatat(sub, payload, 21600, {
        send, now, recordHistory: deps.recordHistory
      });
      if (ok !== false) sent++;
    } catch (err) {
      console.error('[push] Laporan berkala gagal untuk', sub.city?.name, err.message);
    }
  }
  console.log(`[push] Laporan berkala terkirim ke ${sent} langganan`);
  return sent;
}

function statusConfig() {
  return {
    mode: String(process.env.PUSH_STATUS_MODE || 'daily').trim().toLowerCase(),
    first: Number.parseInt(String(process.env.PUSH_FIRST_STATUS_MIN || '').trim(), 10) || 3,
    min: Number.parseInt(String(process.env.PUSH_STATUS_MIN_MIN || '').trim(), 10) || 45,
    max: Number.parseInt(String(process.env.PUSH_STATUS_MAX_MIN || '').trim(), 10) || 240,
  };
}

// Kirim satu topik status sebagai notifikasi tersendiri (mode acak).
// Ini laporan berkala kota utama, jadi gerbangnya jenis 'laporan'.
async function kirimTopik(topik, send = sendPush, deps = {}) {
  const now = deps.now ?? Date.now();
  const subs = deps.subscribers ? migrateSubscribers(deps.subscribers) : await loadSubscribers();
  if (subs.length === 0) return 0;
  let sent = 0;
  const stamp = new Date(now).toISOString().slice(0, 13); // per jam: notif beda terlihat "baru"
  for (const sub of subs) {
    if (!gate(sub, 'laporan', false, sub.city, now).send) continue;
    let payload = null;
    if (topik === 'cuaca') {
      const w = await fetchCityWeather(sub.city);
      if (w) payload = {
        title: `🌦️ Cuaca Saat Ini — ${sub.city.name}`,
        body: `${w.desc}. Suhu ${w.temp}.`,
        tag: `cuaca-${cityKey(sub.city)}-${stamp}`,
        reason: 'Laporan berkala cuaca kota utama Anda (sumber Open-Meteo)',
        source: 'Open-Meteo'
      };
    } else if (topik === 'udara') {
      const a = await fetchCityAqi(sub.city.lat, sub.city.lon);
      if (a) payload = {
        title: `🍃 Kualitas Udara — ${sub.city.name}`,
        body: `European AQI ${a.aqi} (${a.label}); skala ini berbeda dari US AQI di aplikasi. Sumber Open-Meteo.`,
        tag: `udara-${cityKey(sub.city)}-${stamp}`,
        reason: 'Laporan berkala kualitas udara kota utama Anda (sumber Open-Meteo)',
        source: 'Open-Meteo'
      };
    } else if (topik === 'gempa') {
      try {
        const q = (await fetchFeltQuakes())[0];
        if (q) payload = {
          title: `🌎 Gempa Terakhir Terdeteksi`,
          body: `M${q.magnitude.toFixed(1)} — ${q.wilayah} (${q.tanggal}). ${q.potensi || ''}`.trim(),
          tag: `gempa-status-${stamp}`,
          reason: 'Laporan berkala gempa terakhir dari umpan BMKG',
          source: 'BMKG'
        };
      } catch { payload = null; }
    }
    if (payload) {
      const ok = await kirimTercatat(sub, {
        ...payload,
        type: 'laporan',
        cityName: sub.city.name,
        url: '/',
        vibrate: [200, 100, 200],
        requireInteraction: false
      }, 10800, { send, now, recordHistory: deps.recordHistory });
      if (ok !== false) sent++;
    }
  }
  return sent;
}

function jadwalkanStatusAcak() {
  if (dailyTimer) return;
  // laporan status satu-topik, di waktu acak — bukan jam tetap, bukan gabungan
  const cfg = statusConfig();
  const acak = (min, max) => min + Math.floor(Math.random() * (max - min + 1));
  const TOPIK = ['cuaca', 'udara', 'gempa'];
  const tick = async () => {
    const topik = TOPIK[Math.floor(Math.random() * TOPIK.length)];
    await kirimTopik(topik).catch(() => {});
    await flushPendingHistory().catch(() => {});
    const menit = acak(cfg.min, cfg.max);
    dailyTimer = setTimeout(tick, menit * 60 * 1000);
    console.log(`[push] Notifikasi topik "${topik}" terkirim; berikutnya dalam ${menit} menit`);
  };
  dailyTimer = setTimeout(tick, cfg.first * 60 * 1000);
  console.log(`[push] Mode status acak aktif: laporan pertama dalam ${cfg.first} menit, lalu acak ${cfg.min}-${cfg.max} menit`);

  // laporan gabungan (cuaca + gempa + udara) terkirim rutin tiap jam — notif tersendiri
  const everyRaw = String(process.env.PUSH_REPORT_EVERY_MIN ?? '').trim();
  const every = Number.parseInt(everyRaw, 10);
  if (every !== 0) {
    const menit = every || 60;
    const reportTick = async () => {
      await sendDailyDigest().catch(() => {});
      await flushPendingHistory().catch(() => {});
      reportTimer = setTimeout(reportTick, menit * 60 * 1000);
    };
    reportTimer = setTimeout(reportTick, menit * 60 * 1000);
    console.log(`[push] Laporan gabungan rutin: tiap ${menit} menit`);
  }
}

function jadwalkanLaporanHarian() {
  if (statusConfig().mode === 'random') { jadwalkanStatusAcak(); return; }
  // Mode harian tidak lagi memakai timer WITA global: checkDailyReports
  // dipanggil tiap siklus pemantau dan menilai zona kota utama tiap
  // penerima, jadi laporan terkirim dalam satu interval pemantau setelah
  // jam lokal penerima tercapai (termasuk catch-up setelah restart).
  if (!dailyScheduleLogged) {
    dailyScheduleLogged = true;
    console.log(`[push] Laporan harian dijadwalkan pukul ${String(dailyHour()).padStart(2, '0')}:00 menurut zona kota utama masing-masing penerima (WIB/WITA/WIT)`);
  }
}

// --- Mode uji alarm (PUSH_TEST_ALARM=1): kirim notifikasi darurat percobaan saat server mulai ---
async function kirimUjiAlarm() {
  const subs = await loadSubscribers();
  if (subs.length === 0) { console.log('[push] Uji alarm: belum ada langganan'); return; }
  let ok = 0;
  for (const sub of subs) {
    const sukses = await sendPush(sub, payloadUjiAlarm(), 600);
    if (sukses) ok++;
    ulangiAlarmDarurat(sub, payloadUjiAlarm());
  }
  console.log(`[push] Uji alarm: terkirim ${ok} dari ${subs.length} langganan`);
  if (ok < subs.length) {
    console.log('[push] Ada langganan gagal terkirim — lihat log di atas. Biasanya perlu berlangganan ulang dari aplikasi.');
  }
  console.log('[push] CATATAN: PUSH_TEST_ALARM masih 1 — uji akan dikirim ulang tiap server restart. Set 0 setelah selesai menguji.');
}

// --- Simulasi peringatan darurat (dijaga kunci, tidak untuk publik) ---
// Simulasi admin berlabel jelas, melewati preferensi/jam tenang, dan tidak
// dicatat ke riwayat peringatan nyata.
export async function pushSimulasiHandler(request) {
  const kunciServer = String(process.env.PUSH_SIM_KEY || '').trim();
  if (!kunciServer) {
    return jsonResponse({ ok: false, pesan: 'Simulasi belum aktif: set PUSH_SIM_KEY di environment' }, 503);
  }
  if (!isAuthorizedAdmin(request, kunciServer)) {
    return jsonResponse({ ok: false, pesan: 'Kunci simulasi salah' }, 401);
  }

  let isi = {};
  try { isi = await request.json(); } catch { isi = {}; }
  const jenis = String(isi.jenis || 'gempa').toLowerCase();
  const magnitudo = Number(isi.magnitudo) || 6.5;
  const wilayah = String(isi.wilayah || 'Laut Banda');

  const daftar = {
    gempa: {
      title: `🚨 SIMULASI Gempa M${magnitudo.toFixed(1)} — ${wilayah}`,
      body: `Ini latihan sistem peringatan. Skenario gempa M${magnitudo.toFixed(1)} di ${wilayah}, kedalaman 10 km. Tidak ada gempa sungguhan.`,
      tag: 'simulasi-gempa', url: '/?alarm=1', vibrate: ALARM_VIBRATE, requireInteraction: true, urgent: true, level: 'urgent'
    },
    tsunami: {
      title: `⚠️ SIMULASI PERINGATAN TSUNAMI — M${magnitudo.toFixed(1)}`,
      body: `Ini latihan sistem peringatan. Skenario tsunami di ${wilayah}. Tidak ada tsunami sungguhan, tidak perlu mengungsi.`,
      tag: 'simulasi-tsunami', url: '/?alarm=1', vibrate: ALARM_VIBRATE, requireInteraction: true, urgent: true, level: 'urgent'
    },
    gunung: {
      title: '🌋 SIMULASI Status Gunung Api Naik',
      body: 'Ini latihan sistem peringatan. Skenario Gunung Merapi naik dari Waspada menjadi Siaga. Status sebenarnya tidak berubah.',
      tag: 'simulasi-gunung', url: '/', vibrate: [300, 150, 300], requireInteraction: false, level: 'alert'
    },
    udara: {
      title: '🌫️ SIMULASI Kualitas Udara Buruk',
      body: 'Ini latihan sistem peringatan. Skenario AQI 165 (Tidak sehat) di kota Anda. Data sebenarnya tidak berubah.',
      tag: 'simulasi-udara', url: '/', vibrate: [300, 150, 300], requireInteraction: false, level: 'alert'
    },
    karhutla: {
      title: '🔥 SIMULASI Titik Panas Dekat Permukiman',
      body: 'Ini latihan sistem peringatan. Skenario titik panas 12 km dari kota Anda. Tidak ada kebakaran sungguhan.',
      tag: 'simulasi-karhutla', url: '/', vibrate: [300, 150, 300], requireInteraction: false, level: 'alert'
    }
  };

  const payload = daftar[jenis];
  if (!payload) {
    return jsonResponse({ ok: false, pesan: `Jenis tidak dikenal. Pilihan: ${Object.keys(daftar).join(', ')}` }, 400);
  }

  const subs = await loadSubscribers();
  if (subs.length === 0) {
    return jsonResponse({ ok: false, pesan: 'Belum ada langganan' }, 404);
  }

  let terkirim = 0;
  for (const sub of subs) {
    const sukses = await sendPush(sub, payload, 600);
    if (sukses) { terkirim++; queueDelivery(sub, 'simulasi'); }
    if (payload.urgent) ulangiAlarmDarurat(sub, payload);
  }
  await flushPendingHistory().catch(() => {});
  console.log(`[push] Simulasi ${jenis}: terkirim ${terkirim} dari ${subs.length} langganan`);
  return jsonResponse({ ok: true, jenis, terkirim, total: subs.length });
}

// --- Pemeriksa 6: notifikasi setiap ada perubahan data ---
// Cuaca dan kualitas udara dibandingkan per lokasi favorit; tingkat gunung
// api dan jumlah titik panas nasional dikirim sekali per endpoint.
// Pemetaan jenis preferensi: suhu/cuaca/udara-berubah -> 'perubahan',
// gunung -> 'gunung', titik panas nasional -> 'karhutla'.
// Perubahan bersifat info: yang dibungkam jam tenang tidak diantrekan,
// karena snapshot sudah bergerak dan kabar basi tidak layak membangunkan
// atau menyusul di pagi hari.
const NAMA_LEVEL_GUNUNG = { 1: 'Normal', 2: 'Waspada', 3: 'Siaga', 4: 'Awas' };

const LABEL_CUACA = {
  0: 'Cerah', 1: 'Cerah berawan', 2: 'Berawan', 3: 'Mendung', 45: 'Berkabut', 48: 'Kabut beku',
  51: 'Gerimis ringan', 53: 'Gerimis', 55: 'Gerimis lebat', 61: 'Hujan ringan', 63: 'Hujan',
  65: 'Hujan lebat', 80: 'Hujan lokal', 81: 'Hujan lokal lebat', 82: 'Hujan sangat lebat',
  95: 'Hujan petir', 96: 'Hujan petir berbutir es', 99: 'Hujan petir hebat'
};

async function fetchCuacaTerkini(lat, lon) {
  try {
    const res = await fetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code,wind_speed_10m`,
      { signal: AbortSignal.timeout(8000) }
    );
    if (!res.ok) { recordOpenMeteo(false, `Open-Meteo ${res.status}`); return null; }
    const c = (await res.json())?.current;
    if (!c || c.temperature_2m == null) { recordOpenMeteo(false, 'Open-Meteo: data cuaca kosong'); return null; }
    recordOpenMeteo(true);
    return {
      suhu: Math.round(c.temperature_2m),
      kode: c.weather_code,
      kondisi: LABEL_CUACA[c.weather_code] || `kode ${c.weather_code}`,
      angin: Math.round(c.wind_speed_10m ?? 0)
    };
  } catch (err) { recordOpenMeteo(false, err); return null; }
}

async function ambilStatusGunung() {
  try {
    const res = await volcanoesHandler(new Request('https://lokal/api/volcanoes'));
    if (!res.ok) {
      healthTracker.recordSource('pvmbg-magma', false, { error: `PVMBG/MAGMA ${res.status}` });
      return null;
    }
    const data = await res.json();
    const statuses = data && data.statuses && Object.keys(data.statuses).length ? data.statuses : null;
    healthTracker.recordSource('pvmbg-magma', Boolean(statuses), {
      error: statuses ? null : 'PVMBG/MAGMA: status gunung kosong'
    });
    return statuses;
  } catch (err) {
    healthTracker.recordSource('pvmbg-magma', false, { error: err });
    return null;
  }
}

async function ambilJumlahTitikPanas() {
  try {
    const res = await hotspotsHandler(new Request('https://lokal/api/hotspots'));
    if (!res.ok) {
      healthTracker.recordSource('nasa-firms', false, { error: `NASA FIRMS ${res.status}` });
      return null;
    }
    const data = await res.json();
    if (data?.stale) {
      healthTracker.recordSource('nasa-firms', false, { error: 'NASA FIRMS: data titik panas basi' });
      return null;
    }
    const jumlah = Number.isFinite(data?.jumlah) ? data.jumlah : null;
    healthTracker.recordSource('nasa-firms', jumlah !== null, {
      error: jumlah !== null ? null : 'NASA FIRMS: jumlah titik panas tidak diketahui'
    });
    return jumlah;
  } catch (err) {
    healthTracker.recordSource('nasa-firms', false, { error: err });
    return null;
  }
}

export async function checkDataChanges(state, send = sendPush, deps = {}) {
  Object.assign(state, normalizePushState(state));
  if (String(process.env.PUSH_PERUBAHAN || 'on').toLowerCase() === 'off') return 0;
  const now = deps.now ?? Date.now();
  const subs = deps.subscribers ? migrateSubscribers(deps.subscribers) : await loadSubscribers();
  if (subs.length === 0) return 0;
  const fetchCuaca = deps.fetchCuaca || fetchCuacaTerkini;
  const fetchAir = deps.fetchAir || fetchCityAqi;
  const fetchGunung = deps.fetchGunung || ambilStatusGunung;
  const fetchTitikPanas = deps.fetchTitikPanas || ambilJumlahTitikPanas;

  const cooldownMs = (Number.parseInt(String(process.env.PUSH_PERUBAHAN_COOLDOWN_MIN || '').trim(), 10) || 5) * 60000;
  const capHarian = Number.parseInt(String(process.env.PUSH_PERUBAHAN_CAP_HARIAN || '').trim(), 10) || 40;
  const hariIni = new Date(now).toISOString().slice(0, 10);
  if (!state.perubahanHarian || state.perubahanHarian.tanggal !== hariIni) {
    state.perubahanHarian = { tanggal: hariIni, perangkat: {} };
  }
  state.perubahanHarian.perangkat = state.perubahanHarian.perangkat || {};
  state.perubahan = state.perubahan || { terakhir: {}, snapshot: {}, gunung: null, titikPanas: null };
  state.perubahan.terakhir = state.perubahan.terakhir || {};
  state.perubahan.snapshot = state.perubahan.snapshot || {};

  let sent = 0;

  // Setiap jenis perubahan dikirim sebagai notifikasi tersendiri, dengan
  // gerbang preferensi/jam tenang menurut zona lokasi terkait (kota utama
  // untuk perubahan nasional).
  const sebar = async (daftar, penerima, kunciDasar) => {
    for (const item of daftar) {
      const kunci = `${kunciDasar}|${item.jenis}`;
      if (now - (state.perubahan.terakhir[kunci] || 0) < cooldownMs) continue;
      for (const { sub, location } of penerima) {
        const idPerangkat = recipientKey(sub);
        const jumlah = state.perubahanHarian.perangkat[idPerangkat] || 0;
        if (jumlah >= capHarian) continue;
        if (!gate(sub, item.tipe, false, location, now).send) continue;
        const alasan = item.alasan || 'Data yang dipantau berubah dari pemeriksaan sebelumnya';
        const ok = await kirimTercatat(sub, {
          title: item.judul,
          body: `${item.isi} Kenapa Anda menerima ini: ${alasan}.`,
          tag: `perubahan-${item.jenis}-${kunciDasar}`,
          type: item.tipe,
          cityName: location.name,
          url: '/',
          vibrate: [200, 100, 200],
          requireInteraction: false,
          level: 'info',
          reason: alasan,
          source: item.sumber || 'Open-Meteo'
        }, 3600, { send, now, recordHistory: deps.recordHistory });
        if (ok !== false) {
          sent++;
          state.perubahanHarian.perangkat[idPerangkat] = jumlah + 1;
          state.perubahan.terakhir[kunci] = now;
        }
      }
    }
  };

  // --- A. Perubahan per lokasi favorit: cuaca & kualitas udara ---
  for (const group of groupSubscribersByLocation(subs).values()) {
    const cuaca = await fetchCuaca(group.city.lat, group.city.lon);
    const udara = await fetchAir(group.city.lat, group.city.lon);
    const lama = state.perubahan.snapshot[group.key];
    const daftar = [];
    const namaKota = group.city.name;

    if (lama && cuaca) {
      if (lama.suhu != null && Math.abs(cuaca.suhu - lama.suhu) >= 1) {
        daftar.push({
          jenis: 'suhu',
          tipe: 'perubahan',
          judul: `🌡️ Suhu ${namaKota} ${cuaca.suhu > lama.suhu ? 'Naik' : 'Turun'}`,
          isi: `Dari ${lama.suhu}°C menjadi ${cuaca.suhu}°C.`,
          alasan: `Suhu berubah ${Math.abs(cuaca.suhu - lama.suhu)}°C (ambang laporan 1°C, sumber Open-Meteo)`,
          sumber: 'Open-Meteo'
        });
      }
      if (lama.kode != null && cuaca.kode !== lama.kode) {
        daftar.push({
          jenis: 'cuaca',
          tipe: 'perubahan',
          judul: `🌤️ Cuaca ${namaKota} Berubah`,
          isi: `${lama.kondisi} menjadi ${cuaca.kondisi}.`,
          alasan: 'Kondisi cuaca berubah dari pemeriksaan sebelumnya (sumber Open-Meteo)',
          sumber: 'Open-Meteo'
        });
      }
    }
    const labelBuruk = ['Tidak sehat', 'Sangat tidak sehat', 'Berbahaya'];
    if (lama && udara && lama.aqiLabel && udara.label !== lama.aqiLabel && !labelBuruk.includes(udara.label)) {
      daftar.push({
        jenis: 'udara',
        tipe: 'perubahan',
        judul: `🌫️ Kualitas Udara ${namaKota} Berubah`,
        isi: `${lama.aqiLabel} menjadi ${udara.label} (European AQI ${udara.aqi}).`,
        alasan: 'Kategori European AQI berubah dari pemeriksaan sebelumnya (sumber Open-Meteo)',
        sumber: 'Open-Meteo'
      });
    }

    state.perubahan.snapshot[group.key] = {
      suhu: cuaca ? cuaca.suhu : (lama ? lama.suhu : null),
      kode: cuaca ? cuaca.kode : (lama ? lama.kode : null),
      kondisi: cuaca ? cuaca.kondisi : (lama ? lama.kondisi : null),
      aqi: udara ? udara.aqi : (lama ? lama.aqi : null),
      aqiLabel: udara ? udara.label : (lama ? lama.aqiLabel : null),
      ts: now
    };

    if (daftar.length) await sebar(daftar, group.entries, group.key);
  }

  // --- B. Perubahan nasional: tingkat gunung api & jumlah titik panas ---
  // Sekali per endpoint (bukan per lokasi favorit), zona jam tenang dari
  // kota utama penerima.
  const penerimaNasional = subs.map((sub) => ({ sub, location: sub.city }));

  const statusGunung = await fetchGunung();
  if (statusGunung) {
    const lamaG = state.perubahan.gunung;
    if (lamaG) {
      const naik = [];
      const turun = [];
      for (const [nama, level] of Object.entries(statusGunung)) {
        const l = lamaG[nama];
        if (l == null || Number(l) === Number(level)) continue;
        const teks = `${nama}: ${NAMA_LEVEL_GUNUNG[l] || l} menjadi ${NAMA_LEVEL_GUNUNG[level] || level}`;
        (Number(level) > Number(l) ? naik : turun).push(teks);
      }
      const daftarGunung = [];
      if (naik.length) {
        daftarGunung.push({
          jenis: 'gunung-naik',
          tipe: 'gunung',
          judul: `🌋 Status Gunung Api Naik (${naik.length})`,
          isi: `${naik.slice(0, 4).join(' • ')}${naik.length > 4 ? ` • +${naik.length - 4} lainnya` : ''}`,
          alasan: 'Tingkat aktivitas gunung api berubah dari pemeriksaan sebelumnya (sumber PVMBG/MAGMA)',
          sumber: 'PVMBG/MAGMA'
        });
      }
      if (turun.length) {
        daftarGunung.push({
          jenis: 'gunung-turun',
          tipe: 'gunung',
          judul: `🌋 Status Gunung Api Turun (${turun.length})`,
          isi: `${turun.slice(0, 4).join(' • ')}${turun.length > 4 ? ` • +${turun.length - 4} lainnya` : ''}`,
          alasan: 'Tingkat aktivitas gunung api berubah dari pemeriksaan sebelumnya (sumber PVMBG/MAGMA)',
          sumber: 'PVMBG/MAGMA'
        });
      }
      if (daftarGunung.length) await sebar(daftarGunung, penerimaNasional, 'nasional');
    }
    state.perubahan.gunung = statusGunung;
  }

  const jumlahPanas = await fetchTitikPanas();
  if (jumlahPanas != null) {
    const lamaP = state.perubahan.titikPanas;
    if (lamaP != null && Math.abs(jumlahPanas - lamaP) >= 50) {
      const selisih = jumlahPanas - lamaP;
      await sebar([{
        jenis: 'titik-panas',
        tipe: 'karhutla',
        judul: `🔥 Titik Panas ${selisih > 0 ? 'Bertambah' : 'Berkurang'} ${Math.abs(selisih)}`,
        isi: `Kini ${jumlahPanas} titik panas terpantau satelit di Indonesia.`,
        alasan: `Jumlah titik panas berubah ${Math.abs(selisih)} (ambang laporan 50 titik, sumber NASA FIRMS)`,
        sumber: 'NASA FIRMS'
      }], penerimaNasional, 'nasional');
    }
    state.perubahan.titikPanas = jumlahPanas;
  }

  return sent;
}

// --- Loop pemantauan ---
let watcherTimer = null;
let backupTimer = null;

export function startPushWatcher() {
  if (watcherTimer) return;
  // Cadangan harian berjalan walau push/VAPID mati: data langganan tetap
  // layak dicadangkan. Idempoten per hari, dicek ulang tiap 6 jam agar
  // server yang menyala berhari-hari tetap membuat cadangan hari baru.
  if (!backupTimer) {
    void runDailyBackup();
    backupTimer = setInterval(() => { void runDailyBackup(); }, 6 * 3600 * 1000);
    backupTimer.unref?.();
  }
  if (!ensureWebpush()) {
    healthTracker.setWatcherActive(false, { intervalMinutes: intervalMenit() });
    console.log('[push] Notifikasi dinonaktifkan. Set VAPID_PUBLIC_KEY & VAPID_PRIVATE_KEY untuk mengaktifkan.');
    return;
  }

  let running = false;
  const run = async () => {
    if (running) return; // cegah dua putaran pemantauan tumpang tindih
    running = true;
    healthTracker.cycleStarted();
    let cycleError = null;
    const state = await loadState();
    if (!healthRestored && state?.health) {
      healthTracker.restore(state.health);
      healthRestored = true;
    }
    try {
      // Isolasi error: satu sumber gagal tidak mematikan pemeriksa lain.
      // Kegagalan pemeriksa dicatat terstruktur; kesehatan sumbernya sendiri
      // dicatat di lapisan fetch (lihat recordSource).
      const jalan = async (nama, fn) => {
        try { return await fn(state); }
        catch (err) {
          console.error(JSON.stringify({
            ts: new Date().toISOString(), level: 'error', event: 'checker_failed',
            checker: nama, error: String(err?.message || err).slice(0, 200)
          }));
          return 0;
        }
      };
      const n1 = await jalan('gempa', checkEarthquakes);
      const n2 = await jalan('hujan-lebat', checkHeavyRain);
      const n3 = await jalan('karhutla', checkWildfires);
      const n4 = await jalan('bakal-hujan', checkRainIncoming);
      const n5 = await jalan('udara', checkAir);
      const n6 = await jalan('perubahan-data', checkDataChanges);
      jadwalkanLaporanHarian();
      const n7 = statusConfig().mode === 'random'
        ? 0
        : await jalan('laporan-harian', checkDailyReports);
      // Riwayat ditulis sekali per siklus di bawah mutex (lihat queueHistory).
      await flushPendingHistory().catch((err) => console.error('[push] Flush riwayat gagal:', err.message));
      if (n1 + n2 + n3 + n4 + n5 + n6 + n7 > 0) {
        console.log(`[push] Terkirim: ${n1} gempa, ${n2} hujan lebat, ${n3} karhutla, ${n4} bakal-hujan, ${n5} udara, ${n6} perubahan-data, ${n7} laporan-harian`);
      }
    } catch (err) {
      cycleError = err;
      console.error('[push] Kesalahan pemantauan:', err.message);
    } finally {
      healthTracker.cycleFinished({ ok: !cycleError, error: cycleError });
      // Kesehatan ikut tersimpan di state yang sama (tanpa tulis file ekstra)
      // agar riwayat sumber/heartbeat tidak hilang saat restart.
      state.health = healthTracker.serialize();
      await saveState(state).catch((err) => console.error('[push] Gagal menyimpan state:', err.message));
      running = false;
    }
  };

  const menit = intervalMenit();
  healthTracker.setWatcherActive(true, { intervalMinutes: menit });
  run();
  watcherTimer = setInterval(run, menit * 60 * 1000);
  console.log(`[push] Pemantau bencana aktif (cek tiap ${menit} menit)`);
  if (process.env.PUSH_TEST_ALARM === '1') kirimUjiAlarm();
}

export function stopPushWatcher() {
  if (watcherTimer) clearInterval(watcherTimer);
  watcherTimer = null;
  if (backupTimer) clearInterval(backupTimer);
  backupTimer = null;
  healthTracker.setWatcherActive(false);
  if (dailyTimer) clearTimeout(dailyTimer);
  if (reportTimer) clearTimeout(reportTimer);
  dailyTimer = null;
  reportTimer = null;
  dailyScheduleLogged = false;
}
