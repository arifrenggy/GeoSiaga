/**
 * Server GeoSiaga — Node.js mandiri, jalankan di hosting mana pun
 * (Railway, Render, VPS, Docker, dsb.) tanpa Vercel.
 *
 * - Menyajikan hasil build frontend (folder dist/)
 * - Menjalankan API function yang sama dengan Vercel (Web Request/Response standar)
 * - Membaca FIRMS_MAP_KEY dari environment atau file .env
 *
 * Menjalankan:
 *   npm run build
 *   npm start
 * Port: process.env.PORT || 3000
 */

import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import hotspotsHandler from './api/hotspots.js';
import volcanoesHandler from './api/volcanoes.js';
import widgetHandler from './api/widget.js';
import badgeHandler from './api/badge.js';
import facilitiesHandler from './api/facilities.js';
import bmkgWeatherHandler from './api/bmkg-weather.js';
import {
  pushHistoryHandler,
  pushPublicKeyHandler,
  pushSelfTestHandler,
  pushSimulasiHandler,
  pushSubscriptionHealthHandler,
  pushStatusHandler,
  pushSubscribeHandler,
  pushTestHandler,
  pushUnsubscribeHandler,
  startPushWatcher
} from './server/push.mjs';
import { clientIpFromHeaders, createRateLimiters } from './server/rateLimit.mjs';
import { safetyStatusHandler, safetySummaryHandler } from './server/safetyStatus.mjs';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const DIST_DIR = resolve(__dirname, 'dist');
const PORT = Number(process.env.PORT) || 3000;

// --- Muat .env manual (tanpa dependency) ---
async function loadDotEnv() {
  try {
    const raw = await readFile(join(__dirname, '.env'), 'utf8');
    for (const line of raw.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      const value = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
      if (!(key in process.env)) process.env[key] = value;
    }
    console.log('[server] .env dimuat');
  } catch {
    console.log('[server] .env tidak ada / tidak terbaca — pakai environment variable saja');
  }
}

// --- Router API: function yang sama persis dengan versi Vercel ---
const API_ROUTES = {
  '/api/hotspots': hotspotsHandler,
  '/api/volcanoes': volcanoesHandler,
  '/api/widget': widgetHandler,
  '/api/badge': badgeHandler,
    '/api/facilities': facilitiesHandler,
  '/api/bmkg-weather': bmkgWeatherHandler,
  '/api/push/public-key': pushPublicKeyHandler,
  '/api/push/subscribe': pushSubscribeHandler,
  '/api/push/unsubscribe': pushUnsubscribeHandler,
  '/api/push/history': pushHistoryHandler,
  '/api/push/subscription-health': pushSubscriptionHealthHandler,
  '/api/push/self-test': pushSelfTestHandler,
  '/api/push/test': pushTestHandler,
  '/api/push/status': pushStatusHandler,
  '/api/push/simulasi': pushSimulasiHandler,
  '/api/safety-status': safetyStatusHandler,
  '/api/safety-status/summary': safetySummaryHandler
  // '/api/og' hanya tersedia di Vercel (butuh @vercel/og)
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'geolocation=(self), camera=(), microphone=()'
};

const COMPRESSIBLE = new Set(['.html', '.js', '.mjs', '.css', '.json', '.svg', '.webmanifest', '.txt', '.xml', '.map']);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.xml': 'application/xml',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.map': 'application/json'
};

async function serveStatic(pathname, req, res) {
  // Lindungi dari path traversal
  const safePath = normalize(pathname).replace(/^(\.\.[/\\])+/, '');
  let filePath = join(DIST_DIR, safePath);

  try {
    const st = await stat(filePath);
    if (st.isDirectory()) filePath = join(filePath, 'index.html');
  } catch {
    // Bukan file -> fallback SPA ke index.html
    filePath = join(DIST_DIR, 'index.html');
  }

  try {
    let data = await readFile(filePath);
    const ext = extname(filePath).toLowerCase();

    // Domain ikut otomatis: token __SITE_URL__ diganti domain yang dipakai pengunjung,
    // supaya pratinjau tautan (og:url, og:image) selalu menunjuk alamat yang benar.
    if (ext === '.html') {
      const proto = String(req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim();
      const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost').split(',')[0].trim();
      const origin = `${proto}://${host}`;
      data = Buffer.from(data.toString('utf8').split('__SITE_URL__').join(origin), 'utf8');
    }
    const type = MIME[ext] || 'application/octet-stream';
    const headers = { ...SECURITY_HEADERS, 'Content-Type': type, 'Cache-Control': 'no-cache' };

    const terimaGzip = String(req.headers['accept-encoding'] || '').includes('gzip');
    if (terimaGzip && COMPRESSIBLE.has(ext) && data.length > 1024) {
      data = gzipSync(data, { level: 6 });
      headers['Content-Encoding'] = 'gzip';
      headers['Vary'] = 'Accept-Encoding';
    }

    res.writeHead(200, headers);
    res.end(data);
    return true;
  } catch {
    return false;
  }
}

const MAX_BODY_BYTES = 64 * 1024;
function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    let total = 0;
    let terlaluBesar = false;
    req.on('data', (c) => {
      total += c.length;
      if (total > MAX_BODY_BYTES) { terlaluBesar = true; return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(terlaluBesar ? null : Buffer.concat(chunks)));
    req.on('error', () => resolve(Buffer.alloc(0)));
  });
}

// Rate-limit per IP untuk endpoint publik (kelas di server/rateLimit.mjs).
// Di belakang proxy Railway, x-forwarded-for dipercaya secara default;
// set TRUST_PROXY=0 bila server diakses langsung tanpa proxy tepercaya.
const rateLimiters = createRateLimiters();

function checkRateLimit(pathname, req) {
  const ip = clientIpFromHeaders(req.headers, req.socket?.remoteAddress, {
    trustProxy: String(process.env.TRUST_PROXY || '').trim() !== '0'
  });
  return rateLimiters.check(pathname, ip);
}

async function handleApi(handler, req, res, rateHeaders = {}) {
  // Bangun Web Request standar dari IncomingMessage Node (termasuk body POST)
  const rawBody = ['POST', 'PUT', 'PATCH'].includes(req.method) ? await readBody(req) : undefined;
  if (rawBody === null) {
    res.writeHead(413, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'Body permintaan terlalu besar.' }));
    return;
  }
  const request = new Request(`http://localhost:${PORT}${req.url}`, {
    method: req.method,
    headers: req.headers,
    body: rawBody && rawBody.length ? rawBody : undefined
  });

  const response = await handler(request);
  const body = Buffer.from(await response.arrayBuffer());
  const headers = { ...SECURITY_HEADERS, ...rateHeaders };
  response.headers.forEach((value, key) => { headers[key] = value; });
  res.writeHead(response.status, headers);
  res.end(body);
}

const server = http.createServer(async (req, res) => {
  const pathname = decodeURIComponent(new URL(req.url, `http://localhost:${PORT}`).pathname);

  try {
    // 1. API function (dengan rate-limit per IP; file statis tidak dibatasi)
    const handler = API_ROUTES[pathname];
    if (handler) {
      const rate = checkRateLimit(pathname, req);
      const rateHeaders = rate.limit === null ? {} : {
        'X-RateLimit-Limit': String(rate.limit),
        'X-RateLimit-Remaining': String(rate.remaining)
      };
      if (!rate.allowed) {
        res.writeHead(429, {
          ...SECURITY_HEADERS,
          ...rateHeaders,
          'Content-Type': 'application/json; charset=utf-8',
          'Retry-After': String(rate.retryAfterSec)
        });
        res.end(JSON.stringify({
          error: 'Terlalu banyak permintaan. Coba lagi nanti.',
          retryAfter: rate.retryAfterSec
        }));
        return;
      }
      await handleApi(handler, req, res, rateHeaders);
      return;
    }

    // 2. API lain (og.jsx) tidak tersedia di server mandiri
    if (pathname.startsWith('/api/')) {
      const rate = checkRateLimit(pathname, req);
      if (!rate.allowed) {
        res.writeHead(429, {
          ...SECURITY_HEADERS,
          'Content-Type': 'application/json; charset=utf-8',
          'Retry-After': String(rate.retryAfterSec)
        });
        res.end(JSON.stringify({ error: 'Terlalu banyak permintaan. Coba lagi nanti.', retryAfter: rate.retryAfterSec }));
        return;
      }
      res.writeHead(404, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: `Endpoint ${pathname} tidak tersedia di server mandiri (khusus Vercel).` }));
      return;
    }

    // 3. File statis & fallback SPA
    const served = await serveStatic(pathname, req, res);
    if (!served) {
      res.writeHead(404, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('404: halaman tidak ditemukan. Jalankan `npm run build` dulu bila folder dist/ kosong.');
    }
  } catch (err) {
    console.error('[server] Error:', err.message);
    if (!res.headersSent) {
      res.writeHead(500, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Terjadi kesalahan di server.' }));
    }
  }
});

await loadDotEnv();

server.listen(PORT, () => {
  console.log(`[server] GeoSiaga berjalan di http://localhost:${PORT}`);
  console.log(`[server] Frontend: ${DIST_DIR}`);
  console.log(`[server] FIRMS_MAP_KEY: ${process.env.FIRMS_MAP_KEY ? 'tersedia ✓' : 'BELUM DISET — fitur hotspot akan tampil "tidak tersedia"'}`);
  console.log(`[server] VAPID: ${process.env.VAPID_PUBLIC_KEY ? 'tersedia ✓ — notifikasi peringatan dini aktif' : 'BELUM DISET — jalankan `npx web-push generate-vapid-keys` lalu isi .env'}`);
  startPushWatcher();
});
