import { ImageResponse } from '@vercel/og';

export const config = {
  runtime: 'edge',
};

export default function handler(request) {
  try {
    const { searchParams } = new URL(request.url);

    // Tanpa parameter, jangan mengarang angka: tampilkan pratinjau generik.
    const bersih = (v, max = 50) => String(v || '').replace(/[\u0000-\u001f]/g, '').slice(0, max);
    const city = bersih(searchParams.get('city')) || 'Nusantara';
    const province = bersih(searchParams.get('province')) || 'Indonesia';
    const parseNumParam = (name, min, max) => {
      const raw = searchParams.get(name);
      if (raw === null || raw.trim() === '') return null;
      const n = Number(raw);
      return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : null;
    };
    const aqiNumRaw = parseNumParam('aqi', 0, 999);
    const aqi = aqiNumRaw === null ? '--' : String(aqiNumRaw);
    const aqiStatus = aqiNumRaw === null ? 'Belum tersedia' : aqiNumRaw > 300 ? 'Berbahaya' : aqiNumRaw > 200 ? 'Sangat Tidak Sehat' : aqiNumRaw > 150 ? 'Tidak Sehat' : aqiNumRaw > 100 ? 'Sensitif' : aqiNumRaw > 50 ? 'Sedang' : 'Baik';
    const tempNum = parseNumParam('temp', -50, 60);
    const temp = tempNum === null ? '--' : String(tempNum);
    const weather = bersih(searchParams.get('weather'), 40) || 'Belum tersedia';
    const quake = bersih(searchParams.get('quake'), 60) || 'belum tersedia';

    // Dynamic US AQI badge color; tanpa data warnanya netral, bukan hijau "Baik".
    const aqiNum = aqiNumRaw ?? -1;
    let aqiBg = aqiNumRaw === null ? '#64748b' : '#10b981'; // Good (Green)
    let aqiTextColor = '#ffffff';

    if (aqiNum > 300) {
      aqiBg = '#881337'; // Hazardous
    } else if (aqiNum > 200) {
      aqiBg = '#a855f7'; // Very Unhealthy
    } else if (aqiNum > 150) {
      aqiBg = '#ef4444'; // Unhealthy
    } else if (aqiNum > 100) {
      aqiBg = '#f97316'; // Sensitive
    } else if (aqiNum > 50) {
      aqiBg = '#eab308'; // Moderate
      aqiTextColor = '#000000';
    }

    return new ImageResponse(
      (
        <div
          style={{
            height: '100%',
            width: '100%',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            backgroundColor: '#0b1120',
            backgroundImage:
              'radial-gradient(circle at 25px 25px, rgba(255, 255, 255, 0.05) 2%, transparent 0%), radial-gradient(circle at 75px 75px, rgba(16, 185, 129, 0.1) 2%, transparent 0%)',
            backgroundSize: '100px 100px',
            padding: '48px 56px',
            fontFamily: 'sans-serif',
            color: '#ffffff',
          }}
        >
          {/* Top Bar: Brand + Live Badge */}
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              width: '100%',
            }}
          >
            {/* Logo + Title */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
              <svg width="44" height="44" viewBox="0 0 512 512">
                <rect width="512" height="512" rx="112" fill="#0f172a" />
                <path fill="#10b981" d="M256 452c0 0-148-158.6-148-262a148 148 0 1 1 296 0c0 103.4-148 262-148 262Z" />
                <circle cx="256" cy="190" r="88" fill="#ffffff" />
                <polyline points="184,190 224,190 244,140 272,244 290,190 328,190" fill="none" stroke="#0f172a" stroke-width="24" stroke-linecap="round" stroke-linejoin="round" />
                <circle cx="244" cy="140" r="17" fill="#f59e0b" />
              </svg>
              <div style={{ display: 'flex', flexDirection: 'column' }}>
                <span style={{ fontSize: '28px', fontWeight: '900', letterSpacing: '-0.5px' }}>
                  GeoSiaga
                </span>
                <span style={{ fontSize: '14px', color: '#94a3b8', fontWeight: '600' }}>
                  Dashboard Pantauan Lingkungan & Bencana
                </span>
              </div>
            </div>

            {/* Live Indicator */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                padding: '8px 16px',
                borderRadius: '999px',
                backgroundColor: 'rgba(16, 185, 129, 0.15)',
                border: '1px solid rgba(16, 185, 129, 0.4)',
              }}
            >
              <div
                style={{
                  width: '10px',
                  height: '10px',
                  borderRadius: '50%',
                  backgroundColor: '#10b981',
                }}
              />
              <span style={{ fontSize: '15px', fontWeight: '700', color: '#10b981' }}>
                PRATINJAU TAUTAN
              </span>
            </div>
          </div>

          {/* Center: City & Metrics Grid */}
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '32px',
              margin: '20px 0',
            }}
          >
            {/* Left: City Info */}
            <div style={{ display: 'flex', flexDirection: 'column', flex: 1 }}>
              <span
                style={{
                  fontSize: '18px',
                  color: '#10b981',
                  fontWeight: '800',
                  textTransform: 'uppercase',
                  letterSpacing: '1px',
                  marginBottom: '4px',
                }}
              >
                📍 {province}
              </span>
              <span
                style={{
                  fontSize: '56px',
                  fontWeight: '900',
                  color: '#ffffff',
                  letterSpacing: '-1.5px',
                  lineHeight: '1.1',
                }}
              >
                {city}
              </span>
              <p
                style={{
                  fontSize: '18px',
                  color: '#94a3b8',
                  marginTop: '8px',
                  fontWeight: '500',
                }}
              >
                Pantau US AQI, cuaca, gempa BMKG, erupsi PVMBG & titik panas karhutla
              </p>
            </div>

            {/* Right: Metrics Cards */}
            <div style={{ display: 'flex', gap: '16px' }}>
              {/* AQI Metric Card */}
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  padding: '20px 24px',
                  borderRadius: '20px',
                  backgroundColor: 'rgba(30, 41, 59, 0.7)',
                  border: '1px solid rgba(255, 255, 255, 0.1)',
                  minWidth: '210px',
                }}
              >
                <span style={{ fontSize: '14px', color: '#94a3b8', fontWeight: '700' }}>
                  KUALITAS UDARA
                </span>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: '6px', margin: '6px 0' }}>
                  <span style={{ fontSize: '48px', fontWeight: '900', color: aqiBg }}>
                    {aqi}
                  </span>
                  <span style={{ fontSize: '16px', color: '#64748b', fontWeight: '700' }}>US AQI</span>
                </div>
                <span
                  style={{
                    padding: '4px 10px',
                    borderRadius: '6px',
                    backgroundColor: aqiBg,
                    color: aqiTextColor,
                    fontSize: '13px',
                    fontWeight: '800',
                    textAlign: 'center',
                  }}
                >
                  {aqiStatus}
                </span>
              </div>

              {/* Weather Metric Card */}
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  padding: '20px 24px',
                  borderRadius: '20px',
                  backgroundColor: 'rgba(30, 41, 59, 0.7)',
                  border: '1px solid rgba(255, 255, 255, 0.1)',
                  minWidth: '210px',
                }}
              >
                <span style={{ fontSize: '14px', color: '#94a3b8', fontWeight: '700' }}>
                  CUACA
                </span>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: '4px', margin: '6px 0' }}>
                  <span style={{ fontSize: '48px', fontWeight: '900', color: '#38bdf8' }}>
                    {temp}°
                  </span>
                  <span style={{ fontSize: '20px', color: '#64748b', fontWeight: '700' }}>C</span>
                </div>
                <span
                  style={{
                    padding: '4px 10px',
                    borderRadius: '6px',
                    backgroundColor: 'rgba(56, 189, 248, 0.15)',
                    color: '#38bdf8',
                    fontSize: '13px',
                    fontWeight: '800',
                    textAlign: 'center',
                  }}
                >
                  {weather}
                </span>
              </div>
            </div>
          </div>

          {/* Bottom Bar: Earthquake alert + Website URL */}
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              paddingTop: '20px',
              borderTop: '1px solid rgba(255, 255, 255, 0.1)',
              width: '100%',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span style={{ fontSize: '16px' }}>🔴</span>
              <span style={{ fontSize: '15px', color: '#f87171', fontWeight: '700' }}>
                Gempa: {quake}
              </span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span style={{ fontSize: '16px', color: '#ffffff', fontWeight: '800' }}>
                geosiaga-app.arifrenggy.site
              </span>
              <span style={{ fontSize: '13px', color: '#64748b' }}>
                • 500+ Kota Terhubung
              </span>
            </div>
          </div>
        </div>
      ),
      {
        width: 1200,
        height: 630,
      }
    );
  } catch (e) {
    return new Response('Failed to generate OG image', { status: 500 });
  }
}
