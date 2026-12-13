export const config = {
  runtime: 'edge',
};

function escapeXml(str) {
  if (!str) return '';
  // Potong dulu, baru escape, agar entitas XML tidak terpotong di tengah.
  return String(str)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .slice(0, 50)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export default function handler(request) {
  const { searchParams } = new URL(request.url);

  const rawCity = searchParams.get('city') || 'Nusantara';
  const rawAqi = searchParams.get('aqi') || '42';
  // Status diturunkan dari AQI, bukan teks bebas, agar badge tidak bisa
  // menampilkan klaim "AQI 999 • Aman" bermerek GeoSiaga.
  const rawTemp = searchParams.get('temp') || '30';

  const city = escapeXml(rawCity);
  const aqiNum = Math.min(Math.max(parseInt(rawAqi, 10) || 0, 0), 999);
  const aqiStatus = aqiNum > 300 ? 'Berbahaya' : aqiNum > 200 ? 'Sangat Tidak Sehat' : aqiNum > 150 ? 'Tidak Sehat' : aqiNum > 100 ? 'Sensitif' : aqiNum > 50 ? 'Sedang' : 'Baik';
  const temp = Math.min(Math.max(parseInt(rawTemp, 10) || 0, -50), 60);

  let aqiColor = '#10b981'; // Baik
  if (aqiNum > 300) aqiColor = '#881337'; // Berbahaya
  else if (aqiNum > 200) aqiColor = '#a855f7'; // Sangat Tidak Sehat
  else if (aqiNum > 150) aqiColor = '#ef4444'; // Tidak Sehat
  else if (aqiNum > 100) aqiColor = '#f97316'; // Sensitif
  else if (aqiNum > 50) aqiColor = '#d97706'; // Sedang

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="310" height="32" viewBox="0 0 310 32" fill="none">
  <defs>
    <linearGradient id="brandGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#059669" />
      <stop offset="100%" stop-color="#047857" />
    </linearGradient>
    <clipPath id="pillClip">
      <rect width="310" height="32" rx="6" />
    </clipPath>
  </defs>
  
  <g clip-path="url(#pillClip)">
    <rect x="0" y="0" width="85" height="32" fill="url(#brandGrad)" />
    <text x="10" y="20" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" font-size="12" font-weight="800" fill="#ffffff">🌿 GeoSiaga</text>
    
    <rect x="85" y="0" width="115" height="32" fill="#1e293b" />
    <text x="95" y="20" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" font-size="11" font-weight="600" fill="#f8fafc">${city} (${temp}°C)</text>
    
    <rect x="200" y="0" width="110" height="32" fill="${aqiColor}" />
    <text x="210" y="20" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" font-size="11" font-weight="800" fill="#ffffff">AQI ${aqiNum} • ${aqiStatus}</text>
  </g>
  
  <rect x="0.5" y="0.5" width="309" height="31" rx="5.5" stroke="rgba(255,255,255,0.15)" fill="none" />
</svg>`;

  return new Response(svg, {
    headers: {
      'Content-Type': 'image/svg+xml; charset=utf-8',
      'Cache-Control': 'public, max-age=120, s-maxage=600, stale-while-revalidate=86400',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
