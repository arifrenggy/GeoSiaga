/**
 * Fasilitas terdekat dari OpenStreetMap/Overpass (logika murni, teruji).
 *
 * Keputusan arsitektur (batch 5): query Overpass lewat PROXY server
 * GeoSiaga (GET /api/facilities, lihat api/facilities.js), bukan langsung
 * dari klien. Alasannya:
 * - Rate-limit Overpass lebih aman: satu query gabungan per area dari
 *   server, hasil di-cache bersama di server (pengguna sekota berbagi
 *   cache), permintaan serentak ke titik yang sama digabung, dan
 *   endpoint dibatasi per IP (server/rateLimit.mjs).
 * - Query selalu templat tetap dari server; klien hanya mengirim lat/lon
 *   yang divalidasi, jadi endpoint tidak bisa dipakai sebagai proxy
 *   Overpass bebas.
 * - Server bisa mengidentifikasi diri ke Overpass lewat User-Agent
 *   (peramban tidak mengizinkan header itu diubah) dan CORS tidak lagi
 *   jadi urusan klien.
 * Konsekuensi privasi yang dijelaskan di UI: koordinat lokasi tampilan
 * yang DIBULATKAN ke 3 angka desimal (±100 m) dikirim ke server GeoSiaga
 * lalu diteruskan ke Overpass hanya saat pengguna menekan tombol cari.
 * Koordinat presisi penuh tidak dikirim, dan server tidak menyimpan
 * koordinat pengguna (cache hanya berisi hasil fasilitas per titik bulat).
 *
 * Kejujuran data: OpenStreetMap adalah data kontribusi sukarelawan.
 * Hasil kosong/gagal TIDAK berarti tidak ada fasilitas sungguhan, dan
 * hasil cache selalu ditampilkan bersama waktu ambilnya.
 */

export const FACILITIES_RADIUS_M = 10000;
export const FACILITIES_CACHE_KEY = 'geosiaga_nearby_facilities_cache';
export const FACILITIES_CACHE_TTL_MS = 12 * 60 * 60 * 1000;
export const FACILITIES_SOURCE = 'OpenStreetMap (via Overpass API)';
export const FACILITIES_SOURCE_URL = 'https://www.openstreetmap.org';
export const FACILITIES_COMPLETENESS_NOTE =
  'Data OpenStreetMap hasil kontribusi sukarelawan; bisa belum lengkap atau sudah berubah. ' +
  'Tidak adanya hasil bukan berarti tidak ada fasilitas sungguhan di sekitar Anda.';

// Sama dengan batas wilayah validasi server lain (lat -12..7, lon 93..142).
export const FACILITIES_LAT_RANGE = [-12, 7];
export const FACILITIES_LON_RANGE = [93, 142];

export const FACILITY_CATEGORIES = {
  hospital: { label: 'Rumah sakit', unnamedLabel: 'Rumah sakit (tanpa nama di OpenStreetMap)' },
  fire_station: { label: 'Pemadam kebakaran', unnamedLabel: 'Pos pemadam kebakaran (tanpa nama di OpenStreetMap)' },
  police: { label: 'Polisi', unnamedLabel: 'Kantor polisi (tanpa nama di OpenStreetMap)' },
  emergency: {
    label: 'Titik kumpul evakuasi / pos tanggap bencana',
    unnamedLabel: 'Titik kumpul evakuasi (tanpa nama di OpenStreetMap)'
  }
};

// Urutan tampil di UI; kategori emergency hanya muncul bila tag OSM-nya
// benar-benar ada hasilnya (tidak pernah dikarang).
export const FACILITY_CATEGORY_ORDER = ['hospital', 'fire_station', 'police', 'emergency'];

/** Bulatkan koordinat ke 3 angka desimal (±100 m) sebelum dikirim keluar. */
export function roundCoordinate(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.round(number * 1000) / 1000 : NaN;
}

/**
 * Pusat pencarian yang valid (sudah dibulatkan) atau null.
 * Di luar wilayah Indonesia ditolak: GeoSiaga fokus Indonesia dan
 * endpoint tidak menjadi proxy Overpass untuk seluruh dunia.
 */
export function normalizeFacilitiesCenter(lat, lon) {
  const nLat = Number(lat);
  const nLon = Number(lon);
  if (!Number.isFinite(nLat) || !Number.isFinite(nLon)) return null;
  if (nLat < FACILITIES_LAT_RANGE[0] || nLat > FACILITIES_LAT_RANGE[1]) return null;
  if (nLon < FACILITIES_LON_RANGE[0] || nLon > FACILITIES_LON_RANGE[1]) return null;
  return { lat: roundCoordinate(nLat), lon: roundCoordinate(nLon) };
}

export function isFacilitiesCenterInIndonesia(lat, lon) {
  return normalizeFacilitiesCenter(lat, lon) !== null;
}

/**
 * Satu query Overpass gabungan untuk semua kategori. Hanya angka hasil
 * validasi yang masuk ke string query; tidak ada teks bebas dari pengguna.
 * Tag BPBD/titik evakuasi hanya dicari lewat tag emergency yang memang
 * ada di OSM (assembly_point/disaster_response) — bukan tebakan nama.
 */
export function buildOverpassQuery(lat, lon, radiusM = FACILITIES_RADIUS_M, timeoutSec = 6) {
  const center = normalizeFacilitiesCenter(lat, lon);
  const radius = Number(radiusM);
  const timeout = Math.min(25, Math.max(3, Math.round(Number(timeoutSec) || 6)));
  if (!center || !Number.isFinite(radius) || radius <= 0 || radius > 25000) return null;
  const around = `around:${Math.round(radius)},${center.lat.toFixed(3)},${center.lon.toFixed(3)}`;
  return [
    `[out:json][timeout:${timeout}];`,
    '(',
    `  nwr["amenity"="hospital"](${around});`,
    `  nwr["healthcare"="hospital"](${around});`,
    `  nwr["amenity"="fire_station"](${around});`,
    `  nwr["amenity"="police"](${around});`,
    `  nwr["emergency"~"^(assembly_point|disaster_response)$"](${around});`,
    ');',
    'out center tags 200;'
  ].join('\n');
}

/** Jarak haversine dalam km (presisi, belum dibulatkan). */
export function haversineKm(lat1, lon1, lat2, lon2) {
  const values = [lat1, lon1, lat2, lon2].map(Number);
  if (!values.every(Number.isFinite)) return Infinity;
  const [aLat, aLon, bLat, bLon] = values;
  const rad = (deg) => (deg * Math.PI) / 180;
  const dLat = rad(bLat - aLat);
  const dLon = rad(bLon - aLon);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(aLat)) * Math.cos(rad(bLat)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(Math.min(1, a)), Math.sqrt(Math.max(0, 1 - a)));
}

/** "350 m" di bawah 1 km, "2,4 km" di atasnya (koma desimal Indonesia). */
export function formatDistanceKm(distanceKm) {
  const km = Number(distanceKm);
  if (!Number.isFinite(km) || km < 0) return null;
  if (km < 1) return `${Math.max(10, Math.round((km * 1000) / 10) * 10)} m`;
  return `${km.toFixed(1).replace('.', ',')} km`;
}

function facilityCategoryFromTags(tags) {
  if (!tags || typeof tags !== 'object') return null;
  if (tags.amenity === 'hospital' || tags.healthcare === 'hospital') return 'hospital';
  if (tags.amenity === 'fire_station') return 'fire_station';
  if (tags.amenity === 'police') return 'police';
  if (tags.emergency === 'assembly_point' || tags.emergency === 'disaster_response') {
    return 'emergency';
  }
  return null;
}

function cleanTag(value, max = 160) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

function addressFromTags(tags) {
  const street = [cleanTag(tags['addr:street']), cleanTag(tags['addr:housenumber'])]
    .filter(Boolean)
    .join(' ');
  const parts = [
    street,
    cleanTag(tags['addr:suburb'] || tags['addr:village']),
    cleanTag(tags['addr:city'] || tags['addr:town'])
  ].filter((part, index, all) => part && all.indexOf(part) === index);
  return parts.join(', ');
}

/**
 * Ubah respons Overpass menjadi daftar fasilitas terurut jarak terdekat.
 * Elemen tanpa koordinat/kategori yang dikenali dilewati; fasilitas yang
 * sama tercatat ganda di OSM (node + bangunan, nama sama, berdekatan)
 * digabung menjadi satu. Nama kosong ditampilkan jujur sebagai tanpa nama.
 */
export function parseOverpassFacilities(payload, center) {
  const normalizedCenter = normalizeFacilitiesCenter(center?.lat, center?.lon);
  const elements = Array.isArray(payload?.elements) ? payload.elements : null;
  if (!normalizedCenter || !elements) return null;

  const seenElements = new Set();
  const facilities = [];
  for (const element of elements) {
    if (!element || typeof element !== 'object') continue;
    const type = element.type;
    if (!['node', 'way', 'relation'].includes(type)) continue;
    const osmId = Number(element.id);
    if (!Number.isFinite(osmId)) continue;
    const elementKey = `${type}/${osmId}`;
    if (seenElements.has(elementKey)) continue;
    seenElements.add(elementKey);

    const category = facilityCategoryFromTags(element.tags);
    if (!category) continue;
    const lat = Number(element.lat ?? element.center?.lat);
    const lon = Number(element.lon ?? element.center?.lon);
    if (!Number.isFinite(lat) || lat < -90 || lat > 90) continue;
    if (!Number.isFinite(lon) || lon < -180 || lon > 180) continue;

    const tags = element.tags || {};
    const name = cleanTag(tags.name) || cleanTag(tags['name:id']) || cleanTag(tags.official_name);
    facilities.push({
      id: elementKey,
      type,
      osmId,
      category,
      categoryLabel: FACILITY_CATEGORIES[category].label,
      name: name || FACILITY_CATEGORIES[category].unnamedLabel,
      hasName: Boolean(name),
      lat,
      lon,
      distanceKm: haversineKm(normalizedCenter.lat, normalizedCenter.lon, lat, lon),
      address: addressFromTags(tags),
      phone: cleanTag(tags.phone || tags['contact:phone'], 40),
      mapUrl: `https://www.openstreetmap.org/${type}/${osmId}`
    });
  }

  facilities.sort((a, b) => a.distanceKm - b.distanceKm);

  // Gabung catatan ganda: kategori + nama sama dalam 150 m dianggap satu
  // fasilitas (mis. node pintu masuk dan poligon bangunannya di OSM).
  const deduped = [];
  for (const facility of facilities) {
    const kept = deduped.find(
      (candidate) =>
        candidate.category === facility.category &&
        candidate.hasName &&
        facility.hasName &&
        candidate.name.toLowerCase() === facility.name.toLowerCase() &&
        haversineKm(candidate.lat, candidate.lon, facility.lat, facility.lon) <= 0.15
    );
    if (!kept) {
      deduped.push(facility);
    } else {
      // Catatan ganda bisa saling melengkapi (mis. node punya nomor
      // telepon, poligon bangunan tidak): gabungkan yang kosong.
      if (!kept.phone && facility.phone) kept.phone = facility.phone;
      if (!kept.address && facility.address) kept.address = facility.address;
    }
  }
  return deduped;
}

/** Kelompokkan fasilitas per kategori sesuai urutan tampil; kosong dilewati. */
export function groupFacilitiesByCategory(facilities) {
  const list = Array.isArray(facilities) ? facilities : [];
  return FACILITY_CATEGORY_ORDER.map((category) => ({
    category,
    label: FACILITY_CATEGORIES[category].label,
    items: list.filter((facility) => facility.category === category)
  })).filter((group) => group.items.length > 0);
}

// --- Cache lokal per titik bulat + TTL (storage bisa disuntik) ---

export function facilitiesCacheKey(lat, lon) {
  const center = normalizeFacilitiesCenter(lat, lon);
  return center ? `${center.lat.toFixed(3)},${center.lon.toFixed(3)}` : null;
}

function normalizeCachedFacilities(input) {
  if (!Array.isArray(input)) return null;
  const facilities = [];
  for (const raw of input) {
    if (!raw || typeof raw !== 'object') continue;
    if (!FACILITY_CATEGORIES[raw.category]) continue;
    const lat = Number(raw.lat);
    const lon = Number(raw.lon);
    const distanceKm = Number(raw.distanceKm);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(distanceKm)) continue;
    facilities.push({
      id: typeof raw.id === 'string' ? raw.id : `${raw.category}-${facilities.length}`,
      type: typeof raw.type === 'string' ? raw.type : 'node',
      osmId: Number(raw.osmId) || null,
      category: raw.category,
      categoryLabel: FACILITY_CATEGORIES[raw.category].label,
      name: cleanTag(raw.name) || FACILITY_CATEGORIES[raw.category].unnamedLabel,
      hasName: raw.hasName === true,
      lat,
      lon,
      distanceKm,
      address: cleanTag(raw.address),
      phone: cleanTag(raw.phone, 40),
      mapUrl:
        typeof raw.mapUrl === 'string' && raw.mapUrl.startsWith('https://www.openstreetmap.org/')
          ? raw.mapUrl
          : FACILITIES_SOURCE_URL
    });
  }
  return facilities;
}

/** Satu entri cache yang valid, atau null. */
export function normalizeFacilitiesCacheEntry(input) {
  if (!input || typeof input !== 'object') return null;
  const center = normalizeFacilitiesCenter(input.center?.lat, input.center?.lon);
  const facilities = normalizeCachedFacilities(input.facilities);
  const fetchedAt =
    typeof input.fetchedAt === 'string' && !Number.isNaN(Date.parse(input.fetchedAt))
      ? input.fetchedAt
      : null;
  if (!center || !facilities || !fetchedAt) return null;
  return {
    key: facilitiesCacheKey(center.lat, center.lon),
    center,
    radiusM: Number(input.radiusM) > 0 ? Number(input.radiusM) : FACILITIES_RADIUS_M,
    fetchedAt,
    stale: input.stale === true,
    facilities,
    source: typeof input.source === 'string' && input.source ? input.source : FACILITIES_SOURCE,
    sourceUrl:
      typeof input.sourceUrl === 'string' && input.sourceUrl ? input.sourceUrl : FACILITIES_SOURCE_URL,
    note: typeof input.note === 'string' && input.note ? input.note : FACILITIES_COMPLETENESS_NOTE,
    localFallback: input.localFallback === true
  };
}

function defaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

/**
 * Baca cache untuk titik ini. Mengembalikan { entry, fresh } atau null.
 * Entri basi tetap dikembalikan (fresh=false) agar bisa ditampilkan
 * berlabel waktu saat jaringan gagal — tidak pernah disajikan segar.
 */
export function loadFacilitiesCache(lat, lon, { storage, now = Date.now() } = {}) {
  const store = storage || defaultStorage();
  const key = facilitiesCacheKey(lat, lon);
  if (!store || !key) return null;
  try {
    const raw = store.getItem(FACILITIES_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const entry = normalizeFacilitiesCacheEntry(parsed?.entries?.[key]);
    if (!entry) return null;
    const ageMs = now - Date.parse(entry.fetchedAt);
    return { entry, fresh: ageMs >= 0 && ageMs < FACILITIES_CACHE_TTL_MS && !entry.stale };
  } catch {
    return null;
  }
}

export function saveFacilitiesCache(entryInput, { storage } = {}) {
  const entry = normalizeFacilitiesCacheEntry(entryInput);
  const store = storage || defaultStorage();
  if (!entry || !store) return entry;
  try {
    let entries = {};
    try {
      const raw = store.getItem(FACILITIES_CACHE_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      if (parsed?.entries && typeof parsed.entries === 'object') entries = parsed.entries;
    } catch {
      entries = {};
    }
    entries[entry.key] = entry;
    // Batasi jumlah titik tersimpan agar localStorage tidak membengkak.
    const keys = Object.keys(entries);
    if (keys.length > 10) {
      keys
        .sort((a, b) => Date.parse(entries[a]?.fetchedAt || 0) - Date.parse(entries[b]?.fetchedAt || 0))
        .slice(0, keys.length - 10)
        .forEach((oldKey) => delete entries[oldKey]);
    }
    store.setItem(FACILITIES_CACHE_KEY, JSON.stringify({ version: 1, entries }));
  } catch {
    // Penyimpanan penuh/diblokir: hasil sesi ini tetap ditampilkan.
  }
  return entry;
}

// --- Ambil dari proxy server GeoSiaga (hanya atas tindakan pengguna) ---

export class FacilitiesFetchError extends Error {
  constructor(message, { status = null, reason = 'error' } = {}) {
    super(message);
    this.name = 'FacilitiesFetchError';
    this.status = status;
    this.reason = reason;
  }
}

/**
 * Minta fasilitas terdekat ke /api/facilities. Koordinat dibulatkan di
 * sini sebelum dikirim. Kegagalan dilempar sebagai pesan jujur yang siap
 * ditampilkan; hasil kosong yang sah dikembalikan sebagai daftar kosong.
 */
export async function fetchNearbyFacilities(lat, lon, { fetchImpl, signal } = {}) {
  const center = normalizeFacilitiesCenter(lat, lon);
  if (!center) {
    throw new FacilitiesFetchError(
      'Lokasi tampilan berada di luar wilayah Indonesia, jadi fasilitas terdekat tidak dicari. Pilih kota di Indonesia atau perbarui GPS Anda.',
      { reason: 'outside-indonesia' }
    );
  }
  const doFetch = fetchImpl || (typeof fetch !== 'undefined' ? fetch : null);
  if (!doFetch) {
    throw new FacilitiesFetchError('Peramban ini tidak mendukung pengambilan data jaringan.', {
      reason: 'unsupported'
    });
  }

  const url = `/api/facilities?lat=${center.lat.toFixed(3)}&lon=${center.lon.toFixed(3)}`;
  let response;
  try {
    response = await doFetch(url, {
      headers: { Accept: 'application/json' },
      signal:
        signal ||
        (typeof AbortSignal !== 'undefined' && AbortSignal.timeout
          ? AbortSignal.timeout(30000)
          : undefined)
    });
  } catch (error) {
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
      throw new FacilitiesFetchError(
        'Pencarian fasilitas kehabisan waktu (timeout). Ini bukan berarti tidak ada fasilitas; periksa koneksi lalu coba lagi.',
        { reason: 'timeout' }
      );
    }
    throw new FacilitiesFetchError(
      'Tidak bisa menghubungi server GeoSiaga (mungkin sedang offline). Ini bukan berarti tidak ada fasilitas di sekitar Anda.',
      { reason: 'network' }
    );
  }

  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }

  if (!response.ok || body?.available !== true) {
    if (response.status === 429) {
      throw new FacilitiesFetchError(
        'Terlalu banyak permintaan pencarian fasilitas. Tunggu sebentar lalu coba lagi; hasil sebelumnya (bila ada) tetap ditampilkan apa adanya.',
        { status: 429, reason: 'rate-limited' }
      );
    }
    throw new FacilitiesFetchError(
      body?.error ||
        'Sumber data OpenStreetMap/Overpass sedang tidak bisa dihubungi. Ini bukan berarti tidak ada fasilitas; coba lagi nanti atau hubungi 112 dalam keadaan darurat.',
      { status: response.status, reason: 'upstream' }
    );
  }

  const entry = normalizeFacilitiesCacheEntry({
    center: body.center || center,
    radiusM: body.radiusM,
    fetchedAt: body.fetchedAt,
    stale: body.stale === true,
    facilities: body.facilities,
    source: body.source,
    sourceUrl: body.sourceUrl,
    note: body.note,
    localFallback: body.localFallback === true
  });
  if (!entry) {
    throw new FacilitiesFetchError(
      'Respons fasilitas dari server tidak dikenali. Data tidak ditampilkan agar tidak menyesatkan; coba lagi nanti.',
      { reason: 'invalid-response' }
    );
  }
  return {
    ...entry,
    source: typeof body.source === 'string' ? body.source : FACILITIES_SOURCE,
    sourceUrl: typeof body.sourceUrl === 'string' ? body.sourceUrl : FACILITIES_SOURCE_URL,
    cached: body.cached === true,
    note: typeof body.note === 'string' ? body.note : FACILITIES_COMPLETENESS_NOTE
  };
}
