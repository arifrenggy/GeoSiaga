/**
 * Checklist tas siaga bencana (logika murni, teruji).
 *
 * Prinsip privasi & offline (batch 5):
 * - Checklist hanya tersimpan LOKAL di perangkat ini (localStorage) dan
 *   tidak pernah dikirim ke server mana pun.
 * - Karena datanya lokal, checklist tetap bisa dibuka dan dicentang
 *   saat offline (komponennya ikut precache service worker).
 * - Daftar bawaan adalah saran umum, bukan klaim resmi; pengguna bebas
 *   menghapus/menambah item sesuai kebutuhan keluarganya.
 */

export const GO_BAG_STORAGE_KEY = 'geosiaga_go_bag_checklist';
export const GO_BAG_MAX_ITEMS = 60;
export const GO_BAG_LABEL_MAX = 80;

const DEFAULT_ITEMS = [
  { id: 'air-minum', label: 'Air minum botol', note: 'Cukup untuk beberapa hari per orang' },
  { id: 'makanan', label: 'Makanan siap saji & camilan berenergi', note: 'Tidak perlu dimasak, perhatikan tanggal kedaluwarsa' },
  { id: 'obat-p3k', label: 'Obat pribadi & P3K dasar', note: 'Termasuk obat rutin anggota keluarga' },
  { id: 'dokumen', label: 'Salinan dokumen penting', note: 'KTP, KK, dan dokumen lain dalam plastik kedap air' },
  { id: 'senter', label: 'Senter + baterai cadangan', note: '' },
  { id: 'powerbank', label: 'Powerbank & kabel pengisi', note: 'Pastikan terisi penuh, periksa berkala' },
  { id: 'pakaian', label: 'Pakaian ganti & selimut tipis', note: 'Dalam kantong kedap air bila bisa' },
  { id: 'uang-tunai', label: 'Uang tunai pecahan kecil', note: 'ATM/QRIS bisa tidak berfungsi saat darurat' },
  { id: 'peluit', label: 'Peluit', note: 'Untuk memberi tanda bila terjebak' },
  { id: 'masker', label: 'Masker', note: 'N95/KN95 bila ada, untuk debu dan asap' },
  { id: 'perlengkapan-mandi', label: 'Perlengkapan mandi & handuk kecil', note: '' },
  { id: 'jas-hujan', label: 'Jas hujan & kantong plastik', note: 'Kantong plastik juga untuk melindungi barang dari air' },
  { id: 'radio', label: 'Radio portabel', note: 'Untuk memantau informasi saat jaringan seluler terganggu' },
  { id: 'kebutuhan-khusus', label: 'Kebutuhan bayi / lansia / hewan peliharaan', note: 'Hapus item ini bila tidak diperlukan' }
];

/** Salinan baru daftar bawaan (semua belum tercentang). */
export function defaultGoBagItems() {
  return DEFAULT_ITEMS.map((item) => ({ ...item, custom: false, checked: false }));
}

function cleanLabel(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

/**
 * Normalisasi checklist dari sumber apa pun (localStorage lama/rusak).
 * Mengembalikan null bila bentuknya tidak dikenali sama sekali, dan []
 * bila pengguna memang menghapus semua item (keputusan itu dihormati,
 * tidak diam-diam dikembalikan ke daftar bawaan).
 */
export function normalizeGoBagItems(input) {
  const rawItems = Array.isArray(input) ? input : Array.isArray(input?.items) ? input.items : null;
  if (!rawItems) return null;

  const seenIds = new Set();
  const items = [];
  for (const raw of rawItems) {
    if (!raw || typeof raw !== 'object') continue;
    const label = cleanLabel(raw.label).slice(0, GO_BAG_LABEL_MAX);
    if (!label) continue;
    let id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim().slice(0, 80) : '';
    if (!id || seenIds.has(id)) {
      // Id hilang/ganda dari simpanan lama: buat id stabil dari posisi,
      // jangan buang item pengguna.
      let suffix = items.length + 1;
      id = `item-${suffix}`;
      while (seenIds.has(id)) {
        suffix += 1;
        id = `item-${suffix}`;
      }
    }
    seenIds.add(id);
    items.push({
      id,
      label,
      note: typeof raw.note === 'string' ? raw.note.replace(/\s+/g, ' ').trim().slice(0, 140) : '',
      custom: raw.custom === true,
      checked: raw.checked === true
    });
    if (items.length >= GO_BAG_MAX_ITEMS) break;
  }
  return items;
}

function generateItemId(items) {
  const existing = new Set(items.map((item) => item.id));
  let id = `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  let counter = 2;
  while (existing.has(id)) {
    id = `${id}-${counter}`;
    counter += 1;
  }
  return id;
}

/**
 * Tambah item sendiri. Menolak label kosong, terlalu panjang, duplikat
 * (tidak peka huruf besar/kecil), dan daftar yang sudah penuh — dengan
 * alasan yang bisa ditampilkan apa adanya ke pengguna.
 */
export function addGoBagItem(items, label, { id } = {}) {
  const current = normalizeGoBagItems(items) || [];
  const clean = cleanLabel(label);
  if (!clean) return { ok: false, reason: 'empty', message: 'Nama item tidak boleh kosong.', items: current };
  if (clean.length > GO_BAG_LABEL_MAX) {
    return {
      ok: false,
      reason: 'too-long',
      message: `Nama item maksimal ${GO_BAG_LABEL_MAX} karakter.`,
      items: current
    };
  }
  if (current.length >= GO_BAG_MAX_ITEMS) {
    return {
      ok: false,
      reason: 'full',
      message: `Checklist sudah berisi ${GO_BAG_MAX_ITEMS} item (batas maksimum). Hapus item lain dulu.`,
      items: current
    };
  }
  if (current.some((item) => item.label.toLowerCase() === clean.toLowerCase())) {
    return {
      ok: false,
      reason: 'duplicate',
      message: `Item "${clean}" sudah ada di checklist.`,
      items: current
    };
  }
  const itemId = typeof id === 'string' && id && !current.some((item) => item.id === id)
    ? id
    : generateItemId(current);
  const item = { id: itemId, label: clean, note: '', custom: true, checked: false };
  return { ok: true, item, items: [...current, item] };
}

/** Centang/lepas centang satu item berdasarkan id. */
export function toggleGoBagItem(items, id) {
  const current = normalizeGoBagItems(items) || [];
  return current.map((item) => (item.id === id ? { ...item, checked: !item.checked } : item));
}

/** Hapus satu item (bawaan maupun buatan sendiri). */
export function removeGoBagItem(items, id) {
  const current = normalizeGoBagItems(items) || [];
  return current.filter((item) => item.id !== id);
}

/** Reset centang: semua item tetap ada, centangnya dilepas. */
export function resetGoBagChecks(items) {
  const current = normalizeGoBagItems(items) || [];
  return current.map((item) => ({ ...item, checked: false }));
}

/**
 * Pulihkan item bawaan yang pernah dihapus, tanpa menghapus item buatan
 * sendiri dan tanpa mengubah centang item yang masih ada.
 */
export function mergeDefaultGoBagItems(items) {
  const current = normalizeGoBagItems(items) || [];
  const existingIds = new Set(current.map((item) => item.id));
  const existingLabels = new Set(current.map((item) => item.label.toLowerCase()));
  const missing = defaultGoBagItems().filter(
    (item) => !existingIds.has(item.id) && !existingLabels.has(item.label.toLowerCase())
  );
  return [...current, ...missing].slice(0, GO_BAG_MAX_ITEMS);
}

/** Progres kesiapan: jumlah tercentang, total, dan persen (0 bila kosong). */
export function goBagProgress(items) {
  const current = normalizeGoBagItems(items) || [];
  const checked = current.filter((item) => item.checked).length;
  const total = current.length;
  return {
    checked,
    total,
    percent: total === 0 ? 0 : Math.round((checked / total) * 100)
  };
}

// --- Penyimpanan lokal (storage bisa disuntik untuk pengujian) ---

function defaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

/**
 * Muat checklist tersimpan. Belum pernah menyimpan / simpanan rusak ->
 * daftar bawaan. Simpanan berupa daftar kosong dihormati apa adanya.
 */
export function loadGoBagItems(storage) {
  const store = storage || defaultStorage();
  if (!store) return defaultGoBagItems();
  try {
    const raw = store.getItem(GO_BAG_STORAGE_KEY);
    if (!raw) return defaultGoBagItems();
    const parsed = normalizeGoBagItems(JSON.parse(raw));
    return parsed === null ? defaultGoBagItems() : parsed;
  } catch {
    return defaultGoBagItems();
  }
}

export function saveGoBagItems(items, storage) {
  const normalized = normalizeGoBagItems(items) || [];
  const store = storage || defaultStorage();
  if (store) {
    try {
      store.setItem(GO_BAG_STORAGE_KEY, JSON.stringify({ version: 1, items: normalized }));
    } catch {
      // Penyimpanan penuh/diblokir: checklist sesi ini tetap dipakai.
    }
  }
  return normalized;
}
