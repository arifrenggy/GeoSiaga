export const config = {
  runtime: 'edge',
};

/**
 * Widget JSON ringan (KWGT/Tasker/embed).
 * Jujur: bila sumber gagal, field bernilai null dan available=false —
 * tidak ada angka contoh yang menyamar sebagai data live.
 */

function escapeText(str) {
  if (!str) return '';
  return String(str).replace(/[\u0000-\u001f<>"]/g, '').slice(0, 50);
}

function json(body, status = 200, cacheControl = 'no-store') {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': cacheControl,
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS'
    }
  });
}

function aqiStatusOf(aqi) {
  if (aqi === null) return null;
  if (aqi > 300) return 'Berbahaya';
  if (aqi > 200) return 'Sangat Tidak Sehat';
  if (aqi > 150) return 'Tidak Sehat';
  if (aqi > 100) return 'Sensitif';
  if (aqi > 50) return 'Sedang';
  return 'Baik';
}

function aqiColorOf(aqi) {
  if (aqi === null) return '#64748b';
  if (aqi > 300) return '#881337';
  if (aqi > 200) return '#a855f7';
  if (aqi > 150) return '#ef4444';
  if (aqi > 100) return '#f97316';
  if (aqi > 50) return '#eab308';
  return '#10b981';
}

function numOrNull(value) {
  const n = Number(value);
  return value === null || value === undefined || !Number.isFinite(n) ? null : n;
}

export default async function handler(request) {
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS'
      }
    });
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return json({ available: false, error: 'Metode tidak didukung' }, 405);
  }

  const { searchParams } = new URL(request.url);
  const city = escapeText(searchParams.get('city')) || 'Jakarta';
  const latParam = searchParams.get('lat');
  const lonParam = searchParams.get('lon');
  const lat = latParam === null ? -6.2088 : Number(latParam);
  const lon = lonParam === null ? 106.8456 : Number(lonParam);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -12 || lat > 7 || lon < 93 || lon > 142) {
    return json({ available: false, error: 'Koordinat di luar wilayah Indonesia' }, 400);
  }

  const timeout = () => (typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(8000) : undefined);
  const [weatherResult, aqiResult] = await Promise.allSettled([
    fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m&timezone=auto`, { signal: timeout() })
      .then(async (res) => { if (!res.ok) throw new Error(`cuaca status ${res.status}`); return res.json(); }),
    fetch(`https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat}&longitude=${lon}&current=us_aqi,pm2_5&timezone=auto`, { signal: timeout() })
      .then(async (res) => { if (!res.ok) throw new Error(`kualitas udara status ${res.status}`); return res.json(); })
  ]);

  const weatherData = weatherResult.status === 'fulfilled' ? weatherResult.value : null;
  const aqiData = aqiResult.status === 'fulfilled' ? aqiResult.value : null;
  const tempRaw = numOrNull(weatherData?.current?.temperature_2m);
  const aqiRaw = numOrNull(aqiData?.current?.us_aqi);
  const temp = tempRaw === null ? null : Math.round(tempRaw);
  const aqi = aqiRaw === null ? null : Math.round(aqiRaw);
  const humidityRaw = numOrNull(weatherData?.current?.relative_humidity_2m);
  const windRaw = numOrNull(weatherData?.current?.wind_speed_10m);
  const pm25Raw = numOrNull(aqiData?.current?.pm2_5);
  const available = temp !== null || aqi !== null;
  const partial = available && (temp === null || aqi === null);
  const errors = [weatherResult, aqiResult]
    .filter((r) => r.status === 'rejected')
    .map((r) => r.reason?.message || 'sumber gagal');

  const payload = {
    app: 'GeoSiaga',
    available,
    partial,
    stale: false,
    city,
    temp,
    tempLabel: temp === null ? null : `${temp}°C`,
    aqi,
    aqiStatus: aqiStatusOf(aqi),
    aqiColor: aqiColorOf(aqi),
    pm25: pm25Raw === null ? null : Math.round(pm25Raw * 10) / 10,
    humidity: humidityRaw === null ? null : `${Math.round(humidityRaw)}%`,
    windSpeed: windRaw === null ? null : `${Math.round(windRaw)} km/h`,
    source: 'Open-Meteo',
    timezone: weatherData?.timezone || aqiData?.timezone || null,
    // Waktu pengamatan dari sumber, bukan waktu server menjawab.
    observedAt: weatherData?.current?.time || aqiData?.current?.time || null,
    fetchedAt: available ? new Date().toISOString() : null,
    updatedAt: available ? new Date().toISOString() : null,
    error: errors.length ? errors.join('; ') : null
  };

  if (!available) return json(payload, 502, 'no-store');
  return json(payload, 200, 'public, max-age=60, s-maxage=300, stale-while-revalidate=600');
}
