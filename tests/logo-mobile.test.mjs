import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, statSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('logo Huruf G Sinyal terpasang di logo.svg dan favicon.svg', () => {
  for (const f of ['public/logo.svg', 'public/favicon.svg']) {
    const svg = read(f);
    assert.match(svg, /Huruf G Sinyal/);
    assert.match(svg, /#0d9488/); // lengkung G teal
    assert.match(svg, /#10b981/); // palang hijau
    assert.match(svg, /#f59e0b/); // titik kuning
    assert.doesNotMatch(svg, /M256 452/); // logo pin lama sudah pergi
  }
  // logo.svg transparan (tanpa rect latar) untuk header terang/gelap
  assert.doesNotMatch(read('public/logo.svg'), /<rect/);
});

test('ikon PWA semua ukuran ada dan manifest menunjuknya', () => {
  for (const f of ['public/icons/icon-192.png', 'public/icons/icon-512.png', 'public/icons/maskable-512.png', 'public/icons/apple-touch-icon.png', 'public/og-image.png']) {
    assert.ok(existsSync(new URL(`../${f}`, import.meta.url)), f);
    assert.ok(statSync(new URL(`../${f}`, import.meta.url)).size > 1000, f);
  }
  const manifest = JSON.parse(read('public/manifest.webmanifest'));
  const srcs = manifest.icons.map((i) => i.src);
  assert.ok(srcs.includes('/icons/icon-192.png'));
  assert.ok(srcs.includes('/icons/maskable-512.png'));
});

test('service worker valid dan ikon notifikasi memakai PNG ikon aplikasi', () => {
  const sw = read('public/sw.js');
  assert.doesNotThrow(() => new Function(sw)); // sintaks valid
  assert.match(sw, /icon: '\/icons\/icon-192\.png'/);
  assert.match(sw, /badge: '\/icons\/icon-192\.png'/);
});

test('aturan mobile: target sentuh 44px, modal dvh, safe-area', () => {
  const css = read('src/index.css');
  assert.match(css, /@media \(max-width: 640px\)/);
  assert.match(css, /min-height: 44px !important/);
  assert.match(css, /100dvh/);
  assert.match(css, /safe-area-inset/);
  assert.match(css, /\.header-actions \{ display: grid !important/);
  assert.match(css, /\.weather-metrics > div/);
});
