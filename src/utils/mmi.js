/**
 * Perkiraan intensitas guncangan (skala MMI) di lokasi pengguna.
 *
 * PENTING — ini PERKIRAAN GeoSiaga, bukan data resmi BMKG. BMKG menerbitkan
 * intensitas resmi lewat field "Dirasakan" dan peta shakemap; angka di sini
 * hanya pendekatan kasar dari magnitudo, kedalaman, dan jarak, untuk
 * membantu pengguna membayangkan seberapa kuat guncangan mungkin terasa di
 * lokasinya. Kondisi tanah, arah rupture, dan bangunan setempat bisa
 * membuat guncangan nyata berbeda ±1 tingkat MMI atau lebih.
 *
 * Pendekatan (sengaja sederhana dan terdokumentasi, sekeluarga dengan
 * relasi atenuasi intensitas klasik ala Bakun–Wentworth / Wald dkk. yang
 * memodelkan MMI sebagai fungsi magnitudo dan jarak hiposenter):
 *
 *   R  = sqrt(jarak episenter^2 + kedalaman^2)   (jarak hiposenter, km)
 *   I  = 1,5*M - 1,0 - 3,0*log10(R/10) - 0,0025*R
 *
 * - Suku 1,5*M: magnitudo naik 1 -> intensitas naik ~1,5 tingkat di
 *   jarak yang sama.
 * - Suku -3,0*log10(R/10): peluruhan geometris; jarak hiposenter 10x
 *   lipat menurunkan intensitas ~3 tingkat.
 * - Suku -0,0025*R: redaman tambahan jarak jauh (anelastik), membuat
 *   gempa ratusan km jauhnya turun ke kisaran tidak/samar terasa.
 * - R dibatasi minimum 5 km agar log tidak meledak untuk gempa sangat
 *   dangkal tepat di bawah pengguna.
 * - Hasil dibatasi (clamp) 1..10: perkiraan ini tidak pernah mengklaim
 *   MMI XI–XII (kehancuran total) karena model sesederhana ini tidak
 *   layak untuk klaim seekstrem itu.
 *
 * Contoh kewarasan: M6,0 kedalaman 10 km terasa ~VIII di episenter,
 * ~VI pada 50 km, ~V pada 100 km, ~III–IV pada 300 km; M6,0 kedalaman
 * 300 km tepat di bawah pengguna ~III. Itu sejalan kasar dengan laporan
 * "dirasakan" BMKG pada umumnya, tanpa menjanjikan ketepatan per kejadian.
 *
 * Data hilang/tidak masuk akal (magnitudo, kedalaman, atau jarak tidak
 * diketahui) -> null. Pemanggil WAJIB menampilkan ketiadaan itu apa
 * adanya, bukan mengarang angka.
 */

export const MMI_ESTIMATE_LABEL = 'perkiraan GeoSiaga, bukan data resmi BMKG';

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];

/** Deskripsi singkat tiap tingkat MMI (ringkasan bahasa awam skala MMI). */
export const MMI_DESCRIPTIONS = {
  1: 'tidak terasa',
  2: 'samar terasa oleh sebagian orang saat diam',
  3: 'terasa di dalam rumah, benda gantung bergoyang',
  4: 'terasa jelas di dalam rumah, jendela/pintu bergetar',
  5: 'terasa hampir semua orang, benda ringan bergeser',
  6: 'terasa semua orang, perabot bergeser, plester bisa retak',
  7: 'sulit berdiri, kerusakan ringan pada bangunan biasa',
  8: 'kerusakan cukup berat pada bangunan biasa',
  9: 'kerusakan berat, banyak bangunan rusak',
  10: 'kerusakan sangat berat pada banyak bangunan'
};

/**
 * Kedalaman dari berbagai bentuk umpan: 10, "10", "10 km", "10Km" -> 10.
 * "-", "", null, teks tanpa angka -> null (tidak diketahui, bukan 0).
 */
export function parseDepthKm(value) {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value >= 0 && value <= 1000 ? value : null;
  }
  if (typeof value !== 'string') return null;
  const match = value.trim().match(/^(\d+(?:[.,]\d+)?)\s*(km)?$/i);
  if (!match) return null;
  const depth = Number(match[1].replace(',', '.'));
  return Number.isFinite(depth) && depth >= 0 && depth <= 1000 ? depth : null;
}

export function mmiRoman(mmi) {
  const value = Math.round(Number(mmi));
  if (!Number.isFinite(value) || value < 1 || value > ROMAN.length) return null;
  return ROMAN[value - 1];
}

/**
 * Perkiraan MMI di satu lokasi.
 * @param {{magnitude: number, depthKm?: number, depth?: number|string,
 *          distanceKm: number}} input jarak episenter (permukaan) dalam km.
 * @returns {null | {mmi: number, roman: string, description: string,
 *          epicentralKm: number, hypocentralKm: number, depthKm: number,
 *          magnitude: number, label: string}}
 */
export function estimateMmi(input = {}) {
  const magnitude = Number(input.magnitude);
  const depthKm = parseDepthKm(input.depthKm ?? input.depth);
  const distanceKm = Number(input.distanceKm);
  if (!Number.isFinite(magnitude) || magnitude <= 0 || magnitude > 10) return null;
  if (depthKm === null) return null;
  if (!Number.isFinite(distanceKm) || distanceKm < 0) return null;

  const hypocentralKm = Math.max(5, Math.hypot(distanceKm, depthKm));
  const raw =
    1.5 * magnitude - 1.0 - 3.0 * Math.log10(hypocentralKm / 10) - 0.0025 * hypocentralKm;
  const mmi = Math.min(10, Math.max(1, Math.round(raw)));
  return {
    mmi,
    roman: mmiRoman(mmi),
    description: MMI_DESCRIPTIONS[mmi],
    epicentralKm: Math.round(distanceKm * 10) / 10,
    hypocentralKm: Math.round(hypocentralKm),
    depthKm,
    magnitude,
    label: MMI_ESTIMATE_LABEL
  };
}

/**
 * Teks siap tampil, selalu membawa label perkiraan.
 * Mis. "sekitar MMI VI (terasa semua orang, ...) — perkiraan GeoSiaga,
 * bukan data resmi BMKG". Null bila perkiraan tidak tersedia.
 */
export function formatMmiEstimate(estimate) {
  if (!estimate || !estimate.roman) return null;
  return `sekitar MMI ${estimate.roman} (${estimate.description}) — ${MMI_ESTIMATE_LABEL}`;
}
