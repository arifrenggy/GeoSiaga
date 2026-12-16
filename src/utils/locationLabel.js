/**
 * Label lokasi lengkap GeoSiaga (logika murni, teruji).
 *
 * Masalah yang dicegah: nama tempat yang sama di daerah berbeda
 * (mis. Matawai di Enrekang vs Kelurahan Matawai, Kota Waingapu,
 * Sumba Timur) terlihat identik setelah dipilih, sehingga pengguna
 * mengira data cuacanya salah. Karena itu hasil pencarian selalu
 * membawa label wilayah lengkap dan label itu ikut tersimpan.
 */

function clean(value) {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
}

function uniqueParts(parts) {
  const seen = new Set();
  const out = [];
  for (const part of parts.map(clean).filter(Boolean)) {
    const key = part.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(part);
  }
  return out;
}

/**
 * Label lengkap dari alamat Nominatim (addressdetails=1):
 * kelurahan/desa, kecamatan, kabupaten/kota, provinsi.
 */
export function fullLabelFromAddress(address, fallbackName = '') {
  const addr = address && typeof address === 'object' ? address : {};
  const village =
    addr.village || addr.suburb || addr.neighbourhood || addr.hamlet || addr.town || addr.city || fallbackName;
  const district = addr.municipality || addr.district || addr.subdistrict || addr.city_district || '';
  const regency = addr.county || addr.regency || addr.region || '';
  const province = addr.state || '';
  // Bila "kota" adalah kabupaten/kota (bukan kelurahan), jangan dobel.
  const parts = uniqueParts([village, district, regency, province]);
  return parts.join(', ');
}

/** Objek lokasi dari hasil pencarian Nominatim, dengan label lengkap. */
export function locationFromRemotePlace(place) {
  if (!place || typeof place !== 'object') return null;
  const lat = Number(place.lat);
  const lon = Number(place.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const addr = place.address || {};
  const name = clean(place.name) || clean((place.display_name || '').split(',')[0]) || 'Lokasi';
  const detail = fullLabelFromAddress(addr, name) || clean(place.display_name);
  return {
    name,
    detail,
    label: detail || name,
    province: clean(addr.state || addr.region),
    district: clean(addr.municipality || addr.district || addr.subdistrict || addr.city_district),
    regency: clean(addr.county || addr.regency || addr.region),
    lat,
    lon
  };
}

/** Label tampilan satu lokasi tersimpan: detail lengkap bila ada. */
export function displayLocationLabel(location) {
  if (!location || typeof location !== 'object') return 'Lokasi belum dipilih';
  const detail = clean(location.detail) || clean(location.label);
  if (detail) return detail;
  const name = clean(location.name).replace(/\s*\(GPS\)\s*$/i, '');
  const province = clean(location.province);
  return uniqueParts([name, province]).join(', ') || 'Lokasi belum dipilih';
}

function haversineKm(lat1, lon1, lat2, lon2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(Math.min(1, a)), Math.sqrt(Math.max(0, 1 - a)));
}

/**
 * Urutkan hasil pencarian tempat: yang terdekat dari lokasi saat ini
 * lebih dulu (bila koordinat acuan valid), supaya Matawai yang dekat
 * pengguna tidak kalah oleh Matawai di provinsi lain. Setiap hasil
 * diberi distanceKm (null bila tidak bisa dihitung).
 */
export function sortPlacesByDistance(places, reference) {
  const list = Array.isArray(places) ? [...places] : [];
  const refLat = Number(reference?.lat);
  const refLon = Number(reference?.lon);
  const hasRef = Number.isFinite(refLat) && Number.isFinite(refLon);
  const annotated = list.map((place) => {
    const lat = Number(place?.lat);
    const lon = Number(place?.lon);
    const distanceKm =
      hasRef && Number.isFinite(lat) && Number.isFinite(lon)
        ? Math.round(haversineKm(refLat, refLon, lat, lon) * 10) / 10
        : null;
    return { ...place, distanceKm };
  });
  if (!hasRef) return annotated;
  return annotated.sort((a, b) => {
    if (a.distanceKm === null) return 1;
    if (b.distanceKm === null) return -1;
    return a.distanceKm - b.distanceKm;
  });
}

export function formatDistanceKm(distanceKm) {
  if (!Number.isFinite(distanceKm)) return '';
  if (distanceKm < 1) return 'di lokasi Anda';
  return `±${Math.round(distanceKm).toLocaleString('id-ID')} km dari lokasi saat ini`;
}
