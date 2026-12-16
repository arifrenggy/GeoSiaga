import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

import widgetHandler from '../api/widget.js';
import badgeHandler from '../api/badge.js';
import { mapSatellite } from '../api/hotspots.js';
import { validLatLon } from '../src/services/shared.js';
import { fetchAirQualityData } from '../src/services/airQuality.js';
import { fetchKarhutlaData } from '../src/services/karhutla.js';
import { firmsSatelliteLabel } from '../src/utils/firmsSatellite.js';
import { translations } from '../src/utils/i18n.js';

const root = new URL('..', import.meta.url).pathname;
const read = (rel) => readFileSync(join(root, rel), 'utf8');

function filesUnder(dir, exts) {
  const out = [];
  for (const name of readdirSync(join(root, dir))) {
    const rel = join(dir, name);
    if (statSync(join(root, rel)).isDirectory()) out.push(...filesUnder(rel, exts));
    else if (exts.some((ext) => name.endsWith(ext))) out.push(rel);
  }
  return out;
}

test('validLatLon: koordinat tidak valid -> null, bukan Jakarta', () => {
  assert.deepEqual(validLatLon(-9.6545, 120.2631), { lat: -9.6545, lon: 120.2631 });
  assert.deepEqual(validLatLon('-9.6545', '120.2631'), { lat: -9.6545, lon: 120.2631 });
  for (const [lat, lon] of [
    [null, null], [undefined, 120], ['', ''], ['abc', 120], [91, 120],
    [-91, 120], [-9, 181], [-9, -181], [NaN, NaN], [true, 120], [{}, []]
  ]) {
    assert.equal(validLatLon(lat, lon), null, `${lat},${lon} harus null`);
  }
});

test('layanan udara/karhutla: koordinat tidak valid tidak mengambil data kota lain', async () => {
  const fetchAsli = globalThis.fetch;
  let dipanggil = 0;
  globalThis.fetch = async () => { dipanggil += 1; throw new Error('tidak boleh dipanggil'); };
  try {
    assert.equal(await fetchAirQualityData(null, null), null);
    const karhutla = await fetchKarhutlaData('x', undefined, null);
    assert.equal(karhutla.available, false);
    assert.match(karhutla.error, /tidak valid/);
    assert.equal(karhutla.nearest, null);
    assert.equal(dipanggil, 0, 'tidak ada permintaan data untuk koordinat tidak valid');
  } finally {
    globalThis.fetch = fetchAsli;
  }
});

test('widget: tanpa lat/lon -> 400 jujur, bukan data Jakarta', async () => {
  const res = await widgetHandler(new Request('https://contoh.test/api/widget'));
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.equal(body.available, false);
  assert.equal(body.city, null);
  assert.equal(body.lat, null);
  assert.equal(body.aqiStandard, 'US AQI');
  assert.match(body.error, /lat dan lon wajib/);
});

test('widget: koordinat tanpa city -> city null, bukan Jakarta', async () => {
  const fetchAsli = globalThis.fetch;
  globalThis.fetch = async (url) => ({
    ok: true,
    json: async () => (String(url).includes('air-quality')
      ? { current: { us_aqi: 26, pm2_5: 3.3, time: '2026-12-16T18:30' }, timezone: 'Asia/Makassar' }
      : { current: { temperature_2m: 28.7, relative_humidity_2m: 80, weather_code: 1, wind_speed_10m: 9, time: '2026-12-16T18:30' }, timezone: 'Asia/Makassar' })
  });
  try {
    const res = await widgetHandler(new Request('https://contoh.test/api/widget?lat=-9.6545&lon=120.2631'));
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.city, null);
    assert.equal(body.locationLabel, '-9.6545, 120.2631');
    assert.equal(body.lat, -9.6545);
    assert.equal(body.lon, 120.2631);
    assert.equal(body.aqi, 26);
    assert.equal(body.aqiStandard, 'US AQI');

    const berlabel = await (await widgetHandler(
      new Request('https://contoh.test/api/widget?lat=-9.6545&lon=120.2631&city=Waingapu')
    )).json();
    assert.equal(berlabel.city, 'Waingapu');
  } finally {
    globalThis.fetch = fetchAsli;
  }
});

test('badge: tanpa aqi/temp tampil belum tersedia, bukan angka contoh', async () => {
  const svg = await (await badgeHandler(new Request('https://contoh.test/api/badge'))).text();
  assert.match(svg, /US AQI belum tersedia/);
  assert.match(svg, /suhu belum tersedia/);
  assert.doesNotMatch(svg, /AQI 42|30°C/);
});

test('label kualitas udara adalah US AQI, tidak mengklaim ISPU', () => {
  for (const [key, value] of Object.entries(translations)) {
    if (typeof value !== 'string' || !value.includes('ISPU')) continue;
    assert.match(value, /bukan ISPU/, `${key} menyebut ISPU tanpa penegasan "bukan ISPU": ${value}`);
  }
  assert.match(translations.aqiSubtitle, /US AQI/);
  assert.match(translations.standardLabel, /US AQI/);
  assert.match(translations.footerSources, /US AQI/);
  for (const rel of [
    'src/components/cards/AqiCard.jsx',
    'src/components/cards/EcoHealthCard.jsx',
    'src/components/charts/AqiChart.jsx',
    'src/components/common/Footer.jsx',
    'README.md',
    'README.en.md'
  ]) {
    const isi = read(rel);
    assert.doesNotMatch(isi, /ISPU &|& ISPU|US-EPA & ISPU/, `${rel} masih mengklaim ISPU`);
  }
  assert.match(read('README.md'), /US AQI/);
  assert.match(read('README.en.md'), /US AQI/);
});

test('domain lama tidak ada di src/api', () => {
  for (const rel of [...filesUnder('src', ['.js', '.jsx']), ...filesUnder('api', ['.js', '.jsx'])]) {
    assert.doesNotMatch(read(rel), /geosiaga\.vercel\.app/, `${rel} masih memakai domain lama`);
  }
});

test('kartu berbagi: data kosong tidak mengarang angka/status', () => {
  const isi = read('src/components/common/ShareCardModal.jsx');
  assert.doesNotMatch(isi, /\?\? 28|\?\? 70|\|\| 0;|Bebas Asap|Kabut Asap: Bersih|'Cerah'/);
  assert.match(isi, /Belum tersedia/);
  assert.match(isi, /geosiaga-app\.arifrenggy\.site/);
  assert.match(isi, /US AQI/);
});

test('pemetaan satelit FIRMS ke nama jelas', () => {
  const kasus = {
    N20: 'VIIRS NOAA-20',
    N21: 'VIIRS NOAA-21',
    Aqua: 'MODIS Aqua',
    Terra: 'MODIS Terra',
    SNPP: 'VIIRS SNPP',
    N: 'VIIRS SNPP',
    NPP: 'VIIRS SNPP',
    'JPSS-1': 'VIIRS NOAA-20',
    'JPSS-2': 'VIIRS NOAA-21'
  };
  for (const [kode, label] of Object.entries(kasus)) {
    assert.equal(mapSatellite(kode), label, `api/hotspots ${kode}`);
    assert.equal(firmsSatelliteLabel(kode), label, `util ${kode}`);
  }
  assert.equal(mapSatellite(''), 'Satelit tidak diketahui');
  assert.equal(firmsSatelliteLabel(null), 'Satelit tidak diketahui');
  assert.equal(firmsSatelliteLabel('VIIRS NOAA-21'), 'VIIRS NOAA-21');
});

test('karhutla: jendela 3 hari terakhir dan umur titik terdekat ditegaskan', () => {
  const kartu = read('src/components/cards/KarhutlaCard.jsx');
  assert.match(kartu, /hari terakhir/);
  assert.match(kartu, /Umur deteksi/);
  assert.match(kartu, /firmsSatelliteLabel/);
  const modal = read('src/components/common/KarhutlaListModal.jsx');
  assert.match(modal, /hari terakhir/);
  assert.match(modal, /VIIRS NOAA-21/);
  assert.match(modal, /MODIS Terra\/Aqua/);
});
