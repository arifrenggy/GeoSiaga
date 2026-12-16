/**
 * Nama satelit NASA FIRMS yang jelas untuk pengguna.
 *
 * CSV FIRMS memakai kode singkat yang berbeda per produk:
 * VIIRS NOAA-20 = "N20", VIIRS NOAA-21 = "N21", VIIRS SNPP = "N"/"SNPP",
 * MODIS Aqua = "Aqua", MODIS Terra = "Terra".
 * Kode yang tidak dikenal dikembalikan apa adanya (tidak ditebak),
 * dan nilai kosong menjadi "Satelit tidak diketahui".
 */
const SATELLITE_LABELS = {
  N20: 'VIIRS NOAA-20',
  'NOAA-20': 'VIIRS NOAA-20',
  NOAA20: 'VIIRS NOAA-20',
  'JPSS-1': 'VIIRS NOAA-20',
  N21: 'VIIRS NOAA-21',
  'NOAA-21': 'VIIRS NOAA-21',
  NOAA21: 'VIIRS NOAA-21',
  'JPSS-2': 'VIIRS NOAA-21',
  N: 'VIIRS SNPP',
  NPP: 'VIIRS SNPP',
  SNPP: 'VIIRS SNPP',
  'S-NPP': 'VIIRS SNPP',
  'VIIRS SNPP': 'VIIRS SNPP',
  'VIIRS NOAA-20': 'VIIRS NOAA-20',
  'VIIRS NOAA-21': 'VIIRS NOAA-21',
  Aqua: 'MODIS Aqua',
  AQUA: 'MODIS Aqua',
  'MODIS Aqua': 'MODIS Aqua',
  Terra: 'MODIS Terra',
  TERRA: 'MODIS Terra',
  'MODIS Terra': 'MODIS Terra',
  'MODIS Terra/Aqua': 'MODIS Terra/Aqua'
};

export function firmsSatelliteLabel(raw) {
  const value = String(raw ?? '').trim();
  if (!value) return 'Satelit tidak diketahui';
  return SATELLITE_LABELS[value] || value;
}
