import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import {
  PRECACHE_PUBLIC_ASSETS,
  buildPrecacheUrls,
  precacheVersion
} from './src/utils/precacheManifest.js';

/**
 * Precache offline: kumpulkan aset hasil build, lalu suntikkan daftar URL +
 * versi cache ke dist/sw.js (menggantikan penanda di public/sw.js).
 * Dengan begitu service worker bisa meng-precache shell + chunk panduan
 * darurat sejak kunjungan pertama, dan versi cache berubah otomatis setiap
 * aset hash berubah sehingga aset lama dibersihkan saat activate.
 * Respons API tidak pernah masuk daftar (lihat precacheManifest.js).
 */
function geosiagaPrecachePlugin() {
  let outDir = null;
  let bundleFileNames = [];

  return {
    name: 'geosiaga-precache',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    generateBundle(_options, bundle) {
      bundleFileNames = Object.keys(bundle);
    },
    closeBundle() {
      if (!outDir || bundleFileNames.length === 0) return;

      const urls = buildPrecacheUrls(bundleFileNames);
      // Isi berkas shell ikut di-hash agar perubahan leaf.svg/manifest/
      // index.html saja tetap mengganti versi cache.
      const shellContents = PRECACHE_PUBLIC_ASSETS.filter((url) => url !== '/').map((url) => {
        try {
          return readFileSync(resolve(outDir, `.${url}`), 'utf8');
        } catch {
          return '';
        }
      });
      const version = precacheVersion([...urls, ...shellContents]);

      const swPath = resolve(outDir, 'sw.js');
      if (!existsSync(swPath)) {
        throw new Error('[geosiaga-precache] dist/sw.js tidak ditemukan; precache offline tidak terpasang.');
      }
      const swSource = readFileSync(swPath, 'utf8');
      const versionToken = '__GEOSIAGA_CACHE_VERSION__';
      const urlsToken = '/*__GEOSIAGA_PRECACHE_URLS__*/[]';
      if (!swSource.includes(versionToken) || !swSource.includes(urlsToken)) {
        // closeBundle bisa terpanggil lebih dari sekali dalam satu build;
        // bila suntikan sudah terpasang, tidak ada yang perlu dilakukan.
        if (/const PRECACHE_URLS = \["/.test(swSource)) return;
        throw new Error('[geosiaga-precache] penanda precache tidak ditemukan di dist/sw.js; periksa public/sw.js.');
      }
      writeFileSync(
        swPath,
        swSource.replaceAll(versionToken, version).replace(urlsToken, JSON.stringify(urls))
      );
      console.log(`[geosiaga-precache] ${urls.length} URL di-precache, versi cache ${version}`);
    }
  };
}

export default defineConfig({
  plugins: [react(), geosiagaPrecachePlugin()],
  server: {
    host: true,
    port: 3000
  },
  build: {
    target: 'esnext',
    cssCodeSplit: true,
    chunkSizeWarningLimit: 600,
    rollupOptions: {
      output: {
        // Hanya react + ikon yang dipisah manual (dipakai muatan awal dan
        // enak di-cache antar-deploy). leaflet & recharts SENGAJA tidak
        // diberi manualChunks: chunk manual untuk keduanya membuat
        // vendor-react ikut mengimpor leaflet, sehingga leaflet JS+CSS
        // ter-modulepreload di index.html padahal peta/grafik di-lazy-load.
        // Tanpa manualChunks, keduanya masuk chunk lazy IndonesiaMap /
        // AqiChart dan baru dimuat saat komponennya dirender.
        // Nama paket dicocokkan persis, bukan substring, agar
        // lucide-react/react-leaflet tidak ikut tertangkap pola 'react'.
        manualChunks(id) {
          const normalized = id.replace(/\\/g, '/');
          if (!normalized.includes('/node_modules/')) return undefined;
          if (/\/node_modules\/(react|react-dom|scheduler)\//.test(normalized)) {
            return 'vendor-react';
          }
          if (/\/node_modules\/lucide-react\//.test(normalized)) {
            return 'vendor-icons';
          }
          return undefined;
        }
      }
    }
  }
});
