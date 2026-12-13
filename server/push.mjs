/**
 * GeoSiaga Peringatan Dini — Push Notification berbasis daerah
 *
 * - Warga mendaftar dari aplikasi (izin notifikasi + pilih kota)
 * - Server memantau sumber data bencana secara berkala:
 *     1. Gempa BMKG (M >= 5, dirasakan / signifikan) -> sesuai radius dari kota warga
 *     2. Potensi tsunami -> siaran ke SEMUA pendaftar
 *     3. Hujan sangat lebat (Open-Meteo) per kota pendaftar
 *     4. Karhutla (NASA FIRMS) jika >= 3 titik api dalam 50 km dari kota
 * - Notifikasi dikirim sebagai Web Push dengan pola getar alarm
 *
 * Penyimpanan sederhana berbasis file (portabel, tanpa database):
 *   data/push-subscribers.json  - daftar langganan
 *   data/push-state.json         - dedup (id kejadian yang sudah dikirim)
 */

import webpush from 'web-push';
import volcanoesHandler from '../api/volcanoes.js';
import hotspotsHandler from '../api/hotspots.js';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  affectedRadiusKm,
  haversineKm,
  heavyRainDecision,
  isAuthorizedAdmin,
  isCooldownActive,
  parseOpenMeteoLocalEpoch,
  quakeAlertDecision,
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

// --- Penyimpanan file ---
async function readJson(file, fallback) {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return fallback;
  }
}

// Tulis file diserialkan per berkas + nama tmp unik, agar penulisan
// bersamaan (subscribe saat watcher berjalan) tidak saling menimpa.
const writeQueues = new Map();
function writeJson(file, data) {
  const previous = writeQueues.get(file) || Promise.resolve();
  const next = previous.catch(() => {}).then(async () => {
    await mkdir(dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
    await writeFile(tmp, JSON.stringify(data, null, 2));
    const { rename } = await import('node:fs/promises');
    await rename(tmp, file);
  });
  writeQueues.set(file, next);
  return next;
}

async function loadSubscribers() {
  const data = await readJson(SUBS_FILE, { subscribers: [] });
  return Array.isArray(data?.subscribers) ? data.subscribers : [];
}

async function saveSubscribers(subs) {
  await writeJson(SUBS_FILE, { subscribers: subs, updatedAt: new Date().toISOString() });
}

async function loadState() {
  const state = await readJson(STATE_FILE, {});
  return {
    sentQuakes: [],
    lastRainWarn: {},
    lastKarhutlaWarn: {},
    ...(state && typeof state === 'object' ? state : {})
  };
}

async function saveState(state) {
  await writeJson(STATE_FILE, state);
}

// Geodesi & radius dampak: lihat server/pushRules.mjs (teruji unit).

// --- Handler HTTP (Web Request/Response standar, sama dengan function Vercel) ---
export async function pushPublicKeyHandler() {
  return new Response(JSON.stringify({ publicKey: vapidPublicKey() || null }), {
    status: 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8' }
  });
}

export async function pushSubscribeHandler(request) {
  try {
    const body = await request.json();
    const { subscription, city } = body || {};
    const validationError = validateSubscriptionInput(body);
    if (validationError) {
      return new Response(JSON.stringify({ error: validationError }), {
        status: 400,
        headers: { 'Content-Type': 'application/json; charset=utf-8' }
      });
    }

    const subs = await loadSubscribers();
    const idx = subs.findIndex((s) => s.endpoint === subscription.endpoint);
    const record = {
      endpoint: subscription.endpoint,
      keys: subscription.keys,
      city: { name: city.name, province: city.province || '', lat: city.lat, lon: city.lon },
      updatedAt: new Date().toISOString()
    };
    if (idx >= 0) subs[idx] = record;
    else subs.push(record);
    await saveSubscribers(subs);

    return new Response(JSON.stringify({ ok: true, total: subs.length }), {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8' }
    });
  } catch (err) {
    console.error('[push] Handler gagal:', err.message);
    return new Response(JSON.stringify({ error: 'Terjadi kesalahan di server.' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json; charset=utf-8' }
    });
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
  if (!String(process.env.PUSH_SIM_KEY || '').trim()) {
    return new Response(JSON.stringify({ ok: false, pesan: 'Uji push belum aktif: set PUSH_SIM_KEY di environment' }), {
      status: 503, headers: { 'Content-Type': 'application/json' }
    });
  }
  if (!isAuthorizedAdmin(request, process.env.PUSH_SIM_KEY)) {
    return new Response(JSON.stringify({ ok: false, pesan: 'Kunci admin salah' }), {
      status: 401, headers: { 'Content-Type': 'application/json' }
    });
  }
  const subs = await loadSubscribers();
  if (subs.length === 0) {
    return new Response(JSON.stringify({ ok: false, pesan: 'Belum ada langganan' }), {
      status: 404, headers: { 'Content-Type': 'application/json' }
    });
  }
  let ok = 0;
  for (const sub of subs) {
    const sukses = await sendPush(sub, payloadUjiAlarm(), 600);
    if (sukses) ok++;
    ulangiAlarmDarurat(sub, payloadUjiAlarm());
  }
  console.log(`[push] Uji manual: terkirim ${ok} dari ${subs.length} langganan`);
  return new Response(JSON.stringify({ ok: true, terkirim: ok, total: subs.length }), {
    status: 200, headers: { 'Content-Type': 'application/json' }
  });
}

export async function pushStatusHandler() {
  // Ringkasan untuk pemantauan: jumlah langganan dan kapan terakhir diperbarui.
  // Tidak memuat endpoint atau kunci perangkat siapa pun.
  const subs = await loadSubscribers();
  const state = await loadState();
  // Daftar gempa yang sedang tampil di aplikasi = umpan BMKG (maksimal 15 entri terbaru).
  let gempaDiUmpan = null;
  let gempaTerbaru = null;
  try {
    const res = await fetch('https://data.bmkg.go.id/DataMKG/TEWS/gempaterkini.json', { signal: AbortSignal.timeout(8000) });
    if (res.ok) {
      const daftar = (await res.json())?.Infogempa?.gempa || [];
      gempaDiUmpan = daftar.length;
      const g = daftar[0];
      if (g) gempaTerbaru = `${g.Tanggal} ${g.Jam} M${g.Magnitude} ${g.Wilayah}`;
    }
  } catch { /* biarkan null bila BMKG tidak terjangkau */ }
  return new Response(JSON.stringify({
    langganan: subs.length,
    kota: [...new Set(subs.map((s) => s.city?.name).filter(Boolean))].length,
    gempaDiUmpanBmkg: gempaDiUmpan,
    gempaTerbaru,
    gempaPernahDikirim: (state.sentQuakes || []).length,
    diperbarui: new Date().toISOString(),
    vapid: Boolean(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY),
    intervalMenit: intervalMenit()
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

export async function pushUnsubscribeHandler(request) {
  try {
    const body = await request.json();
    if (!body?.endpoint) {
      return new Response(JSON.stringify({ error: 'endpoint wajib diisi' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json; charset=utf-8' }
      });
    }
    const subs = (await loadSubscribers()).filter((s) => s.endpoint !== body.endpoint);
    await saveSubscribers(subs);
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8' }
    });
  } catch (err) {
    console.error('[push] Handler gagal:', err.message);
    return new Response(JSON.stringify({ error: 'Terjadi kesalahan di server.' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json; charset=utf-8' }
    });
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
      // Langganan kedaluwarsa — hapus
      const subs = (await loadSubscribers()).filter((s) => s.endpoint !== sub.endpoint);
      await saveSubscribers(subs);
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

// --- Pemeriksa 1: Gempa BMKG ---
export function buildQuakePayloads(quake, subscriber) {
  const payloads = [];
  const decision = quakeAlertDecision(quake, subscriber.city);
  const distance = decision.distanceKm;
  const m = quake.magnitude;
  const tsunami = decision.tsunami;
  if (tsunami) {
    payloads.push({
      title: `⚠️ PERINGATAN TSUNAMI — Gempa M${m.toFixed(1)}`,
      body: `${quake.wilayah} • Kedalaman ${quake.depth} • ${quake.potensi}. Segera menjauhi pantai dan menuju tempat tinggi! (${Math.round(distance)} km dari ${subscriber.city.name})`,
      tag: `tsunami-${quake.id}`,
      url: '/?alarm=1',
      vibrate: ALARM_VIBRATE,
      requireInteraction: true,
      urgent: true,
      level: 'urgent',
      reason: decision.reason,
      source: 'BMKG'
    });
  }

  payloads.push({
    title: `🚨 Gempa M${m.toFixed(1)} — ${quake.wilayah}`,
    body: `Kedalaman ${quake.depth} • ${Math.round(distance)} km dari ${subscriber.city.name}${subscriber.city.province ? `, ${subscriber.city.province}` : ''} • ${quake.potensi || 'Potensi tsunami belum diketahui'}. Kenapa Anda menerima ini: ${decision.reason}`.trim(),
    tag: `gempa-${quake.id}`,
    url: m >= 6 ? '/?alarm=1' : '/',
    vibrate: ALARM_VIBRATE,
    requireInteraction: true,
    urgent: m >= 6,
    level: m >= 6 ? 'urgent' : 'alert',
    reason: decision.reason,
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
    return (data?.Infogempa?.gempa || []).map((g) => {
      const [latStr, lonStr] = (g.Coordinates || '0,0').split(',');
      return {
        id: `${g.Tanggal}_${g.Jam}_${g.Coordinates}`,
        tanggal: g.Tanggal,
        jam: g.Jam,
        lat: parseFloat(latStr) || 0,
        lon: parseFloat(lonStr) || 0,
        magnitude: parseFloat(g.Magnitude) || 0,
        depth: g.Kedalaman || '-',
        wilayah: g.Wilayah || 'Indonesia',
        potensi: g.Potensi || 'Potensi tsunami belum diketahui',
        dirasakan: g.Dirasakan || '-'
      };
    });
  } finally {
    clearTimeout(t);
  }
}

export async function checkEarthquakes(state, send = sendPush) {
  const quakes = await fetchFeltQuakes();
  const subs = await loadSubscribers();
  if (subs.length === 0) return 0;
  state.sentQuakes = Array.isArray(state.sentQuakes) ? state.sentQuakes : [];

  let sent = 0;
  for (const q of quakes) {
    let penerima = 0;
    let berhasil = 0;
    for (const sub of subs) {
      const decision = quakeAlertDecision(q, sub.city, { sentQuakeIds: state.sentQuakes });
      if (!decision.send) continue;
      penerima++;
      for (const payload of buildQuakePayloads(q, sub)) {
        const ok = await send(sub, payload, payload.tag.startsWith('tsunami-') ? 21600 : 3600);
        if (ok !== false) { berhasil++; sent++; }
        ulangiAlarmDarurat(sub, payload, send);
      }
    }
    // Tandai terkirim hanya bila tidak ada penerima yang gagal total,
    // agar kegagalan kirim sesaat masih bisa dicoba lagi pada cek berikutnya.
    const layakTandai = q.magnitude >= 5 && !state.sentQuakes.includes(q.id) && (penerima === 0 || berhasil > 0);
    if (layakTandai) state.sentQuakes.push(q.id);
  }

  state.sentQuakes = state.sentQuakes.slice(-200);
  return sent;
}

// --- Pemeriksa 2: Hujan sangat lebat per kota ---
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
    return max; // mm/jam maksimum 6 jam ke depan
  } finally {
    clearTimeout(t);
  }
}

export async function checkHeavyRain(state, send = sendPush) {
  const subs = await loadSubscribers();
  if (subs.length === 0) return 0;

  // Grup per kota unik (hindari fetch berulang)
  const cities = new Map();
  for (const s of subs) {
    const key = `${s.city.name}_${s.city.lat.toFixed(2)}_${s.city.lon.toFixed(2)}`;
    if (!cities.has(key)) cities.set(key, { city: s.city, subs: [] });
    cities.get(key).subs.push(s);
  }

  const THRESHOLD_MM = 10; // mm/jam
  const COOLDOWN_MS = 6 * 3600 * 1000;
  let sent = 0;

  state.lastRainWarn = state.lastRainWarn || {};
  for (const [key, group] of cities) {
    if (isCooldownActive(state.lastRainWarn[key], COOLDOWN_MS)) continue;

    const maxRain = await fetchMaxHourlyRain(group.city.lat, group.city.lon);
    const decision = heavyRainDecision(maxRain, THRESHOLD_MM);
    if (decision.send) {
      let berhasil = 0;
      for (const sub of group.subs) {
        const ok = await send(sub, {
          title: `🌧️ Peringatan Hujan Sangat Lebat — ${group.city.name}`,
          body: `Prakiraan hujan ekstrem hingga ${maxRain} mm/jam dalam 6 jam ke depan. Waspada banjir/longsor, hindari bantaran sungai dan titik rawan. Kenapa Anda menerima ini: ${decision.reason}.`,
          tag: `hujan-${key}`,
          url: '/',
          vibrate: ALARM_VIBRATE,
          requireInteraction: true,
          reason: decision.reason,
          source: 'Open-Meteo'
        }, 21600);
        if (ok !== false) { berhasil++; sent++; }
      }
      if (berhasil > 0) state.lastRainWarn[key] = Date.now();
    }
  }
  return sent;
}

// --- Pemeriksa 3: Bakal hujan di kota warga (prakiraan) ---
async function fetchRainOutlook(lat, lon) {
  try {
    const res = await fetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&hourly=precipitation_probability,precipitation&forecast_days=2&timezone=auto`,
      { signal: AbortSignal.timeout(8000) }
    );
    if (!res.ok) return null;
    const data = await res.json();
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
  } catch { return null; }
  return null;
}

export async function checkRainIncoming(state, send = sendPush) {
  const subs = await loadSubscribers();
  if (subs.length === 0) return 0;
  const cities = new Map();
  for (const s of subs) {
    const key = `${s.city.name}_${s.city.lat.toFixed(2)}_${s.city.lon.toFixed(2)}`;
    if (!cities.has(key)) cities.set(key, { city: s.city, subs: [] });
    cities.get(key).subs.push(s);
  }
  const COOLDOWN_MS = 4 * 3600 * 1000; // jangan spam lebih dari sekali 4 jam per kota
  let sent = 0;
  for (const [key, group] of cities) {
    if (isCooldownActive(state.lastRainStart?.[key], COOLDOWN_MS)) continue;
    const out = await fetchRainOutlook(group.city.lat, group.city.lon);
    if (!out) continue;
    for (const sub of group.subs) {
      const ok = await send(sub, {
        title: `🌧️ Bakal Hujan di ${group.city.name}`,
        body: `Prakiraan hujan mulai sekitar pukul ${out.jam} ${out.zona} (peluang ${out.prob}%, curah prakiraan ${out.mm} mm/jam). Siapkan payung dan hati-hati jalan licin. Kenapa Anda menerima ini: peluang mencapai ambang ${out.minProb}% atau curah prakiraan mencapai 0,5 mm/jam dalam 12 jam ke depan (sumber Open-Meteo).`,
        tag: `hujan-mulai-${key}`,
        url: '/',
        vibrate: [300, 100, 300],
        requireInteraction: false,
        reason: `Peluang hujan ${out.prob}% mencapai ambang ${out.minProb}% dalam 12 jam ke depan (sumber Open-Meteo)`,
        source: 'Open-Meteo'
      }, 14400);
      if (ok !== false) sent++;
    }
    state.lastRainStart = state.lastRainStart || {};
    if (sent > 0) state.lastRainStart[key] = Date.now();
  }
  return sent;
}

// --- Pemeriksa 4: Kualitas udara berubah (segar / tidak sehat) ---
async function fetchCityAqi(lat, lon) {
  try {
    const res = await fetch(
      `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat}&longitude=${lon}&current=european_aqi&timezone=auto`,
      { signal: AbortSignal.timeout(8000) }
    );
    if (!res.ok) return null;
    const aqi = (await res.json())?.current?.european_aqi;
    if (aqi == null) return null;
    const label = aqi <= 20 ? 'Baik' : aqi <= 40 ? 'Cukup' : aqi <= 60 ? 'Sedang' : aqi <= 80 ? 'Tidak sehat' : aqi <= 100 ? 'Sangat tidak sehat' : 'Berbahaya';
    return { aqi: Math.round(aqi), label };
  } catch { return null; }
}

export async function checkAir(state, send = sendPush) {
  const subs = await loadSubscribers();
  if (subs.length === 0) return 0;
  const cities = new Map();
  for (const s of subs) {
    const key = `${s.city.name}_${s.city.lat.toFixed(2)}_${s.city.lon.toFixed(2)}`;
    if (!cities.has(key)) cities.set(key, { city: s.city, subs: [] });
    cities.get(key).subs.push(s);
  }
  const COOLDOWN_MS = 6 * 3600 * 1000;
  const batasBuruk = Number.parseInt(String(process.env.PUSH_AIR_BAD || '').trim(), 10) || 60;
  let sent = 0;
  state.lastAir = state.lastAir || {};
  for (const [key, group] of cities) {
    const prev = state.lastAir[key];
    if (prev && Date.now() - prev.ts < COOLDOWN_MS) continue;
    const air = await fetchCityAqi(group.city.lat, group.city.lon);
    if (!air) continue;
    const burukSekarang = air.aqi >= batasBuruk;
    const segarSekarang = air.label === 'Baik';
    const catBaru = burukSekarang ? 'buruk' : segarSekarang ? 'segar' : 'sedang';
    if (prev && prev.cat === catBaru) continue; // hanya saat kategori berubah
    let payload = null;
    if (burukSekarang) {
      payload = {
        title: `😷 Udara Tidak Sehat di ${group.city.name}`,
        body: `Indeks kualitas udara Eropa (European AQI) ${air.aqi} (${air.label}); skala ini berbeda dari US AQI di aplikasi. Batasi aktivitas di luar ruangan dan gunakan masker bila perlu.`,
        tag: `udara-buruk-${key}`,
        reason: `European AQI ${air.aqi} mencapai ambang udara buruk ${batasBuruk} dan kategorinya berubah dari pemeriksaan sebelumnya (sumber Open-Meteo)`,
        source: 'Open-Meteo'
      };
    } else if (segarSekarang) {
      payload = {
        title: `🍃 Udara Segar di ${group.city.name}`,
        body: `Indeks kualitas udara Eropa (European AQI) ${air.aqi} (${air.label}); skala ini berbeda dari US AQI di aplikasi. Waktu yang tepat untuk aktivitas dan olahraga di luar ruangan.`,
        tag: `udara-segar-${key}`,
        reason: `Kategori European AQI berubah menjadi Baik (${air.aqi}) dari pemeriksaan sebelumnya (sumber Open-Meteo)`,
        source: 'Open-Meteo'
      };
    }
    if (payload) {
      for (const sub of group.subs) {
        const ok = await send(sub, {
          ...payload,
          body: `${payload.body} Kenapa Anda menerima ini: ${payload.reason}.`,
          url: '/',
          vibrate: [300, 100, 300],
          requireInteraction: false
        }, 10800);
        if (ok !== false) sent++;
      }
    }
    state.lastAir[key] = { cat: catBaru, ts: Date.now() };
  }
  return sent;
}

// --- Pemeriksa 5: Karhutla dekat kota (NASA FIRMS) ---
async function fetchFirmsHotspots() {
  const key = process.env.FIRMS_MAP_KEY;
  if (!key) return [];
  const url = `https://firms.modaps.eosdis.nasa.gov/api/area/csv/${key}/VIIRS_SNPP_NRT/94.5,-11.5,141.5,7.5/1`;
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return [];
    const csv = await res.text();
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
  } catch {
    return [];
  } finally {
    clearTimeout(t);
  }
}

export async function checkWildfires(state, send = sendPush) {
  if (!process.env.FIRMS_MAP_KEY) return 0;
  const subs = await loadSubscribers();
  if (subs.length === 0) return 0;

  const hotspots = await fetchFirmsHotspots();
  if (hotspots.length === 0) return 0;

  const COOLDOWN_MS = 12 * 3600 * 1000;
  let sent = 0;
  state.lastKarhutlaWarn = state.lastKarhutlaWarn || {};

  // Kelompokkan per kota dulu: cooldown per kota tidak boleh membuat hanya
  // satu warga sekota yang menerima peringatan.
  const cities = new Map();
  for (const sub of subs) {
    const key = `${sub.city.name}_${sub.city.lat.toFixed(2)}_${sub.city.lon.toFixed(2)}`;
    if (!cities.has(key)) cities.set(key, { city: sub.city, subs: [] });
    cities.get(key).subs.push(sub);
  }

  for (const [key, group] of cities) {
    if (isCooldownActive(state.lastKarhutlaWarn[key], COOLDOWN_MS)) continue;
    const near = hotspots.filter(
      (h) => h.conf === 'h' && Number.isFinite(h.lat) && Number.isFinite(h.lon) &&
        haversineKm(group.city.lat, group.city.lon, h.lat, h.lon) <= 50
    );
    const decision = wildfireDecision(near.length);
    if (!decision.send) continue;
    let berhasil = 0;
    for (const sub of group.subs) {
      const ok = await send(sub, {
        title: `🔥 Titik Api Aktif Dekat ${group.city.name}`,
        body: `${near.length} titik api satelit (kepercayaan tinggi) terdeteksi dalam radius 50 km. Waspada asap dan kebakaran lahan. Kenapa Anda menerima ini: ${decision.reason}.`,
        tag: `karhutla-${key}`,
        reason: decision.reason,
        source: 'NASA FIRMS',
        url: '/',
        vibrate: ALARM_VIBRATE,
        requireInteraction: false
      }, 21600);
      if (ok !== false) { berhasil++; sent++; }
    }
    if (berhasil > 0) state.lastKarhutlaWarn[key] = Date.now();
  }
  return sent;
}

let dailyTimer = null;
let reportTimer = null;

// --- Alarm darurat berbunyi berulang otomatis (tanpa pengaturan apa pun di HP) ---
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

// --- Laporan harian GeoSiaga (dikirim setiap hari walau tidak ada bencana) ---
const DAILY_TZ_OFFSET_MIN = 8 * 60; // WITA = UTC+8

function dailyHour() {
  return Number.parseInt(String(process.env.PUSH_DAILY_HOUR || '').trim(), 10) || 7; // 07:00 WITA default
}

export function buildDailyDigest(sub, info) {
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
  return {
    title: `📋 Laporan Berkala GeoSiaga — ${city.name}`,
    body: `${bagian.join(' • ').replace(/\.$/, '')}. ${info.hazard ? 'Kondisi WASPADA.' : 'Tetap pantau sumber resmi untuk perubahan terbaru.'}`,
    tag: `laporan-${new Date().toISOString().slice(0, 13)}`,
    url: '/',
    vibrate: [200, 100, 200],
    requireInteraction: false,
    daily: true,
    level: 'info',
    reason: 'Laporan berkala GeoSiaga untuk kota langganan Anda (cuaca & kualitas udara Open-Meteo, gempa BMKG)',
    source: 'Open-Meteo & BMKG'
  };
}

async function fetchCityWeather(city) {
  try {
    const res = await fetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${city.lat}&longitude=${city.lon}&current=temperature_2m,weather_code,precipitation_probability`,
      { signal: AbortSignal.timeout(8000) }
    );
    if (!res.ok) return null;
    const cur = (await res.json())?.current || {};
    if (!Number.isFinite(cur.temperature_2m)) return null;
    return { temp: `${Math.round(cur.temperature_2m)}°C`, desc: deskripsiCuaca(cur.weather_code) };
  } catch {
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

async function labelUdara(aqi) {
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
    if (!res.ok) return null;
    const cur = (await res.json())?.current || {};
    if (cur.european_aqi == null) return null;
    return `European AQI ${Math.round(cur.european_aqi)} (${await labelUdara(cur.european_aqi)})`;
  } catch {
    return null;
  }
}

async function sendDailyDigest() {
  const subs = await loadSubscribers();
  if (subs.length === 0) return 0;
  let sent = 0;
  for (const sub of subs) {
    try {
      const [weather, udara] = await Promise.all([fetchCityWeather(sub.city), fetchCityAir(sub.city)]);
      let quakeInfo = null;
      try {
        const quakes = await fetchFeltQuakes();
        const q = quakes && quakes[0];
        if (q) quakeInfo = `M${q.magnitude.toFixed(1)} ${q.wilayah} (${q.tanggal})`;
      } catch { quakeInfo = null; }
      const payload = buildDailyDigest(sub, { weather, quake: quakeInfo, udara, hazard: null });
      const ok = await sendPush(sub, payload, 21600);
      if (ok) sent++;
    } catch (err) {
      console.error('[push] Laporan harian gagal untuk', sub.city?.name, err.message);
    }
  }
  console.log(`[push] Laporan harian terkirim ke ${sent} langganan`);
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

// kirim satu topik spesifik sebagai notifikasi tersendiri
async function kirimTopik(topik) {
  const subs = await loadSubscribers();
  if (subs.length === 0) return 0;
  let sent = 0;
  const stamp = new Date().toISOString().slice(0, 13); // per jam: notif beda terlihat "baru"
  for (const sub of subs) {
    let payload = null;
    if (topik === 'cuaca') {
      const w = await fetchCityWeather(sub.city);
      if (w) payload = {
        title: `🌦️ Cuaca Saat Ini — ${sub.city.name}`,
        body: `${w.desc}. Suhu ${w.temp}.`,
        tag: `cuaca-${stamp}`
      };
    } else if (topik === 'udara') {
      const a = await fetchCityAqi(sub.city.lat, sub.city.lon);
      if (a) payload = {
        title: `🍃 Kualitas Udara — ${sub.city.name}`,
        body: `European AQI ${a.aqi} (${a.label}); skala ini berbeda dari US AQI di aplikasi. Sumber Open-Meteo.`,
        tag: `udara-${stamp}`
      };
    } else if (topik === 'gempa') {
      try {
        const q = (await fetchFeltQuakes())[0];
        if (q) payload = {
          title: `🌎 Gempa Terakhir Terdeteksi`,
          body: `M${q.magnitude.toFixed(1)} — ${q.wilayah} (${q.tanggal}). ${q.potensi || ''}`.trim(),
          tag: `gempa-status-${stamp}`
        };
      } catch { payload = null; }
    }
    if (payload) {
      const ok = await sendPush(sub, {
        ...payload, url: '/', vibrate: [200, 100, 200], requireInteraction: false
      }, 10800);
      if (ok) sent++;
    }
  }
  return sent;
}

function jadwalkanStatusAcak() {
  // laporan status satu-topik, di waktu acak — bukan jam tetap, bukan gabungan
  const cfg = statusConfig();
  const acak = (min, max) => min + Math.floor(Math.random() * (max - min + 1));
  const TOPIK = ['cuaca', 'udara', 'gempa'];
  const tick = async () => {
    const topik = TOPIK[Math.floor(Math.random() * TOPIK.length)];
    await kirimTopik(topik).catch(() => {});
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
      reportTimer = setTimeout(reportTick, menit * 60 * 1000);
    };
    reportTimer = setTimeout(reportTick, menit * 60 * 1000);
    console.log(`[push] Laporan gabungan rutin: tiap ${menit} menit`);
  }
}

function jadwalkanLaporanHarian(state) {
  if (dailyTimer) return; // jadwal harian hanya dibuat sekali
  if (statusConfig().mode === 'random') { jadwalkanStatusAcak(); return; }
  const now = new Date();
  const lokal = new Date(now.getTime() + (DAILY_TZ_OFFSET_MIN + now.getTimezoneOffset()) * 60000);
  const jamHarian = dailyHour();
  const target = new Date(lokal);
  target.setHours(jamHarian, 0, 0, 0);
  if (lokal >= target) target.setDate(target.getDate() + 1);
  const tglHariIni = lokal.toISOString().slice(0, 10);
  if (state.lastDailyDigest !== tglHariIni && (jamHarian * 60 - (lokal.getHours() * 60 + lokal.getMinutes())) <= 15) {
    // sudah lewat jadwal hari ini & belum terkirim -> kirim sekarang
    state.lastDailyDigest = tglHariIni;
    sendDailyDigest().catch(() => {});
  }
  let ms = target - lokal;
  const tick = () => {
    const st = new Date();
    const l = new Date(st.getTime() + (DAILY_TZ_OFFSET_MIN + st.getTimezoneOffset()) * 60000);
    const hari = l.toISOString().slice(0, 10);
    if (hari !== state.lastDailyDigest) {
      state.lastDailyDigest = hari;
      sendDailyDigest().catch(() => {});
    }
    dailyTimer = setTimeout(tick, 24 * 3600 * 1000);
  };
  dailyTimer = setTimeout(tick, ms);
  console.log(`[push] Laporan harian dijadwalkan pukul ${String(dailyHour()).padStart(2, '0')}:00 WITA`);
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
export async function pushSimulasiHandler(request) {
  const kunciServer = String(process.env.PUSH_SIM_KEY || '').trim();
  if (!kunciServer) {
    return new Response(JSON.stringify({ ok: false, pesan: 'Simulasi belum aktif: set PUSH_SIM_KEY di environment' }), {
      status: 503, headers: { 'Content-Type': 'application/json' }
    });
  }
  if (!isAuthorizedAdmin(request, kunciServer)) {
    return new Response(JSON.stringify({ ok: false, pesan: 'Kunci simulasi salah' }), {
      status: 401, headers: { 'Content-Type': 'application/json' }
    });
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
    return new Response(JSON.stringify({ ok: false, pesan: `Jenis tidak dikenal. Pilihan: ${Object.keys(daftar).join(', ')}` }), {
      status: 400, headers: { 'Content-Type': 'application/json' }
    });
  }

  const subs = await loadSubscribers();
  if (subs.length === 0) {
    return new Response(JSON.stringify({ ok: false, pesan: 'Belum ada langganan' }), {
      status: 404, headers: { 'Content-Type': 'application/json' }
    });
  }

  let terkirim = 0;
  for (const sub of subs) {
    const sukses = await sendPush(sub, payload, 600);
    if (sukses) terkirim++;
    if (payload.urgent) ulangiAlarmDarurat(sub, payload);
  }
  console.log(`[push] Simulasi ${jenis}: terkirim ${terkirim} dari ${subs.length} langganan`);
  return new Response(JSON.stringify({ ok: true, jenis, terkirim, total: subs.length }), {
    status: 200, headers: { 'Content-Type': 'application/json' }
  });
}

// --- Pemeriksa 6: notifikasi setiap ada perubahan data ---
// Cuaca, kualitas udara, tingkat gunung api, dan jumlah titik panas dibandingkan
// dengan rekaman terakhir. Bila berubah, satu ringkasan dikirim per sasaran.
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
    if (!res.ok) return null;
    const c = (await res.json())?.current;
    if (!c || c.temperature_2m == null) return null;
    return {
      suhu: Math.round(c.temperature_2m),
      kode: c.weather_code,
      kondisi: LABEL_CUACA[c.weather_code] || `kode ${c.weather_code}`,
      angin: Math.round(c.wind_speed_10m ?? 0)
    };
  } catch { return null; }
}

async function ambilStatusGunung() {
  try {
    const res = await volcanoesHandler(new Request('https://lokal/api/volcanoes'));
    if (!res.ok) return null;
    const data = await res.json();
    return data && data.statuses && Object.keys(data.statuses).length ? data.statuses : null;
  } catch { return null; }
}

async function ambilJumlahTitikPanas() {
  try {
    const res = await hotspotsHandler(new Request('https://lokal/api/hotspots'));
    if (!res.ok) return null;
    const data = await res.json();
    if (data?.stale) return null;
    return Number.isFinite(data?.jumlah) ? data.jumlah : null;
  } catch { return null; }
}

export async function checkDataChanges(state, send = sendPush) {
  if (String(process.env.PUSH_PERUBAHAN || 'on').toLowerCase() === 'off') return 0;
  const subs = await loadSubscribers();
  if (subs.length === 0) return 0;

  const cooldownMs = (Number.parseInt(String(process.env.PUSH_PERUBAHAN_COOLDOWN_MIN || '').trim(), 10) || 5) * 60000;
  const capHarian = Number.parseInt(String(process.env.PUSH_PERUBAHAN_CAP_HARIAN || '').trim(), 10) || 40;
  const hariIni = new Date().toISOString().slice(0, 10);
  if (!state.perubahanHarian || state.perubahanHarian.tanggal !== hariIni) {
    state.perubahanHarian = { tanggal: hariIni, perangkat: {} };
  }
  state.perubahanHarian.perangkat = state.perubahanHarian.perangkat || {};
  state.perubahan = state.perubahan || { terakhir: {}, snapshot: {}, gunung: null, titikPanas: null };
  state.perubahan.terakhir = state.perubahan.terakhir || {};
  state.perubahan.snapshot = state.perubahan.snapshot || {};

  let sent = 0;

  // Setiap jenis perubahan dikirim sebagai notifikasi tersendiri.
  const kirim = async (sub, payload, kunci) => {
    const idPerangkat = String(sub.endpoint).slice(-24);
    const jumlah = state.perubahanHarian.perangkat[idPerangkat] || 0;
    if (jumlah >= capHarian) return false;
    const ok = await send(sub, payload, 3600);
    if (ok) {
      state.perubahanHarian.perangkat[idPerangkat] = jumlah + 1;
      state.perubahan.terakhir[kunci] = Date.now();
    }
    return ok;
  };

  const sebar = async (daftar, penerima, kunciDasar) => {
    for (const item of daftar) {
      const kunci = `${kunciDasar}|${item.jenis}`;
      if (Date.now() - (state.perubahan.terakhir[kunci] || 0) < cooldownMs) continue;
      for (const sub of penerima) {
        const alasan = item.alasan || 'Data yang dipantau berubah dari pemeriksaan sebelumnya';
        const ok = await kirim(sub, {
          title: item.judul,
          body: `${item.isi} Kenapa Anda menerima ini: ${alasan}.`,
          tag: `perubahan-${item.jenis}-${kunciDasar}`,
          url: '/',
          vibrate: [200, 100, 200],
          requireInteraction: false,
          level: 'info',
          reason: alasan,
          source: item.sumber || 'Open-Meteo'
        }, kunci);
        if (ok) sent++;
      }
    }
  };

  // --- A. Perubahan per kota: cuaca & kualitas udara ---
  const kota = new Map();
  for (const s of subs) {
    if (!s.city || s.city.lat == null) continue;
    const key = `${s.city.name}_${Number(s.city.lat).toFixed(2)}_${Number(s.city.lon).toFixed(2)}`;
    if (!kota.has(key)) kota.set(key, { city: s.city, subs: [] });
    kota.get(key).subs.push(s);
  }

  for (const [key, group] of kota) {
    const cuaca = await fetchCuacaTerkini(group.city.lat, group.city.lon);
    const udara = await fetchCityAqi(group.city.lat, group.city.lon);
    const lama = state.perubahan.snapshot[key];
    const daftar = [];
    const namaKota = group.city.name;

    if (lama && cuaca) {
      if (lama.suhu != null && Math.abs(cuaca.suhu - lama.suhu) >= 1) {
        daftar.push({
          jenis: 'suhu',
          judul: `🌡️ Suhu ${namaKota} ${cuaca.suhu > lama.suhu ? 'Naik' : 'Turun'}`,
          isi: `Dari ${lama.suhu}°C menjadi ${cuaca.suhu}°C.`,
          alasan: `Suhu berubah ${Math.abs(cuaca.suhu - lama.suhu)}°C (ambang laporan 1°C, sumber Open-Meteo)`,
          sumber: 'Open-Meteo'
        });
      }
      if (lama.kode != null && cuaca.kode !== lama.kode) {
        daftar.push({
          jenis: 'cuaca',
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
        judul: `🌫️ Kualitas Udara ${namaKota} Berubah`,
        isi: `${lama.aqiLabel} menjadi ${udara.label} (European AQI ${udara.aqi}).`,
        alasan: 'Kategori European AQI berubah dari pemeriksaan sebelumnya (sumber Open-Meteo)',
        sumber: 'Open-Meteo'
      });
    }

    state.perubahan.snapshot[key] = {
      suhu: cuaca ? cuaca.suhu : (lama ? lama.suhu : null),
      kode: cuaca ? cuaca.kode : (lama ? lama.kode : null),
      kondisi: cuaca ? cuaca.kondisi : (lama ? lama.kondisi : null),
      aqi: udara ? udara.aqi : (lama ? lama.aqi : null),
      aqiLabel: udara ? udara.label : (lama ? lama.aqiLabel : null),
      ts: Date.now()
    };

    if (daftar.length) await sebar(daftar, group.subs, key);
  }

  // --- B. Perubahan nasional: tingkat gunung api & jumlah titik panas ---
  const statusGunung = await ambilStatusGunung();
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
          judul: `🌋 Status Gunung Api Naik (${naik.length})`,
          isi: `${naik.slice(0, 4).join(' • ')}${naik.length > 4 ? ` • +${naik.length - 4} lainnya` : ''}`,
          alasan: 'Tingkat aktivitas gunung api berubah dari pemeriksaan sebelumnya (sumber PVMBG/MAGMA)',
          sumber: 'PVMBG/MAGMA'
        });
      }
      if (turun.length) {
        daftarGunung.push({
          jenis: 'gunung-turun',
          judul: `🌋 Status Gunung Api Turun (${turun.length})`,
          isi: `${turun.slice(0, 4).join(' • ')}${turun.length > 4 ? ` • +${turun.length - 4} lainnya` : ''}`,
          alasan: 'Tingkat aktivitas gunung api berubah dari pemeriksaan sebelumnya (sumber PVMBG/MAGMA)',
          sumber: 'PVMBG/MAGMA'
        });
      }
      if (daftarGunung.length) await sebar(daftarGunung, subs, 'nasional');
    }
    state.perubahan.gunung = statusGunung;
  }

  const jumlahPanas = await ambilJumlahTitikPanas();
  if (jumlahPanas != null) {
    const lamaP = state.perubahan.titikPanas;
    if (lamaP != null && Math.abs(jumlahPanas - lamaP) >= 50) {
      const selisih = jumlahPanas - lamaP;
      await sebar([{
        jenis: 'titik-panas',
        judul: `🔥 Titik Panas ${selisih > 0 ? 'Bertambah' : 'Berkurang'} ${Math.abs(selisih)}`,
        isi: `Kini ${jumlahPanas} titik panas terpantau satelit di Indonesia.`,
        alasan: `Jumlah titik panas berubah ${Math.abs(selisih)} (ambang laporan 50 titik, sumber NASA FIRMS)`,
        sumber: 'NASA FIRMS'
      }], subs, 'nasional');
    }
    state.perubahan.titikPanas = jumlahPanas;
  }

  return sent;
}

// --- Loop pemantauan ---
let watcherTimer = null;

export function startPushWatcher() {
  if (watcherTimer) return;
  if (!ensureWebpush()) {
    console.log('[push] Notifikasi dinonaktifkan. Set VAPID_PUBLIC_KEY & VAPID_PRIVATE_KEY untuk mengaktifkan.');
    return;
  }

  let running = false;
  const run = async () => {
    if (running) return; // cegah dua putaran pemantauan tumpang tindih
    running = true;
    const state = await loadState();
    try {
      // Isolasi error: satu sumber gagal tidak mematikan pemeriksa lain.
      const jalan = async (nama, fn) => {
        try { return await fn(state); }
        catch (err) { console.error(`[push] Pemeriksa ${nama} gagal:`, err.message); return 0; }
      };
      const n1 = await jalan('gempa', checkEarthquakes);
      const n2 = await jalan('hujan-lebat', checkHeavyRain);
      const n3 = await jalan('karhutla', checkWildfires);
      const n4 = await jalan('bakal-hujan', checkRainIncoming);
      const n5 = await jalan('udara', checkAir);
      const n6 = await jalan('perubahan-data', checkDataChanges);
      jadwalkanLaporanHarian(state);
      if (n1 + n2 + n3 + n4 + n5 + n6 > 0) {
        console.log(`[push] Terkirim: ${n1} gempa, ${n2} hujan lebat, ${n3} karhutla, ${n4} bakal-hujan, ${n5} udara, ${n6} perubahan-data`);
      }
    } catch (err) {
      console.error('[push] Kesalahan pemantauan:', err.message);
    } finally {
      await saveState(state).catch((err) => console.error('[push] Gagal menyimpan state:', err.message));
      running = false;
    }
  };

  run();
  const menit = intervalMenit();
  watcherTimer = setInterval(run, menit * 60 * 1000);
  console.log(`[push] Pemantau bencana aktif (cek tiap ${menit} menit)`);
  if (process.env.PUSH_TEST_ALARM === '1') kirimUjiAlarm();
}

export function stopPushWatcher() {
  if (watcherTimer) clearInterval(watcherTimer);
  watcherTimer = null;
}
