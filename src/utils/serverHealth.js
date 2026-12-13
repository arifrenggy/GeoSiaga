/**
 * Normalisasi status kesehatan server dari GET /api/push/status untuk
 * panel Status Sumber Data. Murni dan teruji; data rusak/tidak dikenal
 * ditampilkan apa adanya sebagai "tidak diketahui", bukan dianggap sehat.
 */

const SOURCE_STATUSES = ['ok', 'gagal', 'gagal-berulang', 'basi', 'belum-dicek', 'tidak-dikonfigurasi'];

function text(value) {
  return typeof value === 'string' ? value : '';
}

function timeOrNull(value) {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? value : null;
}

export function normalizeServerHealth(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const watcherRaw = input.watcher && typeof input.watcher === 'object' ? input.watcher : {};
  const sumber = (Array.isArray(input.sumber) ? input.sumber : [])
    .filter((s) => s && typeof s === 'object')
    .map((s) => ({
      id: text(s.id),
      nama: text(s.nama) || text(s.id) || 'Sumber tidak diketahui',
      status: SOURCE_STATUSES.includes(s.status) ? s.status : 'belum-dicek',
      label: text(s.label),
      terakhirDicek: timeOrNull(s.terakhirDicek),
      terakhirBerhasil: timeOrNull(s.terakhirBerhasil),
      terakhirGagal: timeOrNull(s.terakhirGagal),
      kegagalanBerurutan: Number.isFinite(s.kegagalanBerurutan) ? s.kegagalanBerurutan : 0,
      kesalahanTerakhir: text(s.kesalahanTerakhir) || null,
      riwayat: (Array.isArray(s.riwayat) ? s.riwayat : [])
        .filter((h) => h && typeof h === 'object' && timeOrNull(h.at))
        .slice(0, 10)
        .map((h) => ({ at: h.at, ok: h.ok === true, error: text(h.error) || null }))
    }));
  const cadanganRaw = input.cadangan && typeof input.cadangan === 'object' ? input.cadangan : {};
  return {
    diperbarui: timeOrNull(input.diperbarui),
    watcher: {
      aktif: watcherRaw.aktif === true,
      basi: watcherRaw.basi === true,
      label: text(watcherRaw.label),
      intervalMenit: Number.isFinite(watcherRaw.intervalMenit) ? watcherRaw.intervalMenit : null,
      siklusTerakhirSelesai: timeOrNull(watcherRaw.siklusTerakhirSelesai),
      siklusTerakhirOk: typeof watcherRaw.siklusTerakhirOk === 'boolean'
        ? watcherRaw.siklusTerakhirOk
        : null,
      jumlahSiklus: Number.isFinite(watcherRaw.jumlahSiklus) ? watcherRaw.jumlahSiklus : 0
    },
    sumber,
    cadangan: {
      terakhir: timeOrNull(cadanganRaw.terakhir),
      dibuat: Array.isArray(cadanganRaw.dibuat) ? cadanganRaw.dibuat.map(text).filter(Boolean) : [],
      kesalahan: Array.isArray(cadanganRaw.kesalahan)
        ? cadanganRaw.kesalahan.map(text).filter(Boolean)
        : [],
      retensi: Number.isFinite(cadanganRaw.retensi) ? cadanganRaw.retensi : null
    }
  };
}

/** Ringkasan satu baris: berapa sumber server yang terganggu. */
export function serverHealthSummary(health) {
  if (!health) return null;
  const terganggu = health.sumber.filter((s) => s.status !== 'ok').length;
  if (!health.watcher.aktif) return 'pemantau server tidak aktif';
  if (health.watcher.basi) return 'heartbeat pemantau server basi';
  return terganggu
    ? `${terganggu} sumber server terganggu/belum dicek`
    : 'pemantau server sehat';
}
