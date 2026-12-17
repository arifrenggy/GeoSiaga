import { apiCache } from '../utils/apiCache.js';
import { makeMeta, withMeta } from '../utils/dataMeta.js';
import { timezoneForLongitude, parseNaiveLocalToEpoch } from '../utils/timezone.js';
import { freshCached, staleFallback, validLatLon } from './shared.js';

export const AQI_SOURCE = 'Open-Meteo (US AQI, model Copernicus)';

function numOrNull(value, digits = null) {
  const n = Number(value);
  if (value === null || value === undefined || !Number.isFinite(n)) return null;
  return digits === null ? n : Math.round(n * 10 ** digits) / 10 ** digits;
}

export async function fetchAirQualityData(lat, lon, forceRefresh = false) {
  const coords = validLatLon(lat, lon);
  if (!coords) {
    // Koordinat tidak valid: jangan ambil data kota lain.
    console.warn('Koordinat kualitas udara tidak valid, data tidak diambil:', lat, lon);
    return null;
  }
  const { lat: safeLat, lon: safeLon } = coords;
  const cacheKey = `aqi_${safeLat.toFixed(3)}_${safeLon.toFixed(3)}`;

  if (!forceRefresh) {
    const cached = freshCached(cacheKey, AQI_SOURCE);
    if (cached) return cached;
  }

  try {
    // past_days=6: strip tren 7 hari bahasa awam memakai data per jam
    // Open-Meteo yang sama (rata-rata harian US AQI), bukan snapshot lokal.
    const url = `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${safeLat}&longitude=${safeLon}&current=us_aqi,pm2_5,pm10,carbon_monoxide,nitrogen_dioxide,sulphur_dioxide,ozone,dust&hourly=us_aqi,pm2_5,pm10,carbon_monoxide,ozone&timezone=auto&past_days=6&forecast_days=3`;
    const res = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(6000) : undefined
    });
    if (!res.ok) throw new Error(`Open-Meteo Air Quality status: ${res.status}`);
    const data = await res.json();
    const current = data?.current;
    if (!current || numOrNull(current.us_aqi) === null) {
      throw new Error('Open-Meteo tidak mengembalikan data kualitas udara saat ini');
    }

    const timezone = data.timezone || timezoneForLongitude(safeLon);
    const observedEpoch = parseNaiveLocalToEpoch(current.time, data.utc_offset_seconds);
    const formatted = {
      current: {
        aqi: Math.round(current.us_aqi),
        pm25: numOrNull(current.pm2_5, 1),
        pm10: numOrNull(current.pm10, 1),
        co: numOrNull(current.carbon_monoxide, 0),
        no2: numOrNull(current.nitrogen_dioxide, 1),
        so2: numOrNull(current.sulphur_dioxide, 1),
        o3: numOrNull(current.ozone, 1),
        dust: numOrNull(current.dust, 1),
        time: current.time || null
      },
      hourly: data.hourly || null,
      timezone,
      utcOffsetSeconds: numOrNull(data.utc_offset_seconds)
    };

    const result = withMeta(formatted, makeMeta({
      source: AQI_SOURCE,
      fetchedAt: new Date().toISOString(),
      observedAt: observedEpoch ? new Date(observedEpoch).toISOString() : null,
      timezone
    }));
    apiCache.set(cacheKey, result, 60 * 1000);
    return result;
  } catch (error) {
    console.warn('Gagal mengambil data kualitas udara Open-Meteo:', error.message);
    return staleFallback(cacheKey, AQI_SOURCE, error);
  }
}
