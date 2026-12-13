import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const root = new URL('../', import.meta.url);
const read = (path) => readFile(new URL(path, root), 'utf8');

test('SEO: robots.txt asli mengizinkan crawl dan menunjuk sitemap kanonis', async () => {
  const robots = await read('public/robots.txt');
  assert.match(robots, /^User-agent: \*$/m);
  assert.match(robots, /^Allow: \/$/m);
  assert.match(
    robots,
    /^Sitemap: https:\/\/geosiaga-app\.arifrenggy\.site\/sitemap\.xml$/m
  );
  assert.doesNotMatch(robots, /^Disallow:/m);
});

test('SEO: sitemap.xml berisi URL kanonis beranda', async () => {
  const sitemap = await read('public/sitemap.xml');
  assert.match(sitemap, /^<\?xml version="1\.0" encoding="UTF-8"\?>/);
  assert.match(
    sitemap,
    /<loc>https:\/\/geosiaga-app\.arifrenggy\.site\/<\/loc>/
  );
});

test('SEO: index.html punya meta, JSON-LD WebApplication, dan noscript', async () => {
  const html = await read('index.html');
  assert.match(html, /<meta name="robots" content="index, follow" \/>/);
  assert.match(html, /<meta name="author" content="[^"]+" \/>/);
  assert.match(html, /gempa/i);
  assert.match(html, /<noscript>[\s\S]*GeoSiaga[\s\S]*BMKG[\s\S]*<\/noscript>/);

  const match = html.match(
    /<script type="application\/ld\+json">([\s\S]*?)<\/script>/
  );
  assert.ok(match, 'blok JSON-LD harus ada');
  const jsonLd = JSON.parse(match[1]);
  assert.equal(jsonLd['@type'], 'WebApplication');
  assert.equal(jsonLd.name, 'GeoSiaga');
  assert.equal(jsonLd.url, 'https://geosiaga-app.arifrenggy.site/');
  assert.equal(jsonLd.inLanguage, 'id');
  assert.equal(jsonLd.offers.price, '0');
});

test('SEO: manifest PWA menyebut nama dan deskripsi yang akurat', async () => {
  const manifest = JSON.parse(await read('public/manifest.webmanifest'));
  assert.match(manifest.name, /^GeoSiaga/);
  assert.match(manifest.description, /BMKG/);
  assert.equal(manifest.lang, 'id');
});
