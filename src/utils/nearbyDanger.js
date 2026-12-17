/**
 * GeoSiaga — skor ancaman bahaya dekat (pemicu banner waspada / Mode Darurat).
 *
 * Panel Mode Darurat TIDAK selalu tampil dan tidak dipicu satu ambang
 * tunggal. Setiap bahaya dari data nyata yang sudah dimuat aplikasi diberi
 * SKOR ANCAMAN 0–100 yang menggabungkan:
 *   1. kekuatan kejadian (magnitudo + perkiraan MMI di lokasi pengguna,
 *      level gunung api, intensitas hujan, keyakinan titik panas),
 *   2. jarak kejadian ke lokasi pengguna, dan
 *   3. kesegaran data (kejadian lama dan data basi skornya turun / tidak
 *      memicu panel merah).
 *
 * TIGA TINGKAT:
 *   - skor < 35        : tidak tampil (kejadian jauh/lemah/lama).
 *   - skor 35–54       : WASPADA — banner kuning kecil di beranda.
 *   - skor >= 55       : DARURAT — panel merah + layar Mode Darurat.
 * Skor adalah perkiraan GeoSiaga untuk memilah tampilan, BUKAN ukuran
 * resmi BMKG/PVMBG. MMI dan jarak juga berlabel perkiraan di UI.
 *
 * RUMUS SKOR PER JENIS BAHAYA:
 * - Gempa: titik MMI perkiraan di lokasi (I=0, II=10, III=30, IV=50,
 *   V=65, VI=80, VII+=95) + bonus magnitudo (M-4,5)*6 (maks 15) +
 *   bonus tsunami 25 bila BMKG eksplisit menyatakan berpotensi tsunami
 *   dan episenter <= 1.000 km (diskala jarak). Magnitudo membatasi skor
 *   maksimum: M<5,0 maks 54 (paling tinggi waspada), M5,0–5,4 maks 74,
 *   M>=5,5 maks 100 — gempa kecil walau sangat dekat tidak jadi panel
 *   merah. Kesegaran: umur <=2 jam faktor 1,0; 2–6 jam 0,9; 6–12 jam
 *   0,75; >12 jam tidak memicu. Bila kedalaman tidak diketahui (MMI tak
 *   bisa diperkirakan), titik dasar dari jarak+magnitudo dipakai.
 * - Gunung api: dasar level III=45 / IV=70 + bonus jarak (<=10 km +20,
 *   <=25 km +12, <=50 km +5), berkurang 0,3/km di luar 50 km.
 * - Titik panas FIRMS: dasar jarak (<=2 km 75, <=5 km 65, <=10 km 55,
 *   <=25 km 40) + keyakinan tinggi +10 (rendah tidak dihitung) +
 *   umur <=3 jam +5, umur 12–24 jam -10, >24 jam tidak memicu;
 *   >=3 titik dalam 25 km +5.
 * - Cuaca ekstrem: hujan >=30 mm/jam 75, >=20 mm/jam 65, >=10 mm/jam 50,
 *   >=5 mm/jam 35; kode hujan sangat lebat/petir +5..10; prakiraan BMKG
 *   hujan sangat lebat 65 / hujan petir 55 / hujan lebat 50. Sinyal
 *   terkuat yang dipakai, +5 bila dua sumber sama-sama ekstrem.
 * - Alarm push darurat masuk (?alarm=1 / pesan service worker): skor 90,
 *   karena server sudah memutuskan kejadian itu relevan untuk perangkat
 *   ini.
 *
 * KEJUJURAN DATA:
 * - Data basi (sumber gagal, menampilkan cache lama) TIDAK memicu panel
 *   merah: skornya dibatasi maks 54 (paling tinggi banner waspada) dan
 *   dilabeli data terakhir tersimpan. Status sumber tetap terlihat di
 *   panel status sumber. Data kosong tidak pernah diklaim aman.
 * - Potensi tsunami hanya diakui bila teks BMKG eksplisit; "tidak
 *   berpotensi" / "belum diketahui" bukan pemicu tsunami.
 *
 * ANTI-BERISIK:
 * - Satu kejadian = satu id stabil. Pengguna yang menandai "Saya Aman"
 *   untuk kejadian itu tidak diganggu lagi; panel/banner muncul lagi
 *   hanya bila bahaya baru (id berbeda) atau eskalasi nyata (skor naik
 *   >= 10 poin / naik tingkat). "Butuh Bantuan" tidak menghilangkan akses.
 * - Histeresis tingkat: kejadian yang sudah darurat tetap darurat sampai
 *   skor turun di bawah 45, dan waspada tetap tampil sampai skor < 28,
 *   agar tampilan tidak berkedip muncul-hilang di sekitar ambang.
 * - Bila beberapa bahaya bersamaan, yang skornya tertinggi tampil utama;
 *   bahaya lain diringkas di bawahnya.
 */

import { calculateDistance } from './geo.js';
import { estimateMmi, formatMmiEstimate } from './mmi.js';

export const DANGER_TIER_THRESHOLDS = { waspada: 35, darurat: 55 };
export const DANGER_HYSTERESIS = { daruratStay: 45, waspadaStay: 28 };
export const DANGER_ESCALATION_POINTS = 10;
export const DANGER_DISMISSED_STORAGE_KEY = 'geosiaga_danger_dismissed_v1';

function cleanText(value, max = 200) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

function validPoint(point) {
  const lat = Number(point?.lat);
  const lon = Number(point?.lon);
  return Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null;
}

function distanceTo(location, point) {
  const from = validPoint(location);
  const to = validPoint(point);
  if (!from || !to) return null;
  const distance = calculateDistance(from.lat, from.lon, to.lat, to.lon);
  return Number.isFinite(distance) ? distance : null;
}

function ageHours(epoch, now) {
  const time = Number(epoch);
  if (!Number.isFinite(time) || time <= 0) return null;
  return (now - time) / 3600000;
}

function formatAge(epoch, now) {
  const hours = ageHours(epoch, now);
  if (hours === null || hours < 0) return '';
  const minutes = Math.round(hours * 60);
  if (minutes < 1) return 'baru saja';
  if (minutes < 60) return `${minutes} menit lalu`;
  const wholeHours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${wholeHours} jam ${rest} menit lalu` : `${wholeHours} jam lalu`;
}

function magnitudeText(magnitude) {
  return Number(magnitude).toFixed(1).replace('.', ',');
}

function clampScore(score) {
  return Math.max(0, Math.min(100, Math.round(score)));
}

export function tierForScore(score) {
  if (score >= DANGER_TIER_THRESHOLDS.darurat) return 'darurat';
  if (score >= DANGER_TIER_THRESHOLDS.waspada) return 'waspada';
  return null;
}

function scoreText(score, tier) {
  return `Skor ancaman GeoSiaga ${score}/100 (${tier === 'darurat' ? 'darurat' : 'waspada'}; darurat ≥55, waspada 35–54) — gabungan jarak, kekuatan, dan kesegaran data, bukan ukuran resmi.`;
}

/** Selesaikan skor: batasi data basi, tentukan tingkat, buang skor rendah. */
function finalizeDanger(danger, { stale = false } = {}) {
  let score = clampScore(danger.score);
  if (stale) score = Math.min(score, DANGER_TIER_THRESHOLDS.darurat - 1);
  const tier = tierForScore(score);
  if (!tier) return null;
  return {
    ...danger,
    score,
    // level = skor, dipakai ingatan "sudah aman" untuk deteksi eskalasi.
    level: score,
    tier,
    stale: Boolean(stale),
    scoreText: scoreText(score, tier),
    sourceLine: stale
      ? `${danger.sourceLine} • data terakhir tersimpan (sumber sedang terganggu)`
      : danger.sourceLine
  };
}

/** Potensi tsunami hanya bila dinyatakan eksplisit; ketiadaan teks bukan vonis. */
export function hasExplicitTsunamiPotential(potensi) {
  const text = String(potensi || '').toLowerCase();
  if (!text.includes('tsunami')) return false;
  if (text.includes('tidak berpotensi') || text.includes('belum diketahui')) return false;
  return (
    text.includes('berpotensi tsunami') ||
    text.includes('potensi tsunami') ||
    text.includes('flag tsunami') ||
    text.includes('peringatan tsunami')
  );
}

function quakeEventId(quake) {
  const epoch = Number(quake?.epoch) || Date.parse(quake?.dateTime || '');
  const lat = Number(quake?.lat);
  const lon = Number(quake?.lon);
  const stamp = Number.isFinite(epoch) && epoch > 0 ? Math.round(epoch / 60000) : cleanText(quake?.dateTime, 40);
  return `gempa-${stamp}-${Number.isFinite(lat) ? lat.toFixed(2) : 'x'}-${Number.isFinite(lon) ? lon.toFixed(2) : 'x'}`;
}

function quakeGuidance(tsunami, potensi) {
  const lines = [
    'Jauhi bangunan retak, tiang, dan kaca. Lindungi kepala.',
    'Periksa diri dan orang terdekat. Bila ada yang terluka parah, hubungi 112.'
  ];
  if (tsunami) {
    lines.unshift(
      'Ada potensi tsunami: bergerak ke tempat tinggi atau jauh dari pantai sekarang, jangan menunggu sirene.'
    );
  } else if (String(potensi || '').toLowerCase().includes('belum diketahui')) {
    lines.unshift(
      'Potensi tsunami belum diketahui. Bila di dekat pantai dan guncangan kuat/lama, segera ke tempat tinggi.'
    );
  }
  lines.push('Ikuti arahan petugas dan informasi resmi BMKG/BPBD setempat.');
  return lines;
}

const MMI_POINTS = { 1: 0, 2: 10, 3: 30, 4: 50, 5: 65, 6: 80, 7: 95, 8: 95, 9: 95, 10: 95 };

/**
 * Skor ancaman satu gempa di lokasi pengguna (murni, teruji).
 * Mengembalikan { score, mmi, tsunami, distanceKm } atau null bila
 * gempa tidak valid / terlalu lama (>12 jam) untuk memicu tampilan.
 */
export function earthquakeThreatScore(quake, location, now = Date.now()) {
  const magnitude = Number(quake?.magnitude);
  if (!Number.isFinite(magnitude) || magnitude <= 0) return null;
  const epoch = Number(quake?.epoch) || Date.parse(quake?.dateTime || '');
  const age = ageHours(epoch, now);
  if (age === null || age < -0.25 || age > 12) return null;
  const distanceKm = distanceTo(location, quake);
  if (distanceKm === null) return null;

  const mmi = estimateMmi({ magnitude, depth: quake?.depth, distanceKm });
  let base;
  if (mmi) {
    base = MMI_POINTS[mmi.mmi] ?? 0;
  } else if (magnitude >= 5.5 && distanceKm <= 300) {
    base = 50;
  } else if (magnitude >= 5.0 && distanceKm <= 150) {
    base = 45;
  } else if (magnitude >= 4.5 && distanceKm <= 75) {
    base = 40;
  } else {
    base = 10;
  }

  const magnitudeBonus = Math.max(0, Math.min(15, (magnitude - 4.5) * 6));
  const tsunami = hasExplicitTsunamiPotential(quake?.potensi) && distanceKm <= 1000;
  const tsunamiBonus = tsunami ? 25 * (distanceKm <= 300 ? 1 : distanceKm <= 600 ? 0.8 : 0.6) : 0;
  const freshness = age <= 2 ? 1 : age <= 6 ? 0.9 : 0.75;
  const magnitudeCap = magnitude < 5 ? 54 : magnitude < 5.5 ? 74 : 100;
  const score = Math.min(magnitudeCap, clampScore((base + magnitudeBonus + tsunamiBonus) * freshness));
  return { score, mmi, tsunami, distanceKm, ageHours: age };
}

/** Nilai satu gempa; objek bahaya bila skor mencapai waspada/darurat. */
export function evaluateEarthquakeDanger(quake, location, now = Date.now()) {
  const scored = earthquakeThreatScore(quake, location, now);
  if (!scored) return null;
  const { score, mmi, tsunami, distanceKm } = scored;
  const epoch = Number(quake?.epoch) || Date.parse(quake?.dateTime || '');
  const place = cleanText(location?.name, 80) || 'lokasi Anda';
  return finalizeDanger(
    {
      id: quakeEventId(quake),
      kind: tsunami ? 'tsunami' : 'gempa',
      score,
      title: tsunami ? 'Peringatan tsunami' : 'Peringatan gempa',
      headline: tsunami
        ? `Potensi tsunami dari gempa M ${magnitudeText(quake.magnitude)} — ${cleanText(quake.wilayah, 160) || 'wilayah belum diketahui'}`
        : `Gempa M ${magnitudeText(quake.magnitude)} — ${cleanText(quake.wilayah, 160) || 'wilayah belum diketahui'}`,
      detail: [
        quake.depth ? `Kedalaman ${cleanText(quake.depth, 30)}` : null,
        formatAge(epoch, now) ? `terjadi ${formatAge(epoch, now)}` : null,
        cleanText(quake.potensi, 160) || null
      ]
        .filter(Boolean)
        .join(' • '),
      distanceKm: Math.round(distanceKm),
      distanceText: `Sekitar ${Math.round(distanceKm)} km dari ${place} (perkiraan jarak)`,
      mmiText: mmi ? formatMmiEstimate(mmi) : null,
      guidance: quakeGuidance(tsunami, quake?.potensi),
      sourceLine: `Sumber resmi: ${cleanText(quake.sumber, 60) || 'BMKG'}${quake.dateTime ? ` • ${cleanText(quake.dateTime, 60)}` : ''}`,
      earthquake: quake
    },
    { stale: Boolean(quake?.meta?.stale) }
  );
}

/** Gunung api level III/IV: skor dari level + jarak. */
export function evaluateVolcanoDanger(volcanoes, location, { stale = false } = {}) {
  const list = Array.isArray(volcanoes) ? volcanoes : [];
  let best = null;
  for (const volcano of list) {
    const statusLevel = Number(volcano?.statusLevel);
    if (statusLevel !== 3 && statusLevel !== 4) continue;
    const distanceKm = Number.isFinite(Number(volcano?.distanceKm))
      ? Number(volcano.distanceKm)
      : distanceTo(location, volcano);
    if (distanceKm === null || !Number.isFinite(distanceKm) || distanceKm > 200) continue;
    const base = statusLevel === 4 ? 70 : 45;
    const distanceBonus = distanceKm <= 10 ? 20 : distanceKm <= 25 ? 12 : distanceKm <= 50 ? 5 : 0;
    const distancePenalty = Math.max(0, distanceKm - 50) * 0.3;
    const score = clampScore(base + distanceBonus - distancePenalty);
    const levelName = statusLevel === 4 ? 'Awas (level IV)' : 'Siaga (level III)';
    const candidate = finalizeDanger(
      {
        // Level ikut di id: kenaikan level gunung = kejadian baru.
        id: `gunung-${cleanText(volcano.id || volcano.name, 60).toLowerCase().replace(/[^a-z0-9]+/g, '-')}-level${statusLevel}`,
        kind: 'gunung-api',
        score,
        title: 'Peringatan gunung api',
        headline: `${cleanText(volcano.name, 100) || 'Gunung api'} berstatus ${levelName}`,
        detail:
          cleanText(volcano.status?.description, 220) ||
          'Status aktivitas gunung api meningkat menurut PVMBG/MAGMA.',
        distanceKm: Math.round(distanceKm),
        distanceText: `Sekitar ${Math.round(distanceKm)} km dari ${cleanText(location?.name, 80) || 'lokasi Anda'} (perkiraan jarak)`,
        mmiText: null,
        guidance: [
          cleanText(volcano.status?.recommendation, 260) ||
            'Jauhi zona bahaya dan ikuti rekomendasi resmi MAGMA PVMBG serta arahan BPBD setempat.',
          'Siapkan masker dan tas siaga. Waspadai aliran sungai dari lereng gunung (lahar), terutama saat hujan.',
          'Ikuti arahan petugas dan informasi resmi PVMBG/BPBD setempat.'
        ],
        sourceLine: 'Sumber resmi: PVMBG / MAGMA Indonesia (ESDM)'
      },
      { stale }
    );
    if (candidate && (!best || candidate.score > best.score)) best = candidate;
  }
  return best;
}

function hotspotEpoch(hotspot) {
  const date = cleanText(hotspot?.acqDate, 20);
  const time = cleanText(hotspot?.acqTime, 10).padStart(4, '0');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const epoch = Date.parse(`${date}T${time.slice(0, 2)}:${time.slice(2, 4)}:00Z`);
  return Number.isFinite(epoch) ? epoch : null;
}

/** Titik panas FIRMS: skor dari jarak + keyakinan + umur deteksi. */
export function evaluateHotspotDanger(hotspots, location, now = Date.now(), { stale = false } = {}) {
  const list = Array.isArray(hotspots) ? hotspots : [];
  let nearest = null;
  let nearbyCount = 0;
  for (const hotspot of list) {
    const confidence = String(hotspot?.confidence || '').toLowerCase();
    const confidenceRaw = String(hotspot?.confidenceRaw || '').toLowerCase();
    if (confidence === 'rendah' || confidenceRaw === 'l') continue;
    const epoch = hotspotEpoch(hotspot);
    const age = ageHours(epoch, now);
    if (age === null || age < -1 || age > 24) continue;
    const distanceKm = Number.isFinite(Number(hotspot?.distanceKm))
      ? Number(hotspot.distanceKm)
      : distanceTo(location, hotspot);
    if (distanceKm === null || !Number.isFinite(distanceKm) || distanceKm > 25) continue;
    nearbyCount += 1;
    const base = distanceKm <= 2 ? 75 : distanceKm <= 5 ? 65 : distanceKm <= 10 ? 55 : 40;
    const confidenceBonus = confidence === 'tinggi' || confidenceRaw === 'h' ? 10 : 0;
    const ageAdjustment = age <= 3 ? 5 : age > 12 ? -10 : 0;
    const score = clampScore(base + confidenceBonus + ageAdjustment);
    if (!nearest || score > nearest.score) {
      nearest = { hotspot, distanceKm, epoch, score };
    }
  }
  if (!nearest) return null;
  const { hotspot, distanceKm, epoch } = nearest;
  const score = clampScore(nearest.score + (nearbyCount >= 3 ? 5 : 0));
  const lat = Number(hotspot.lat);
  const lon = Number(hotspot.lon);
  const place = cleanText(location?.name, 80) || 'lokasi Anda';
  return finalizeDanger(
    {
      id: `hotspot-${Number.isFinite(lat) ? lat.toFixed(2) : 'x'}-${Number.isFinite(lon) ? lon.toFixed(2) : 'x'}-${cleanText(hotspot.acqDate, 20)}`,
      kind: 'kebakaran',
      score,
      title: 'Peringatan titik panas dekat',
      headline: `Titik panas satelit sekitar ${Math.max(1, Math.round(distanceKm))} km dari ${place}`,
      detail: [
        formatAge(epoch, now) ? `terdeteksi ${formatAge(epoch, now)}` : null,
        hotspot.confidence ? `keyakinan ${cleanText(hotspot.confidence, 30).toLowerCase()}` : null,
        nearbyCount > 1 ? `${nearbyCount} titik dalam 25 km` : null,
        'titik panas satelit bisa berarti kebakaran lahan/hutan, tetapi juga sumber panas lain'
      ]
        .filter(Boolean)
        .join(' • '),
      distanceKm: Math.round(distanceKm),
      distanceText: `Sekitar ${Math.max(1, Math.round(distanceKm))} km dari ${place} (perkiraan jarak)`,
      mmiText: null,
      guidance: [
        'Bila melihat api atau asap tebal mendekat, menjauhlah ke arah berlawanan angin dan hubungi 112.',
        'Tutup jendela dan gunakan masker bila asap masuk ke rumah.',
        'Jangan membakar lahan/sampah. Ikuti arahan petugas dan BPBD setempat.'
      ],
      sourceLine: 'Sumber: NASA FIRMS (deteksi satelit titik panas)'
    },
    { stale }
  );
}

/** Cuaca ekstrem: skor dari intensitas hujan + kode cuaca + prakiraan BMKG. */
export function evaluateWeatherDanger({ weather, bmkgWeather, location, now = Date.now() } = {}) {
  const current = weather?.current || null;
  const precipitation = Number(current?.precipitation);
  const weatherCode = Number(current?.weatherCode);
  const bmkgDesc = cleanText(bmkgWeather?.available ? bmkgWeather.weatherDesc : '', 80);
  const bmkgFetchedAge = bmkgWeather?.fetchedAt ? ageHours(Date.parse(bmkgWeather.fetchedAt), now) : null;
  const bmkgStale = bmkgFetchedAge !== null && bmkgFetchedAge > 6;
  const weatherStale = Boolean(weather?.meta?.stale);

  let rainScore = 0;
  if (Number.isFinite(precipitation)) {
    if (precipitation >= 30) rainScore = 75;
    else if (precipitation >= 20) rainScore = 65;
    else if (precipitation >= 10) rainScore = 50;
    else if (precipitation >= 5) rainScore = 35;
  }
  const codeBonus = [82, 96, 99].includes(weatherCode) ? 10 : [65, 81, 95].includes(weatherCode) ? 5 : 0;
  const openMeteoScore = rainScore > 0 ? clampScore(rainScore + codeBonus) : codeBonus >= 10 ? 45 : 0;

  let bmkgScore = 0;
  if (/hujan\s+sangat\s+lebat/i.test(bmkgDesc)) bmkgScore = 65;
  else if (/hujan\s+petir/i.test(bmkgDesc)) bmkgScore = 55;
  else if (/hujan\s+lebat/i.test(bmkgDesc)) bmkgScore = 50;

  const bothExtreme = openMeteoScore >= 50 && bmkgScore >= 50;
  const score = clampScore(Math.max(openMeteoScore, bmkgScore) + (bothExtreme ? 5 : 0));
  if (score < DANGER_TIER_THRESHOLDS.waspada) return null;

  // Id per blok 6 jam setempat: cuaca ekstrem yang sama tidak memunculkan
  // panel berulang setelah ditandai aman; blok berikutnya bisa muncul lagi.
  const date = new Date(now);
  const dayStamp = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  const block = Math.floor(date.getHours() / 6);
  const place = cleanText(location?.name, 80) || 'lokasi Anda';
  const reasons = [
    bmkgScore > 0 ? `prakiraan BMKG: ${bmkgDesc}` : null,
    Number.isFinite(precipitation) && precipitation >= 5
      ? `hujan sekitar ${Math.round(precipitation)} mm/jam`
      : null,
    codeBonus >= 10 ? 'kode cuaca hujan sangat lebat/petir' : null
  ].filter(Boolean);

  return finalizeDanger(
    {
      id: `cuaca-${dayStamp}-${block}`,
      kind: 'cuaca-ekstrem',
      score,
      title: 'Peringatan cuaca ekstrem',
      headline: `Hujan lebat / cuaca ekstrem di sekitar ${place}`,
      detail: reasons.join(' • '),
      distanceKm: 0,
      distanceText: `Di sekitar ${place}`,
      mmiText: null,
      guidance: [
        'Hindari sungai, saluran air, dan jalan yang tergenang. Jangan menerobos banjir.',
        'Waspadai longsor di lereng dan pohon/tiang yang bisa tumbang saat angin kencang.',
        'Cabut peralatan listrik yang terendam air. Bila terancam, hubungi 112 dan ikuti arahan BPBD setempat.'
      ],
      sourceLine: bmkgScore > 0
        ? 'Sumber resmi: BMKG (prakiraan cuaca per kelurahan/desa)'
        : 'Sumber: Open-Meteo (cuaca saat ini di lokasi Anda)'
    },
    // Basi hanya bila sumber yang memicu memang basi.
    { stale: (bmkgScore >= openMeteoScore && bmkgStale) || (openMeteoScore > bmkgScore && weatherStale) }
  );
}

/** Bahaya dari alarm push darurat yang masuk ke perangkat ini. */
export function buildAlarmDanger(alarm) {
  if (!alarm?.id) return null;
  return finalizeDanger({
    id: String(alarm.id),
    kind: 'alarm',
    score: 90,
    title: 'Peringatan darurat',
    headline: cleanText(alarm.title, 160) || 'PERINGATAN DARURAT',
    detail: cleanText(alarm.body, 280),
    distanceKm: null,
    distanceText: '',
    mmiText: null,
    guidance: [
      'Periksa keadaan diri dan orang terdekat. Jauhi bangunan retak, tiang, dan kaca.',
      'Bila di dekat pantai dan guncangan kuat/lama atau ada peringatan tsunami, segera ke tempat tinggi.',
      'Ikuti arahan petugas dan informasi resmi BMKG/BPBD setempat. Keadaan darurat: hubungi 112.'
    ],
    sourceLine: 'Sumber: alarm darurat GeoSiaga yang masuk ke perangkat ini'
  });
}

const KIND_PRIORITY = { tsunami: 6, alarm: 5, gempa: 4, 'gunung-api': 3, kebakaran: 2, 'cuaca-ekstrem': 1 };

/**
 * Histeresis anti-kedip: kejadian yang sama yang sudah tampil tidak turun
 * tingkat/hilang hanya karena skor bergeser sedikit melewati ambang.
 */
export function applyDangerHysteresis(danger, previous) {
  if (!danger || !previous || danger.id !== previous.id) return danger;
  if (previous.tier === 'darurat' && danger.tier === 'waspada' && danger.score >= DANGER_HYSTERESIS.daruratStay) {
    return { ...danger, tier: 'darurat', scoreText: scoreText(danger.score, 'darurat') };
  }
  return danger;
}

function hysteresisCandidate(danger, previous) {
  // Skor turun di bawah ambang waspada tetapi masih di zona histeresis:
  // banner tetap tampil sampai skor benar-benar rendah.
  if (!danger && previous?.tier === 'waspada') return null;
  return danger;
}

/**
 * Bahaya terberat dari semua data nyata yang tersedia, atau null.
 * Null berarti tidak ada bahaya yang mencapai skor waspada dari data yang
 * tersedia — bukan jaminan keadaan aman. Bahaya lain yang juga mencapai
 * ambang diringkas di `others`.
 */
export function detectNearbyDanger({
  earthquakes,
  volcanoes,
  volcanoStale = false,
  hotspots,
  hotspotsStale = false,
  weather,
  bmkgWeather,
  alarm,
  location,
  previous = null,
  now = Date.now()
} = {}) {
  const candidates = [];
  const quakeList = Array.isArray(earthquakes) ? earthquakes : earthquakes ? [earthquakes] : [];
  const seenQuakes = new Set();
  for (const quake of quakeList) {
    if (!quake) continue;
    const danger = evaluateEarthquakeDanger(quake, location, now);
    if (danger && !seenQuakes.has(danger.id)) {
      seenQuakes.add(danger.id);
      candidates.push(danger);
    }
  }
  const volcano = evaluateVolcanoDanger(volcanoes, location, { stale: volcanoStale });
  if (volcano) candidates.push(volcano);
  const hotspot = evaluateHotspotDanger(hotspots, location, now, { stale: hotspotsStale });
  if (hotspot) candidates.push(hotspot);
  const weatherDanger = evaluateWeatherDanger({ weather, bmkgWeather, location, now });
  if (weatherDanger) candidates.push(weatherDanger);
  const alarmDanger = buildAlarmDanger(alarm);
  if (alarmDanger) candidates.push(alarmDanger);

  // Histeresis waspada: kejadian sebelumnya yang skornya kini sedikit di
  // bawah 35 tetap tampil sebagai waspada sampai skor < 28. Skor mentah
  // kejadian itu dihitung ulang dari kandidat gempa bila tersedia.
  if (previous && !candidates.some((c) => c.id === previous.id)) {
    const previousQuake = quakeList.find((q) => q && quakeEventId(q) === previous.id);
    if (previousQuake) {
      const scored = earthquakeThreatScore(previousQuake, location, now);
      if (scored && scored.score >= DANGER_HYSTERESIS.waspadaStay && scored.score < DANGER_TIER_THRESHOLDS.waspada) {
        const revived = evaluateEarthquakeDanger(
          { ...previousQuake },
          location,
          now
        );
        if (!revived) {
          candidates.push({
            ...previous,
            score: scored.score,
            level: scored.score,
            tier: 'waspada',
            scoreText: scoreText(scored.score, 'waspada'),
            others: []
          });
        }
      }
    }
  }

  const usable = candidates.map((c) => hysteresisCandidate(applyDangerHysteresis(c, previous), previous)).filter(Boolean);
  if (usable.length === 0) return null;
  usable.sort(
    (a, b) =>
      b.score - a.score ||
      (KIND_PRIORITY[b.kind] || 0) - (KIND_PRIORITY[a.kind] || 0) ||
      (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity)
  );
  const [top, ...rest] = usable;
  return {
    ...top,
    others: rest.map((d) => ({
      id: d.id,
      kind: d.kind,
      tier: d.tier,
      score: d.score,
      headline: d.headline
    }))
  };
}

// --- Ingatan "sudah menandai aman" per kejadian (di perangkat ini) ---

function defaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function normalizeDismissedDanger(input) {
  if (!input || typeof input !== 'object') return null;
  const eventId = cleanText(input.eventId, 160);
  const level = Number(input.level);
  if (!eventId || !Number.isFinite(level)) return null;
  return {
    eventId,
    // level menyimpan skor ancaman saat pengguna menandai aman.
    level,
    tier: input.tier === 'darurat' ? 'darurat' : 'waspada',
    status: input.status === 'butuh-bantuan' ? 'butuh-bantuan' : 'aman',
    at: typeof input.at === 'string' && !Number.isNaN(Date.parse(input.at)) ? input.at : null
  };
}

export function loadDismissedDanger(storage) {
  const store = storage || defaultStorage();
  if (!store) return null;
  try {
    const raw = store.getItem(DANGER_DISMISSED_STORAGE_KEY);
    return raw ? normalizeDismissedDanger(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

export function saveDismissedDanger(dismissal, storage) {
  const normalized = normalizeDismissedDanger(dismissal);
  const store = storage || defaultStorage();
  if (store) {
    try {
      if (normalized) store.setItem(DANGER_DISMISSED_STORAGE_KEY, JSON.stringify(normalized));
      else store.removeItem(DANGER_DISMISSED_STORAGE_KEY);
    } catch {
      // Penyimpanan diblokir: panel mungkin muncul lagi sesi berikutnya,
      // tetapi status aman pengguna tetap tercatat di riwayat status.
    }
  }
  return normalized;
}

/**
 * Banner/panel disembunyikan hanya bila pengguna menandai "Saya Aman"
 * untuk kejadian yang sama tanpa eskalasi nyata sesudahnya. Eskalasi =
 * skor naik >= 10 poin dari saat ditandai aman, atau naik tingkat
 * waspada -> darurat. Bahaya baru (id berbeda) selalu tampil.
 * "Butuh Bantuan" tidak menyembunyikan apa pun.
 */
export function isDangerDismissed(danger, dismissal) {
  if (!danger?.id || !dismissal || dismissal.status !== 'aman') return false;
  if (dismissal.eventId !== danger.id) return false;
  const scoreNow = Number(danger.score ?? danger.level ?? 0);
  if (scoreNow - Number(dismissal.level) >= DANGER_ESCALATION_POINTS) return false;
  if (dismissal.tier === 'waspada' && danger.tier === 'darurat') return false;
  return true;
}
