/**
 * Pemantauan kesehatan operasional GeoSiaga: heartbeat siklus watcher,
 * keberhasilan/kegagalan terakhir per sumber yang dicek server, deteksi
 * basi/gagal berulang, log terstruktur, dan webhook admin opsional.
 *
 * Prinsip kejujuran data: sumber yang belum pernah dicek ditampilkan
 * "belum-dicek", yang terakhir gagal ditampilkan gagal (bukan segar),
 * dan keberhasilan lama yang melewati ambang basi ditampilkan "basi".
 * Riwayat hasil per sumber disimpan terbatas (ring buffer) dan bisa
 * diserialkan ke push-state.json agar tidak hilang saat server restart.
 */

export const REPEATED_FAILURE_THRESHOLD = 3;
const MAX_HISTORY_PER_SOURCE = 10;
const MAX_ERROR_LENGTH = 200;

/**
 * Sumber yang benar-benar diambil server watcher. staleAfterMs adalah
 * ambang "basi": keberhasilan terakhir yang lebih tua dari ini tidak lagi
 * boleh ditampilkan seolah segar. BMKG dicek tiap siklus; Open-Meteo
 * per lokasi bisa berjeda karena cooldown pemeriksa (udara 6 jam), jadi
 * ambangnya lebih longgar dan labelnya tetap menyebut waktu terakhir.
 */
export const SOURCE_DEFS = {
  bmkg: { nama: 'BMKG (gempa)', staleAfterMs: null }, // dihitung dari interval watcher
  'open-meteo': { nama: 'Open-Meteo (cuaca, hujan & udara)', staleAfterMs: 8 * 3600 * 1000 },
  'nasa-firms': { nama: 'NASA FIRMS (titik panas/karhutla)', staleAfterMs: 8 * 3600 * 1000 },
  'pvmbg-magma': { nama: 'PVMBG / MAGMA (gunung api)', staleAfterMs: 8 * 3600 * 1000 }
};

/** Bersihkan pesan error untuk log/status publik: tanpa URL (bisa memuat kunci). */
export function sanitizeHealthError(error) {
  const text = String(error?.message || error || 'kesalahan tidak diketahui')
    .replace(/https?:\/\/\S+/gi, '[url]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_ERROR_LENGTH);
  return text || 'kesalahan tidak diketahui';
}

function iso(epoch) {
  return Number.isFinite(epoch) && epoch > 0 ? new Date(epoch).toISOString() : null;
}

function emptySource() {
  return {
    lastCheckedAt: null,
    lastSuccessAt: null,
    lastFailureAt: null,
    lastError: null,
    consecutiveFailures: 0,
    totalChecks: 0,
    totalFailures: 0,
    notConfigured: false,
    history: [] // {at, ok, error} terbaru dulu, maks MAX_HISTORY_PER_SOURCE
  };
}

/**
 * Webhook admin opsional. URL hanya dari env ADMIN_WEBHOOK_URL (tanpa nilai
 * default); tanpa URL tidak ada yang dikirim. Kegagalan webhook tidak pernah
 * menjatuhkan watcher (semua error ditelan dan dicatat di log terstruktur).
 * Anti-spam: cooldown per kunci kejadian (mis. "gagal-berulang:bmkg").
 */
export function createAdminWebhook({
  getUrl = () => process.env.ADMIN_WEBHOOK_URL,
  cooldownMs = 60 * 60 * 1000,
  fetchImpl = (...args) => fetch(...args),
  logger = console,
  now = () => Date.now()
} = {}) {
  const lastSentByKey = new Map();

  function validUrl(raw) {
    const value = String(raw || '').trim();
    if (!value) return null;
    try {
      const url = new URL(value);
      const local = ['localhost', '127.0.0.1', '::1'].includes(url.hostname);
      if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) return null;
      return url.toString();
    } catch {
      return null;
    }
  }

  return {
    configured() {
      return Boolean(validUrl(getUrl()));
    },
    /** Kirim bila terkonfigurasi dan cooldown lewat. Selalu resolve boolean. */
    async notify(key, payload) {
      const url = validUrl(getUrl());
      if (!url) return false;
      const at = now();
      const last = lastSentByKey.get(key) || 0;
      if (at - last < cooldownMs) return false;
      // Tandai sebelum kirim agar kegagalan webhook pun tidak jadi badai retry.
      lastSentByKey.set(key, at);
      try {
        const res = await fetchImpl(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ app: 'GeoSiaga', ...payload }),
          signal: AbortSignal.timeout(5000)
        });
        if (!res?.ok) {
          logger.warn?.(JSON.stringify({
            ts: new Date(at).toISOString(), level: 'warn', event: 'admin_webhook_failed',
            key, status: res?.status ?? null
          }));
          return false;
        }
        return true;
      } catch (err) {
        logger.warn?.(JSON.stringify({
          ts: new Date(at).toISOString(), level: 'warn', event: 'admin_webhook_failed',
          key, error: sanitizeHealthError(err)
        }));
        return false;
      }
    },
    _resetForTest() {
      lastSentByKey.clear();
    }
  };
}

/**
 * Pelacak kesehatan. Semua waktu epoch ms; `now` bisa disuntik untuk test.
 * Logger menerima satu baris JSON per kejadian penting (gagal, pulih,
 * siklus selesai, cadangan) agar mudah dicari di log Railway.
 */
export function createHealthTracker({
  now = () => Date.now(),
  logger = console,
  webhook = null,
  repeatedThreshold = REPEATED_FAILURE_THRESHOLD
} = {}) {
  const sources = {};
  for (const id of Object.keys(SOURCE_DEFS)) sources[id] = emptySource();

  const watcher = {
    active: false,
    startedAt: null,
    intervalMinutes: null,
    lastCycleStartedAt: null,
    lastCycleFinishedAt: null,
    lastCycleOk: null,
    lastCycleDurationMs: null,
    lastCycleError: null,
    cycleCount: 0,
    failedCycleCount: 0
  };
  let lastBackup = null; // {at, created, skipped, pruned, errors}

  function log(level, event, fields = {}) {
    const line = JSON.stringify({ ts: new Date(now()).toISOString(), level, event, ...fields });
    if (level === 'error') logger.error?.(line);
    else if (level === 'warn') logger.warn?.(line);
    else logger.log?.(line);
  }

  function sourceState(id) {
    if (!sources[id]) sources[id] = emptySource();
    return sources[id];
  }

  function recordSource(id, ok, { error = null, at = now() } = {}) {
    const state = sourceState(id);
    const wasRepeated = state.consecutiveFailures >= repeatedThreshold;
    state.notConfigured = false;
    state.lastCheckedAt = at;
    state.totalChecks += 1;
    if (ok) {
      state.lastSuccessAt = at;
      state.consecutiveFailures = 0;
      state.history.unshift({ at, ok: true, error: null });
    } else {
      state.lastFailureAt = at;
      state.lastError = sanitizeHealthError(error);
      state.consecutiveFailures += 1;
      state.totalFailures += 1;
      state.history.unshift({ at, ok: false, error: state.lastError });
    }
    state.history = state.history.slice(0, MAX_HISTORY_PER_SOURCE);

    if (!ok) {
      log('warn', 'source_check_failed', {
        source: id, consecutiveFailures: state.consecutiveFailures, error: state.lastError
      });
      if (state.consecutiveFailures === repeatedThreshold && webhook) {
        // Transisi masuk gagal-berulang saja; cooldown webhook menahan sisanya.
        void webhook.notify(`gagal-berulang:${id}`, {
          event: 'source_repeated_failure',
          source: id,
          sourceName: SOURCE_DEFS[id]?.nama || id,
          consecutiveFailures: state.consecutiveFailures,
          lastError: state.lastError,
          lastSuccessAt: iso(state.lastSuccessAt),
          at: iso(at)
        });
      }
    } else if (wasRepeated) {
      log('info', 'source_recovered', { source: id, lastFailureAt: iso(state.lastFailureAt) });
      if (webhook) {
        void webhook.notify(`pulih:${id}`, {
          event: 'source_recovered',
          source: id,
          sourceName: SOURCE_DEFS[id]?.nama || id,
          lastFailureAt: iso(state.lastFailureAt),
          at: iso(at)
        });
      }
    }
    return state;
  }

  function markNotConfigured(id, { at = now() } = {}) {
    const state = sourceState(id);
    state.notConfigured = true;
    state.lastCheckedAt = at;
    return state;
  }

  function sourceStatus(id, at, intervalMinutes) {
    const state = sourceState(id);
    const def = SOURCE_DEFS[id] || { nama: id, staleAfterMs: 8 * 3600 * 1000 };
    const staleAfterMs = def.staleAfterMs ??
      Math.max(15 * 60 * 1000, 3 * (Number(intervalMinutes) || 5) * 60 * 1000);

    let code;
    let label;
    if (state.notConfigured && !state.lastSuccessAt) {
      code = 'tidak-dikonfigurasi';
      label = 'Tidak dikonfigurasi di server (kunci sumber belum diset)';
    } else if (!state.lastCheckedAt || state.totalChecks === 0) {
      code = 'belum-dicek';
      label = 'Belum pernah dicek server sejak pencatatan dimulai';
    } else if (state.consecutiveFailures >= repeatedThreshold) {
      code = 'gagal-berulang';
      label = `Gagal ${state.consecutiveFailures} kali berurutan`;
    } else if (state.consecutiveFailures > 0) {
      code = 'gagal';
      label = `Pemeriksaan terakhir gagal (${state.consecutiveFailures} kali berurutan)`;
    } else if (state.lastSuccessAt && at - state.lastSuccessAt > staleAfterMs) {
      code = 'basi';
      label = 'Keberhasilan terakhir sudah lama (basi)';
    } else {
      code = 'ok';
      label = 'Pemeriksaan terakhir berhasil';
    }

    return {
      id,
      nama: def.nama,
      status: code,
      label,
      terakhirDicek: iso(state.lastCheckedAt),
      terakhirBerhasil: iso(state.lastSuccessAt),
      terakhirGagal: iso(state.lastFailureAt),
      kegagalanBerurutan: state.consecutiveFailures,
      totalPemeriksaan: state.totalChecks,
      totalKegagalan: state.totalFailures,
      kesalahanTerakhir: state.consecutiveFailures > 0 ? state.lastError : null,
      riwayat: state.history.map((h) => ({ at: iso(h.at), ok: h.ok, error: h.error }))
    };
  }

  return {
    recordSource,
    markNotConfigured,
    setWatcherActive(active, { intervalMinutes = null, at = now() } = {}) {
      watcher.active = Boolean(active);
      if (active && !watcher.startedAt) watcher.startedAt = at;
      if (intervalMinutes) watcher.intervalMinutes = intervalMinutes;
    },
    cycleStarted(at = now()) {
      watcher.lastCycleStartedAt = at;
    },
    cycleFinished({ ok = true, error = null, at = now() } = {}) {
      watcher.lastCycleFinishedAt = at;
      watcher.lastCycleOk = Boolean(ok);
      watcher.lastCycleError = ok ? null : sanitizeHealthError(error);
      watcher.lastCycleDurationMs = watcher.lastCycleStartedAt
        ? Math.max(0, at - watcher.lastCycleStartedAt)
        : null;
      watcher.cycleCount += 1;
      if (!ok) watcher.failedCycleCount += 1;
      log(ok ? 'info' : 'error', 'watcher_cycle_finished', {
        ok: Boolean(ok),
        durationMs: watcher.lastCycleDurationMs,
        cycleCount: watcher.cycleCount,
        ...(ok ? {} : { error: watcher.lastCycleError })
      });
    },
    recordBackup(result, at = now()) {
      lastBackup = {
        at,
        created: Array.isArray(result?.created) ? result.created : [],
        skipped: Array.isArray(result?.skipped) ? result.skipped : [],
        pruned: Array.isArray(result?.pruned) ? result.pruned : [],
        errors: Array.isArray(result?.errors) ? result.errors.map((e) => sanitizeHealthError(e)) : []
      };
      log(lastBackup.errors.length ? 'warn' : 'info', 'push_backup_finished', {
        created: lastBackup.created.length,
        skipped: lastBackup.skipped.length,
        pruned: lastBackup.pruned.length,
        errors: lastBackup.errors
      });
      return lastBackup;
    },
    hasData() {
      return watcher.cycleCount > 0 ||
        Object.values(sources).some((s) => s.totalChecks > 0 || s.notConfigured);
    },
    /** Snapshot publik yang jujur untuk /api/push/status (tanpa data pribadi). */
    snapshot({ at = now(), intervalMinutes = watcher.intervalMinutes } = {}) {
      const interval = Number(intervalMinutes) || watcher.intervalMinutes || 5;
      const staleAfterMs = Math.max(15 * 60 * 1000, 3 * interval * 60 * 1000);
      const lastHeartbeat = watcher.lastCycleFinishedAt || watcher.lastCycleStartedAt;
      const watcherStale = watcher.active && lastHeartbeat
        ? at - lastHeartbeat > staleAfterMs
        : false;
      return {
        watcher: {
          aktif: watcher.active,
          intervalMenit: interval,
          mulaiSejak: iso(watcher.startedAt),
          siklusTerakhirMulai: iso(watcher.lastCycleStartedAt),
          siklusTerakhirSelesai: iso(watcher.lastCycleFinishedAt),
          siklusTerakhirOk: watcher.lastCycleOk,
          durasiSiklusTerakhirMs: watcher.lastCycleDurationMs,
          kesalahanSiklusTerakhir: watcher.lastCycleError,
          jumlahSiklus: watcher.cycleCount,
          jumlahSiklusGagal: watcher.failedCycleCount,
          basi: watcherStale,
          label: !watcher.active
            ? 'Pemantau server tidak aktif (push/VAPID belum dikonfigurasi atau server baru menyala)'
            : watcherStale
              ? 'Heartbeat pemantau basi: siklus terakhir sudah lama'
              : watcher.lastCycleFinishedAt
                ? 'Pemantau berjalan'
                : 'Pemantau baru mulai, siklus pertama belum selesai'
        },
        sumber: Object.keys(SOURCE_DEFS).map((id) => sourceStatus(id, at, interval)),
        cadangan: lastBackup
          ? {
              terakhir: iso(lastBackup.at),
              dibuat: lastBackup.created,
              dilewati: lastBackup.skipped,
              dipangkas: lastBackup.pruned,
              kesalahan: lastBackup.errors
            }
          : null
      };
    },
    /** Bentuk mentah untuk disimpan di push-state.json. */
    serialize() {
      return JSON.parse(JSON.stringify({ sources, watcher, lastBackup }));
    },
    /** Muat kembali dari push-state.json; data rusak diabaikan per bagian. */
    restore(raw) {
      if (!raw || typeof raw !== 'object') return false;
      let restored = false;
      if (raw.sources && typeof raw.sources === 'object') {
        for (const id of Object.keys(SOURCE_DEFS)) {
          const saved = raw.sources[id];
          if (!saved || typeof saved !== 'object') continue;
          const state = emptySource();
          for (const field of ['lastCheckedAt', 'lastSuccessAt', 'lastFailureAt']) {
            state[field] = Number.isFinite(saved[field]) ? saved[field] : null;
          }
          state.lastError = typeof saved.lastError === 'string'
            ? sanitizeHealthError(saved.lastError)
            : null;
          state.consecutiveFailures = Math.max(0, Number.parseInt(saved.consecutiveFailures, 10) || 0);
          state.totalChecks = Math.max(0, Number.parseInt(saved.totalChecks, 10) || 0);
          state.totalFailures = Math.max(0, Number.parseInt(saved.totalFailures, 10) || 0);
          state.notConfigured = Boolean(saved.notConfigured);
          state.history = (Array.isArray(saved.history) ? saved.history : [])
            .filter((h) => h && Number.isFinite(h.at))
            .slice(0, MAX_HISTORY_PER_SOURCE)
            .map((h) => ({
              at: h.at,
              ok: Boolean(h.ok),
              error: h.ok ? null : sanitizeHealthError(h.error)
            }));
          sources[id] = state;
          restored = true;
        }
      }
      if (raw.watcher && typeof raw.watcher === 'object') {
        // active tidak dipulihkan: proses baru harus membuktikan dirinya hidup.
        watcher.startedAt = Number.isFinite(raw.watcher.startedAt) ? raw.watcher.startedAt : null;
        watcher.intervalMinutes = Number(raw.watcher.intervalMinutes) || null;
        watcher.lastCycleStartedAt = Number.isFinite(raw.watcher.lastCycleStartedAt)
          ? raw.watcher.lastCycleStartedAt : null;
        watcher.lastCycleFinishedAt = Number.isFinite(raw.watcher.lastCycleFinishedAt)
          ? raw.watcher.lastCycleFinishedAt : null;
        watcher.lastCycleOk = typeof raw.watcher.lastCycleOk === 'boolean'
          ? raw.watcher.lastCycleOk : null;
        watcher.lastCycleDurationMs = Number.isFinite(raw.watcher.lastCycleDurationMs)
          ? raw.watcher.lastCycleDurationMs : null;
        watcher.lastCycleError = typeof raw.watcher.lastCycleError === 'string'
          ? sanitizeHealthError(raw.watcher.lastCycleError) : null;
        watcher.cycleCount = Math.max(0, Number.parseInt(raw.watcher.cycleCount, 10) || 0);
        watcher.failedCycleCount = Math.max(0, Number.parseInt(raw.watcher.failedCycleCount, 10) || 0);
        restored = true;
      }
      if (raw.lastBackup && typeof raw.lastBackup === 'object' && Number.isFinite(raw.lastBackup.at)) {
        lastBackup = {
          at: raw.lastBackup.at,
          created: Array.isArray(raw.lastBackup.created) ? raw.lastBackup.created.map(String) : [],
          skipped: Array.isArray(raw.lastBackup.skipped) ? raw.lastBackup.skipped.map(String) : [],
          pruned: Array.isArray(raw.lastBackup.pruned) ? raw.lastBackup.pruned.map(String) : [],
          errors: Array.isArray(raw.lastBackup.errors)
            ? raw.lastBackup.errors.map((e) => sanitizeHealthError(e)) : []
        };
        restored = true;
      }
      return restored;
    }
  };
}
