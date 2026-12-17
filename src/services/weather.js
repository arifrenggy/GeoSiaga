import { apiCache } from '../utils/apiCache.js';
import { makeMeta, withMeta } from '../utils/dataMeta.js';
import { timezoneForLongitude, parseNaiveLocalToEpoch } from '../utils/timezone.js';
import { freshCached, staleFallback } from './shared.js';

export const WEATHER_SOURCE = 'Open-Meteo (cuaca)';

function numOrNull(value) {
  const n = Number(value);
  return value === null || value === undefined || !Number.isFinite(n) ? null : n;
}

export async function fetchWeatherData(lat, lon, forceRefresh = false) {
  // Koordinat tidak valid tidak boleh diam-diam menjadi Jakarta:
  // kembalikan null agar kartu menampilkan data tidak tersedia.
  const safeLat = Number(lat);
  const safeLon = Number(lon);
  if (!Number.isFinite(safeLat) || !Number.isFinite(safeLon) || safeLat < -90 || safeLat > 90 || safeLon < -180 || safeLon > 180) {
    console.warn('Koordinat cuaca tidak valid; data cuaca tidak dimuat.');
    return null;
  }
  const cacheKey = `weather_${safeLat.toFixed(3)}_${safeLon.toFixed(3)}`;

  if (!forceRefresh) {
    const cached = freshCached(cacheKey, WEATHER_SOURCE);
    if (cached) return cached;
  }

  try {
    // timezone=auto: jam prakiraan mengikuti zona lokasi (WIB/WITA/WIT).
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${safeLat}&longitude=${safeLon}&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,surface_pressure,wind_speed_10m,wind_direction_10m,uv_index&hourly=temperature_2m,relative_humidity_2m,precipitation_probability,weather_code,uv_index&daily=weather_code,temperature_2m_max,temperature_2m_min,uv_index_max,precipitation_sum,precipitation_probability_max,wind_speed_10m_max&timezone=auto&forecast_days=7`;
    const res = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(6000) : undefined
    });
    if (!res.ok) throw new Error(`Layanan cuaca Open-Meteo bermasalah (status ${res.status})`);
    const data = await res.json();
    const current = data?.current;
    // Respons 200 tanpa data inti bukan data nyata: jangan di-cache sebagai segar.
    if (!current || numOrNull(current.temperature_2m) === null) {
      throw new Error('Data cuaca Open-Meteo belum tersedia');
    }

    const timezone = data.timezone || timezoneForLongitude(safeLon);
    const observedEpoch = parseNaiveLocalToEpoch(current.time, data.utc_offset_seconds);
    const formatted = {
      current: {
        temp: Math.round(current.temperature_2m),
        tempExact: Math.round(current.temperature_2m * 10) / 10,
        feelsLike: numOrNull(current.apparent_temperature) === null ? null : Math.round(current.apparent_temperature),
        feelsLikeExact: numOrNull(current.apparent_temperature) === null ? null : Math.round(current.apparent_temperature * 10) / 10,
        humidity: numOrNull(current.relative_humidity_2m),
        precipitation: numOrNull(current.precipitation),
        weatherCode: numOrNull(current.weather_code),
        windSpeed: numOrNull(current.wind_speed_10m),
        windDirection: numOrNull(current.wind_direction_10m),
        uvIndex: numOrNull(current.uv_index),
        pressure: numOrNull(current.surface_pressure),
        time: current.time || null
      },
      hourly: data.hourly || null,
      daily: data.daily || null,
      timezone,
      utcOffsetSeconds: numOrNull(data.utc_offset_seconds)
    };

    const result = withMeta(formatted, makeMeta({
      source: WEATHER_SOURCE,
      fetchedAt: new Date().toISOString(),
      observedAt: observedEpoch ? new Date(observedEpoch).toISOString() : null,
      timezone
    }));
    apiCache.set(cacheKey, result, 60 * 1000);
    return result;
  } catch (error) {
    // JUJUR: data terakhir dari cache ditandai stale, atau null. Tidak ada cuaca palsu.
    console.warn('Gagal mengambil data cuaca Open-Meteo:', error.message);
    return staleFallback(cacheKey, WEATHER_SOURCE, error);
  }
}
