import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  displayLocationLabel,
  fullLabelFromAddress,
  locationFromRemotePlace,
  sortPlacesByDistance
} from '../src/utils/locationLabel.js';
import { normalizeFavoriteLocation } from '../src/utils/notificationPrefs.js';
import { normalizePlainLocation } from '../src/utils/gpsLocation.js';
import { fetchWeatherData } from '../src/services/weather.js';
import bmkgHandler, {
  formatBmkgPayload,
  normalizeWilayahName,
  pickBmkgSlot,
  resolveAdm4FromAddress
} from '../api/bmkg-weather.js';

const MATAWAI_ADDRESS = {
  village: 'Kelurahan Matawai',
  municipality: 'Kecamatan Kota Waingapu',
  region: 'Sumba Timur',
  state: 'Nusa Tenggara Timur'
};

test('label lokasi lengkap membedakan Matawai Waingapu dari Matawai lain', () => {
  assert.equal(
    fullLabelFromAddress(MATAWAI_ADDRESS, 'Matawai'),
    'Kelurahan Matawai, Kecamatan Kota Waingapu, Sumba Timur, Nusa Tenggara Timur'
  );
  const lokasi = locationFromRemotePlace({
    name: 'Matawai',
    display_name: 'Matawai, Kecamatan Kota Waingapu, Sumba Timur, Nusa Tenggara Timur, Indonesia',
    lat: '-9.6545',
    lon: '120.2631',
    address: MATAWAI_ADDRESS
  });
  assert.equal(lokasi.detail, 'Kelurahan Matawai, Kecamatan Kota Waingapu, Sumba Timur, Nusa Tenggara Timur');
  assert.equal(displayLocationLabel(lokasi), lokasi.detail);
  // Label lengkap tidak hilang saat disimpan sebagai lokasi/favorit.
  assert.equal(normalizePlainLocation(lokasi).detail, lokasi.detail);
  const favorit = normalizeFavoriteLocation(lokasi);
  assert.equal(favorit.detail, lokasi.detail);
  assert.equal(favorit.district, 'Kecamatan Kota Waingapu');
  assert.equal(favorit.regency, 'Sumba Timur');
});

test('pencarian Matawai: hasil terdekat dari lokasi saat ini lebih dulu', () => {
  const enrekang = { name: 'Matawai', lat: '-3.55', lon: '119.85' };
  const matawaiLaPawu = { name: 'Matawai La Pawu', lat: '-9.85', lon: '120.55' };
  const waingapu = { name: 'Kelurahan Matawai', lat: '-9.6545', lon: '120.2631' };
  const sorted = sortPlacesByDistance([enrekang, matawaiLaPawu, waingapu], {
    lat: -9.6542,
    lon: 120.2642
  });
  assert.equal(sorted[0].name, 'Kelurahan Matawai');
  assert.ok(sorted[0].distanceKm < 1);
  assert.ok(sorted[2].distanceKm > 500);
});

test('koordinat cuaca tidak valid tidak diam-diam menjadi Jakarta', async () => {
  assert.equal(await fetchWeatherData('bukan-angka', 106.8), null);
  assert.equal(await fetchWeatherData(-6.2, undefined), null);
  assert.equal(await fetchWeatherData(999, 106.8), null);
});

test('pemetaan adm4 Matawai Waingapu benar dan tidak menebak', () => {
  assert.equal(normalizeWilayahName('Kecamatan Kota Waingapu'), 'waingapu');
  assert.equal(resolveAdm4FromAddress(MATAWAI_ADDRESS), '53.11.01.1003');
  assert.equal(
    resolveAdm4FromAddress({ village: 'Kelurahan Fiktif', municipality: 'Kota Waingapu', region: 'Sumba Timur' }),
    null
  );
  assert.equal(resolveAdm4FromAddress({}), null);
});

test('slot BMKG yang dipilih adalah slot berlaku, format jujur', () => {
  const payload = {
    lokasi: {
      desa: 'Matawai', kecamatan: 'Kota Waingapu', kotkab: 'Sumba Timur',
      provinsi: 'Nusa Tenggara Timur', lat: -9.654578589, lon: 120.2628762701,
      timezone: 'Asia/Makassar'
    },
    data: [{
      cuaca: [[
        { datetime: '2026-12-16T08:00:00Z', local_datetime: '2026-12-16 16:00:00', t: 31, hu: 70, weather_desc: 'Berawan' },
        { datetime: '2026-12-16T11:00:00Z', local_datetime: '2026-12-16 19:00:00', t: 28, hu: 90, weather_desc: 'Cerah Berawan' }
      ]]
    }]
  };
  const now = new Date('2026-12-16T10:41:00Z'); // 18.41 WITA
  assert.equal(pickBmkgSlot(payload, now).t, 31);
  const formatted = formatBmkgPayload(payload, '53.11.01.1003', now);
  assert.equal(formatted.available, true);
  assert.equal(formatted.temp, 31);
  assert.match(formatted.source, /BMKG/);
  assert.equal(formatted.location.desa, 'Matawai');
  assert.equal(formatBmkgPayload({ data: [{ cuaca: [[]] }] }, '53.11.01.1003', now), null);
});

test('endpoint BMKG menolak koordinat tidak valid tanpa mengarang', async () => {
  const res = await bmkgHandler(new Request('http://localhost/api/bmkg-weather?lat=abc&lon=xyz'));
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.equal(body.available, false);
  assert.equal(body.temp, undefined);
});

test('kartu cuaca menampilkan label lengkap, koordinat, asal suhu, BMKG', () => {
  const card = readFileSync(new URL('../src/components/cards/WeatherCard.jsx', import.meta.url), 'utf8');
  assert.match(card, /displayLocationLabel/);
  assert.match(card, /Pembanding resmi BMKG/);
  assert.match(card, /terasa seperti/);
  assert.match(card, /bukan suhu udara sebenarnya/);
  assert.match(card, /Suhu model bisa berbeda 1–3°C/);
  const modal = readFileSync(new URL('../src/components/common/CitySearchModal.jsx', import.meta.url), 'utf8');
  assert.match(modal, /sortPlacesByDistance/);
  assert.match(modal, /locationFromRemotePlace/);
  assert.match(modal, /fullLabelFromAddress/);
});
