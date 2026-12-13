/**
 * Zona waktu Indonesia untuk tampilan dan prakiraan per lokasi.
 *
 * Open-Meteo dipanggil dengan `timezone=auto`, sehingga zona persis dari
 * koordinat datang dari API. Fungsi longitude di bawah hanya cadangan bila
 * API tidak mengembalikan zona (mis. data cache lama): batasnya pendekatan
 * kasar mengikuti pembagian WIB/WITA/WIT, bukan batas administratif persis.
 */

const ZONE_LABELS = {
  'Asia/Jakarta': 'WIB',
  'Asia/Pontianak': 'WIB',
  'Asia/Makassar': 'WITA',
  'Asia/Ujung_Pandang': 'WITA',
  'Asia/Jayapura': 'WIT'
};

export function timezoneForLongitude(lon) {
  const value = Number(lon);
  if (!Number.isFinite(value)) return 'Asia/Jakarta';
  if (value >= 125) return 'Asia/Jayapura';
  if (value >= 114) return 'Asia/Makassar';
  return 'Asia/Jakarta';
}

export function zoneLabel(timeZone) {
  return ZONE_LABELS[timeZone] || '';
}

function partsInZone(date, timeZone) {
  const formatter = new Intl.DateTimeFormat('id-ID', {
    timeZone: timeZone || undefined,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  });
  return Object.fromEntries(formatter.formatToParts(date).map((p) => [p.type, p.value]));
}

export function formatTimeInZone(value, timeZone) {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  try {
    const p = partsInZone(date, timeZone);
    const label = zoneLabel(timeZone);
    return `${p.hour}.${p.minute}${label ? ` ${label}` : ''}`;
  } catch {
    return '';
  }
}

export function formatDateTimeInZone(value, timeZone) {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  try {
    const p = partsInZone(date, timeZone);
    const label = zoneLabel(timeZone);
    return `${p.weekday}, ${p.day} ${p.month} ${p.year} • ${p.hour}.${p.minute}${label ? ` ${label}` : ''}`;
  } catch {
    return '';
  }
}

/**
 * Open-Meteo mengembalikan waktu lokal naif ("2026-12-13T17:00") plus
 * `utc_offset_seconds`. Ubah ke epoch tanpa bergantung zona server/peramban.
 */
export function parseNaiveLocalToEpoch(localIso, utcOffsetSeconds) {
  if (!localIso || typeof localIso !== 'string') return null;
  const match = localIso.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!match) {
    const parsed = Date.parse(localIso);
    return Number.isNaN(parsed) ? null : parsed;
  }
  const [, y, mo, d, h, mi, s] = match;
  const offset = Number(utcOffsetSeconds);
  const offsetMs = Number.isFinite(offset) ? offset * 1000 : 0;
  return Date.UTC(+y, +mo - 1, +d, +h, +mi, +(s || 0)) - offsetMs;
}

export function ageLabel(value, now = Date.now()) {
  if (!value) return '';
  const then = value instanceof Date ? value.getTime() : Date.parse(value);
  if (!Number.isFinite(then)) return '';
  const diffMin = Math.round((now - then) / 60000);
  if (diffMin < 1) return 'baru saja';
  if (diffMin < 60) return `${diffMin} menit lalu`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours} jam lalu`;
  const diffDays = Math.floor(diffHours / 24);
  return `${diffDays} hari lalu`;
}
