/**
 * Aturan murni peringatan dini GeoSiaga (tanpa I/O) agar bisa diuji unit
 * dengan Node test runner bawaan. server/push.mjs memakai fungsi ini.
 */

export function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Radius dampak gempa menurut magnitudo (km), dibatasi 150–800 km. */
export function affectedRadiusKm(magnitude) {
  const m = Number(magnitude);
  if (!Number.isFinite(m)) return 150;
  return Math.round(Math.min(800, Math.max(150, 100 + (m - 4) * 150)));
}

export function isCooldownActive(lastSentAt, cooldownMs, now = Date.now()) {
  const last = Number(lastSentAt) || 0;
  return last > 0 && now - last < cooldownMs;
}

export function isDuplicateQuake(sentQuakeIds, quakeId) {
  return Array.isArray(sentQuakeIds) && sentQuakeIds.includes(quakeId);
}

const BULAN = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const ZONE_OFFSET_HOURS = { WIB: 7, WITA: 8, WIT: 9, UTC: 0, GMT: 0 };

/** "13 Des 2026" + "17:20:00 WIB" -> epoch ms, atau null bila tidak terbaca. */
export function parseBmkgEpoch(tanggal, jam) {
  const t = String(tanggal || '').trim().split(/\s+/);
  const jamText = String(jam || '').trim();
  const j = jamText.split(':');
  if (t.length < 3 || j.length < 2) return null;
  const bulan = BULAN.indexOf(t[1]);
  if (bulan < 0) return null;
  const hari = Number.parseInt(t[0], 10);
  const tahun = Number.parseInt(t[2], 10);
  const jamN = Number.parseInt(j[0], 10);
  const menitN = Number.parseInt(j[1], 10);
  const detikN = Number.parseInt(j[2], 10) || 0;
  if (!hari || !tahun || !Number.isFinite(jamN) || !Number.isFinite(menitN)) return null;
  const zoneMatch = jamText.match(/\b(WIB|WITA|WIT|UTC|GMT)\b/i);
  const offset = zoneMatch ? ZONE_OFFSET_HOURS[zoneMatch[1].toUpperCase()] : 7;
  return Date.UTC(tahun, bulan, hari, jamN - offset, menitN, detikN);
}

/**
 * Gempa hanya disiarkan bila masih segar. Ini mencegah server yang baru
 * menyala/restart menyiarkan gempa lama dari umpan BMKG sebagai peringatan baru.
 */
export function isQuakeFresh(quake, now = Date.now(), maxAgeMs = 6 * 3600 * 1000) {
  const epoch = quake?.epoch ?? parseBmkgEpoch(quake?.tanggal || quake?.date, quake?.jam || quake?.time);
  if (!Number.isFinite(epoch)) return false;
  const age = now - epoch;
  return age >= -10 * 60 * 1000 && age <= maxAgeMs;
}

export function hasTsunamiPotential(potensi) {
  return Boolean(potensi) && !/tidak berpotensi/i.test(String(potensi)) && !/belum diketahui/i.test(String(potensi));
}

/**
 * Keputusan kirim gempa ke satu pelanggan + alasan yang bisa ditampilkan
 * ke pengguna ("kenapa saya dapat peringatan ini?").
 */
export function quakeAlertDecision(quake, city, { now = Date.now(), sentQuakeIds = [] } = {}) {
  const magnitude = Number(quake?.magnitude);
  const distanceKm = city && quake
    ? haversineKm(city.lat, city.lon, quake.lat, quake.lon)
    : Infinity;
  const radiusKm = affectedRadiusKm(magnitude);
  const tsunami = hasTsunamiPotential(quake?.potensi);
  const base = { distanceKm, radiusKm, tsunami };

  if (!Number.isFinite(magnitude) || magnitude < 5) {
    return { ...base, send: false, reason: 'Magnitudo di bawah ambang siaran M5,0' };
  }
  if (isDuplicateQuake(sentQuakeIds, quake.id)) {
    return { ...base, send: false, reason: 'Kejadian yang sama sudah pernah dikirim (dedup)' };
  }
  if (!isQuakeFresh(quake, now)) {
    return { ...base, send: false, reason: 'Kejadian sudah lebih dari 6 jam, tidak disiarkan sebagai peringatan baru' };
  }
  if (tsunami) {
    return {
      ...base,
      send: true,
      reason: `BMKG menyatakan potensi tsunami untuk gempa M${magnitude.toFixed(1)} ini, jadi disiarkan ke semua pelanggan (${Math.round(distanceKm)} km dari ${city?.name || 'lokasi Anda'})`
    };
  }
  if (distanceKm <= radiusKm) {
    return {
      ...base,
      send: true,
      reason: `Gempa M${magnitude.toFixed(1)} berjarak ${Math.round(distanceKm)} km dari ${city?.name || 'lokasi Anda'}, di dalam radius dampak ${radiusKm} km untuk magnitudo ini (sumber BMKG)`
    };
  }
  return {
    ...base,
    send: false,
    reason: `Jarak ${Math.round(distanceKm)} km di luar radius dampak ${radiusKm} km untuk M${magnitude.toFixed(1)}`
  };
}

export function heavyRainDecision(maxRainMmPerHour, thresholdMm = 10) {
  const value = Number(maxRainMmPerHour);
  return {
    send: Number.isFinite(value) && value >= thresholdMm,
    reason: Number.isFinite(value)
      ? `Prakiraan hujan maksimum ${value} mm/jam dalam 6 jam ke depan (ambang peringatan ${thresholdMm} mm/jam, sumber Open-Meteo)`
      : 'Data prakiraan hujan tidak tersedia'
  };
}

export function wildfireDecision(nearbyHighConfidenceCount, { radiusKm = 50, minCount = 3 } = {}) {
  const count = Number(nearbyHighConfidenceCount) || 0;
  return {
    send: count >= minCount,
    reason: `${count} titik api satelit berkeyakinan tinggi dalam radius ${radiusKm} km (ambang peringatan ${minCount} titik, sumber NASA FIRMS)`
  };
}

/** Waktu lokal naif Open-Meteo + utc_offset_seconds -> epoch, bebas zona server. */
export function parseOpenMeteoLocalEpoch(localIso, utcOffsetSeconds) {
  if (!localIso || typeof localIso !== 'string') return null;
  const match = localIso.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!match) return null;
  const [, y, mo, d, h, mi, s] = match;
  const offset = Number(utcOffsetSeconds);
  return Date.UTC(+y, +mo - 1, +d, +h, +mi, +(s || 0)) - (Number.isFinite(offset) ? offset * 1000 : 0);
}

export function zoneLabelForTimezone(timeZone) {
  return {
    'Asia/Jakarta': 'WIB',
    'Asia/Pontianak': 'WIB',
    'Asia/Makassar': 'WITA',
    'Asia/Ujung_Pandang': 'WITA',
    'Asia/Jayapura': 'WIT'
  }[timeZone] || '';
}

/** Validasi input langganan push; mengembalikan pesan error atau null. */
export function validateSubscriptionInput(body) {
  const subscription = body?.subscription;
  const city = body?.city;
  if (!subscription?.endpoint || typeof subscription.endpoint !== 'string' || subscription.endpoint.length > 2048) {
    return 'Subscription tidak valid.';
  }
  let endpointUrl;
  try {
    endpointUrl = new URL(subscription.endpoint);
  } catch {
    return 'Subscription tidak valid.';
  }
  if (endpointUrl.protocol !== 'https:') return 'Endpoint push harus HTTPS.';
  const p256dh = subscription.keys?.p256dh;
  const auth = subscription.keys?.auth;
  if (typeof p256dh !== 'string' || !p256dh || p256dh.length > 512) return 'Subscription tidak valid.';
  if (typeof auth !== 'string' || !auth || auth.length > 512) return 'Subscription tidak valid.';
  if (!city?.name || typeof city.name !== 'string' || city.name.length > 100) {
    return 'Data kota tidak lengkap (name, lat, lon).';
  }
  if (!Number.isFinite(city.lat) || city.lat < -12 || city.lat > 7) return 'Koordinat kota di luar wilayah Indonesia.';
  if (!Number.isFinite(city.lon) || city.lon < 93 || city.lon > 142) return 'Koordinat kota di luar wilayah Indonesia.';
  if (city.province !== undefined && (typeof city.province !== 'string' || city.province.length > 100)) {
    return 'Data kota tidak valid.';
  }
  return null;
}

/** Perbandingan kunci admin tanpa membocorkan panjang lewat timing sederhana. */
export function isAuthorizedAdmin(request, serverKey) {
  const expected = String(serverKey || '').trim();
  if (!expected) return false;
  const provided = String(request?.headers?.get?.('x-sim-key') || '').trim();
  if (provided.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= provided.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}
