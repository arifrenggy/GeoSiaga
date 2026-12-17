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
  if (aqi > 100) return 'Tidak sehat untuk kelompok sensitif';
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
  // Tanpa parameter city, kota TIDAK ditebak (dulu selalu "Jakarta" walau
  // koordinatnya kota lain): city null, koordinat eksplisit di payload.
  const city = escapeText(searchParams.get('city')) || null;
  const latParam = searchParams.get('lat');
  const lonParam = searchParams.get('lon');
  // Tanpa lat/lon tidak ada lokasi yang bisa dilaporkan; jangan diam-diam
  // memakai Jakarta. Pemanggil lama wajib menambahkan ?lat=..&lon=..
  if (latParam === null || lonParam === null || latParam.trim() === '' || lonParam.trim() === '') {
    return json({
      app: 'GeoSiaga',
      available: false,
      city,
      lat: null,
      lon: null,
      aqiStandard: 'US AQI',
      error: 'lat dan lon wajib diisi, contoh: /api/widget?lat=-9.6545&lon=120.2631&city=Waingapu'
    }, 400);
  }
  const lat = Number(latParam);
  const lon = Number(lonParam);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -12 || lat > 7 || lon < 93 || lon > 142) {
    return json({
      app: 'GeoSiaga',
      available: false,
      city,
      lat: Number.isFinite(lat) ? lat : null,
      lon: Number.isFinite(lon) ? lon : null,
      aqiStandard: 'US AQI',
      error: 'Titik di luar Indonesia'
    }, 400);
  }
  const locationLabel = city || `${lat.toFixed(4)}, ${lon.toFixed(4)}`;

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
    locationLabel,
    lat,
    lon,
    temp,
    tempLabel: temp === null ? null : `${temp}°C`,
    aqi,
    // Nilai ini US AQI dari Open-Meteo (model Copernicus), bukan ISPU.
    aqiStandard: 'US AQI',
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
