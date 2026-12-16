/**
 * Logika murni precache service worker (dipakai vite.config.js saat build
 * dan diuji di tests/). Service worker sendiri ada di public/sw.js; daftar
 * URL hasil fungsi ini disuntikkan ke dist/sw.js oleh plugin Vite.
 *
 * Prinsip: precache hanya aset statis hasil build + berkas shell dari
 * public/. Respons API (/api/* dan sumber data eksternal) TIDAK pernah
 * masuk daftar ini, jadi data lama tidak bisa tersaji seolah segar.
 */

// Berkas shell dari public/ yang dibutuhkan agar aplikasi (termasuk panduan
// darurat + kontak) bisa dibuka offline setelah kunjungan pertama.
// og-image.png sengaja tidak disertakan: hanya untuk pratinjau tautan.
export const PRECACHE_PUBLIC_ASSETS = [
  '/',
  '/index.html',
  '/logo.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/favicon.svg',
  '/manifest.webmanifest',
  '/widget.json'
];

const PRECACHE_EXTENSIONS = ['.js', '.css', '.html', '.svg', '.webmanifest', '.json', '.woff', '.woff2'];

// Jangan pernah precache service worker itu sendiri atau sourcemap.
const EXCLUDED_BASENAMES = new Set(['sw.js', 'precache-manifest.json']);

/**
 * Susun daftar URL precache dari nama berkas hasil build (relatif terhadap
 * dist/, mis. "assets/index-AbC123.js") ditambah aset shell public/.
 * Hasil: URL absolut same-origin, unik, terurut, tanpa URL API/eksternal.
 */
export function buildPrecacheUrls(bundleFileNames = [], publicAssets = PRECACHE_PUBLIC_ASSETS) {
  const urls = new Set();

  for (const asset of publicAssets || []) {
    if (typeof asset === 'string' && asset.startsWith('/') && !asset.startsWith('//')) {
      urls.add(asset);
    }
  }

  for (const fileName of bundleFileNames || []) {
    if (typeof fileName !== 'string' || !fileName) continue;
    const clean = fileName.replace(/^\.?\//, '');
    const basename = clean.split('/').pop();
    if (EXCLUDED_BASENAMES.has(basename)) continue;
    if (clean.endsWith('.map')) continue;
    if (!PRECACHE_EXTENSIONS.some((ext) => clean.endsWith(ext))) continue;
    // Aset build tidak boleh menunjuk ke API data.
    if (clean === 'api' || clean.startsWith('api/')) continue;
    urls.add(`/${clean}`);
  }

  return [...urls].sort();
}

/**
 * Versi cache deterministik dari isi daftar precache (+ potongan isi berkas
 * shell bila diberikan). Berubah setiap kali aset hash berubah, sehingga
 * cache lama (termasuk aset hash lama) dibersihkan saat SW activate.
 */
export function precacheVersion(parts = []) {
  const text = (parts || []).join('\n');
  // FNV-1a 32-bit: cukup untuk membedakan versi, bukan untuk keamanan.
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36);
}
