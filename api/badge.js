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

  const rawCity = searchParams.get('city') || 'Lokasi belum dipilih';
  // Tanpa parameter aqi/temp, badge menampilkan "belum tersedia" —
  // bukan angka contoh (dulu AQI 42 / 30°C) yang menyamar sebagai data.
  // Status diturunkan dari US AQI, bukan teks bebas, agar badge tidak bisa
  // menampilkan klaim "AQI 999 • Aman" bermerek GeoSiaga.
  const parseParam = (name, min, max) => {
    const raw = searchParams.get(name);
    if (raw === null || raw.trim() === '') return null;
    const n = Number(raw);
    return Number.isFinite(n) ? Math.min(Math.max(Math.round(n), min), max) : null;
  };

  const city = escapeXml(rawCity);
  const aqiNum = parseParam('aqi', 0, 999);
  const aqiStatus = aqiNum === null ? 'Belum tersedia' : aqiNum > 300 ? 'Berbahaya' : aqiNum > 200 ? 'Sangat Tidak Sehat' : aqiNum > 150 ? 'Tidak Sehat' : aqiNum > 100 ? 'Tidak sehat untuk kelompok sensitif' : aqiNum > 50 ? 'Sedang' : 'Baik';
  const temp = parseParam('temp', -50, 60);
  const tempLabel = temp === null ? 'suhu belum tersedia' : `${temp}°C`;
  const aqiLabel = aqiNum === null ? 'US AQI belum tersedia' : `US AQI ${aqiNum} • ${aqiStatus}`;

  let aqiColor = '#64748b'; // belum tersedia
  if (aqiNum !== null && aqiNum <= 50) aqiColor = '#10b981'; // Baik
  else if (aqiNum > 300) aqiColor = '#881337'; // Berbahaya
  else if (aqiNum > 200) aqiColor = '#a855f7'; // Sangat Tidak Sehat
  else if (aqiNum > 150) aqiColor = '#ef4444'; // Tidak Sehat
  else if (aqiNum > 100) aqiColor = '#f97316'; // Sensitif
  else if (aqiNum > 50) aqiColor = '#d97706'; // Sedang

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="390" height="32" viewBox="0 0 390 32" fill="none">
  <defs>
    <linearGradient id="brandGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#059669" />
      <stop offset="100%" stop-color="#047857" />
    </linearGradient>
    <clipPath id="pillClip">
      <rect width="390" height="32" rx="6" />
    </clipPath>
  </defs>
  
  <g clip-path="url(#pillClip)">
    <rect x="0" y="0" width="85" height="32" fill="url(#brandGrad)" />
    <g transform="translate(7 4) scale(0.047)"><path fill="#ffffff" d="M256 452c0 0-148-158.6-148-262a148 148 0 1 1 296 0c0 103.4-148 262-148 262Z"/><circle cx="256" cy="190" r="88" fill="#047857"/><polyline points="184,190 224,190 244,140 272,244 290,190 328,190" fill="none" stroke="#ffffff" stroke-width="30" stroke-linecap="round" stroke-linejoin="round"/></g>
    <text x="34" y="20" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" font-size="12" font-weight="800" fill="#ffffff">GeoSiaga</text>
    
    <rect x="85" y="0" width="145" height="32" fill="#1e293b" />
    <text x="95" y="20" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" font-size="11" font-weight="600" fill="#f8fafc">${city} (${tempLabel})</text>
    
    <rect x="230" y="0" width="160" height="32" fill="${aqiColor}" />
    <text x="240" y="20" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" font-size="11" font-weight="800" fill="#ffffff">${aqiLabel}</text>
  </g>
  
  <rect x="0.5" y="0.5" width="389" height="31" rx="5.5" stroke="rgba(255,255,255,0.15)" fill="none" />
</svg>`;

  return new Response(svg, {
    headers: {
      'Content-Type': 'image/svg+xml; charset=utf-8',
      'Cache-Control': 'public, max-age=120, s-maxage=600, stale-while-revalidate=86400',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
