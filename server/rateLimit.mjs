/**
 * Rate-limit endpoint publik GeoSiaga (murni, teruji).
 *
 * Jendela tetap (fixed window) per IP per kelas endpoint, disimpan di memori
 * proses. Cukup untuk satu instance Railway; bila nanti multi-instance,
 * batas efektif menjadi per instance (didokumentasikan, bukan disembunyikan).
 */

const MINUTE = 60 * 1000;

/**
 * Kelas batas per 10 menit per IP. Subscribe/unsubscribe/history lebih ketat
 * karena menulis/membaca data per perangkat; API publik umum lebih longgar
 * karena aplikasi memuat beberapa endpoint dan IP bisa berbagi (NAT kampus/
 * kantor). Endpoint admin (test/simulasi) juga ketat, di luar kunci admin.
 */
export const RATE_LIMIT_CLASSES = {
  subscribe: { max: 20, windowMs: 10 * MINUTE },
  unsubscribe: { max: 20, windowMs: 10 * MINUTE },
  history: { max: 60, windowMs: 10 * MINUTE },
  // Uji alarm mandiri: sangat ketat per IP di lapisan ini, dan handler
  // menambah batas per endpoint (3/jam) agar tidak bisa dipakai spam.
  selfTest: { max: 10, windowMs: 10 * MINUTE },
  admin: { max: 20, windowMs: 10 * MINUTE },
  status: { max: 60, windowMs: 10 * MINUTE },
  publicKey: { max: 120, windowMs: 10 * MINUTE },
  // Fasilitas terdekat: tiap permintaan bisa memicu query Overpass,
  // jadi jauh lebih ketat dari API publik umum. Cache server 12 jam +
  // cache perangkat membuat batas ini longgar untuk pemakaian wajar.
  facilities: { max: 30, windowMs: 10 * MINUTE },
  // Status aman: menulis data per perangkat; longgar untuk sinkronisasi
  // ulang setelah offline, tetap terbatas untuk mencegah spam.
  safetyStatus: { max: 60, windowMs: 10 * MINUTE },
  // Hitungan agregat aman/butuh bantuan: dibaca saat panel/layar status
  // dibuka dan setelah menandai; angka saja, tetap dibatasi per IP.
  safetySummary: { max: 120, windowMs: 10 * MINUTE },
  api: { max: 600, windowMs: 10 * MINUTE }
};

/** Kelas rate-limit untuk path API, atau null bila tidak dibatasi (statis). */
export function rateLimitClassForPath(pathname) {
  if (typeof pathname !== 'string' || !pathname.startsWith('/api/')) return null;
  switch (pathname) {
    case '/api/push/subscribe': return 'subscribe';
    case '/api/push/unsubscribe': return 'unsubscribe';
    case '/api/push/history':
    case '/api/push/subscription-health': return 'history';
    case '/api/push/self-test': return 'selfTest';
    case '/api/push/test':
    case '/api/push/simulasi': return 'admin';
    case '/api/push/status': return 'status';
    case '/api/push/public-key': return 'publicKey';
    case '/api/facilities': return 'facilities';
    case '/api/safety-status': return 'safetyStatus';
    case '/api/safety-status/summary': return 'safetySummary';
    default: return 'api';
  }
}

/**
 * Pembatas jendela tetap. `check(key, now)` mengembalikan keputusan tanpa
 * I/O; waktu bisa disuntik untuk pengujian.
 */
export function createRateLimiter({ max, windowMs } = {}) {
  const limit = Number.isInteger(max) && max > 0 ? max : 60;
  const window = Number.isFinite(windowMs) && windowMs > 0 ? windowMs : 10 * MINUTE;
  const buckets = new Map();

  function prune(now) {
    for (const [key, bucket] of buckets) {
      if (now >= bucket.resetAt) buckets.delete(key);
    }
  }

  return {
    check(key, now = Date.now()) {
      const bucketKey = String(key || 'unknown');
      if (buckets.size > 5000) prune(now);
      let bucket = buckets.get(bucketKey);
      if (!bucket || now >= bucket.resetAt) {
        bucket = { count: 0, resetAt: now + window };
        buckets.set(bucketKey, bucket);
      }
      bucket.count += 1;
      const allowed = bucket.count <= limit;
      return {
        allowed,
        limit,
        remaining: Math.max(0, limit - bucket.count),
        resetAt: bucket.resetAt,
        retryAfterSec: allowed ? 0 : Math.max(1, Math.ceil((bucket.resetAt - now) / 1000))
      };
    },
    size() {
      return buckets.size;
    }
  };
}

/** Registri pembatas per kelas; check(pathname, ip, now) -> keputusan + kelas. */
export function createRateLimiters(classes = RATE_LIMIT_CLASSES) {
  const limiters = new Map();
  for (const [name, config] of Object.entries(classes)) {
    limiters.set(name, createRateLimiter(config));
  }
  return {
    check(pathname, ip, now = Date.now()) {
      const className = rateLimitClassForPath(pathname);
      if (!className) return { allowed: true, className: null, limit: null, remaining: null, retryAfterSec: 0 };
      const limiter = limiters.get(className) || limiters.get('api');
      return { ...limiter.check(ip, now), className };
    }
  };
}

function cleanIp(value) {
  if (typeof value !== 'string') return null;
  let ip = value.trim().toLowerCase();
  if (!ip || ip.length > 64) return null;
  if (ip.startsWith('[') && ip.includes(']')) ip = ip.slice(1, ip.indexOf(']'));
  if (ip.startsWith('::ffff:')) ip = ip.slice('::ffff:'.length);
  // IPv4 dengan port (1.2.3.4:5678) -> buang port; IPv6 dibiarkan utuh.
  const ipv4WithPort = ip.match(/^(\d{1,3}(?:\.\d{1,3}){3}):\d+$/);
  if (ipv4WithPort) ip = ipv4WithPort[1];
  if (!/^[0-9a-f.:]+$/.test(ip)) return null;
  if (ip.includes('.') && !/^\d{1,3}(?:\.\d{1,3}){3}$/.test(ip)) return null;
  return ip;
}

/**
 * IP klien di belakang proxy Railway: entri pertama x-forwarded-for adalah
 * klien asal yang diteruskan edge Railway. Tanpa proxy tepercaya header ini
 * bisa dipalsukan untuk menghindari batas, jadi sediakan saklar
 * TRUST_PROXY=0 untuk mengabaikannya (server langsung tanpa proxy).
 */
export function clientIpFromHeaders(headers, remoteAddress, { trustProxy = true } = {}) {
  if (trustProxy) {
    const forwarded = headers?.['x-forwarded-for'];
    const first = Array.isArray(forwarded) ? forwarded[0] : String(forwarded || '').split(',')[0];
    const ip = cleanIp(first);
    if (ip) return ip;
  }
  return cleanIp(remoteAddress) || 'unknown';
}
