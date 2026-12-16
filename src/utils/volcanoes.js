import { VOLCANO_TAMBAHAN } from './volcanoes-tambahan.js';

/**
 * Database Geospasial Gunung Api Aktif di Indonesia
 * Koordinat, elevasi, dan radius bahaya = data referensi statis.
 * STATUS AKTIVITAS TIDAK DI-HARDCODE: statusLevel diisi 0 (belum diketahui)
 * lalu diperbarui REAL-TIME dari MAGMA ESDM via services/volcano.js (/api/volcanoes).
 * Catatan (note) hanya deskripsi referensi netral: tidak memuat klaim status,
 * radius, atau evakuasi lama. Status dan rekomendasi terkini selalu dari MAGMA.
 */

export const VOLCANO_STATUS_LEVELS = {
  0: {
    level: 0,
    name: 'Tidak Diketahui',
    nameEn: 'Unknown',
    code: 'DATA PENDING',
    color: '#94a3b8', // Slate gray
    bg: 'rgba(148, 163, 184, 0.15)',
    description: 'Status aktivitas live dari MAGMA ESDM belum berhasil dimuat.',
    recommendation: 'Cek status resmi terkini di https://magma.esdm.go.id'
  },
  1: {
    level: 1,
    name: 'Normal',
    nameEn: 'Normal',
    code: 'LEVEL I',
    color: '#10b981', // Green
    bg: 'rgba(16, 185, 129, 0.15)',
    description: 'Aktivitas visual dan seismik dasar. Tidak ada indikasi peningkatan ancaman.',
    recommendation: 'Ikuti rekomendasi resmi PVMBG/MAGMA untuk gunung ini; level Normal bukan jaminan aman untuk semua aktivitas.'
  },
  2: {
    level: 2,
    name: 'Waspada',
    nameEn: 'Advisory',
    code: 'LEVEL II',
    color: '#f59e0b', // Amber/Yellow
    bg: 'rgba(245, 158, 11, 0.15)',
    description: 'Terjadi peningkatan aktivitas seismik, vulkanik, atau hembusan asap kawah.',
    recommendation: 'Jangan mendekati kawah/area terlarang. Radius aman berbeda per gunung: ikuti rekomendasi resmi MAGMA PVMBG untuk gunung ini.'
  },
  3: {
    level: 3,
    name: 'Siaga',
    nameEn: 'Watch',
    code: 'LEVEL III',
    color: '#f97316', // Orange
    bg: 'rgba(249, 115, 22, 0.15)',
    description: 'Peningkatan intensif aktivitas vulkanik. Erupsi berpotensi mengancam pemukiman terdekat.',
    recommendation: 'Jauhi zona bahaya dan siapkan masker serta tas siaga. Radius resmi berbeda per gunung: ikuti rekomendasi MAGMA PVMBG dan arahan BPBD setempat.'
  },
  4: {
    level: 4,
    name: 'Awas',
    nameEn: 'Warning',
    code: 'LEVEL IV',
    color: '#ef4444', // Red
    bg: 'rgba(239, 68, 68, 0.15)',
    description: 'Erupsi eksplosif atau awan panas guguran sedang/segera berlangsung.',
    recommendation: 'Ikuti perintah evakuasi BPBD/PVMBG setempat dan hindari aliran sungai lahar. Radius evakuasi resmi ditetapkan per gunung oleh MAGMA PVMBG.'
  }
};

export const INDONESIA_VOLCANOES = [
  // JAWA
  {
    id: 'merapi',
    name: 'Gunung Merapi',
    province: 'D.I. Yogyakarta & Jawa Tengah',
    region: 'Jawa',
    lat: -7.5407,
    lon: 110.4457,
    elevation: 2968,
    type: 'Stratovolcano',
    statusLevel: 0, // diisi real-time dari MAGMA ESDM (default: belum diketahui)
    dangerRadiusKm: 5.0,
    lastEruption: 'Lihat MAGMA PVMBG',
    note: 'Stratovolcano di perbatasan D.I. Yogyakarta dan Jawa Tengah. Status dan rekomendasi terkini ikuti MAGMA PVMBG.'
  },
  {
    id: 'semeru',
    name: 'Gunung Semeru',
    province: 'Jawa Timur',
    region: 'Jawa',
    lat: -8.108,
    lon: 112.922,
    elevation: 3676,
    type: 'Stratovolcano',
    statusLevel: 0, // diisi real-time dari MAGMA ESDM (default: belum diketahui)
    dangerRadiusKm: 5.0,
    lastEruption: 'Lihat MAGMA PVMBG',
    note: 'Stratovolcano di Jawa Timur. Status dan rekomendasi terkini ikuti MAGMA PVMBG.'
  },
  {
    id: 'bromo',
    name: 'Gunung Bromo',
    province: 'Jawa Timur',
    region: 'Jawa',
    lat: -7.942,
    lon: 112.953,
    elevation: 2329,
    type: 'Caldera / Cinder Cone',
    statusLevel: 0, // diisi real-time dari MAGMA ESDM (default: belum diketahui)
    dangerRadiusKm: 1.0,
    lastEruption: 'Lihat MAGMA PVMBG',
    note: 'Kaldera dan kerucut sinder di Jawa Timur. Status dan rekomendasi terkini ikuti MAGMA PVMBG.'
  },
  {
    id: 'kelud',
    name: 'Gunung Kelud',
    province: 'Jawa Timur',
    region: 'Jawa',
    lat: -7.93,
    lon: 112.308,
    elevation: 1731,
    type: 'Stratovolcano',
    statusLevel: 0, // diisi real-time dari MAGMA ESDM (default: belum diketahui)
    dangerRadiusKm: 1.5,
    lastEruption: '2014',
    note: 'Stratovolcano dengan kubah lava di Jawa Timur. Status dan rekomendasi terkini ikuti MAGMA PVMBG.'
  },
  {
    id: 'slamet',
    name: 'Gunung Slamet',
    province: 'Jawa Tengah',
    region: 'Jawa',
    lat: -7.242,
    lon: 109.208,
    elevation: 3432,
    type: 'Stratovolcano',
    statusLevel: 0, // diisi real-time dari MAGMA ESDM (default: belum diketahui)
    dangerRadiusKm: 2.0,
    lastEruption: 'Lihat MAGMA PVMBG',
    note: 'Stratovolcano di Jawa Tengah. Status dan rekomendasi terkini ikuti MAGMA PVMBG.'
  },
  {
    id: 'tangkuban-parahu',
    name: 'Gunung Tangkuban Parahu',
    province: 'Jawa Barat',
    region: 'Jawa',
    lat: -6.77,
    lon: 107.60,
    elevation: 2084,
    type: 'Stratovolcano',
    statusLevel: 0, // diisi real-time dari MAGMA ESDM (default: belum diketahui)
    dangerRadiusKm: 0.5,
    lastEruption: '2019',
    note: 'Stratovolcano di Jawa Barat dengan Kawah Ratu dan Kawah Upas. Status dan rekomendasi terkini ikuti MAGMA PVMBG.'
  },
  {
    id: 'gede',
    name: 'Gunung Gede',
    province: 'Jawa Barat',
    region: 'Jawa',
    lat: -6.78,
    lon: 106.98,
    elevation: 2958,
    type: 'Stratovolcano',
    statusLevel: 0, // diisi real-time dari MAGMA ESDM (default: belum diketahui)
    dangerRadiusKm: 0.5,
    lastEruption: '1957',
    note: 'Stratovolcano di Jawa Barat. Status dan rekomendasi terkini ikuti MAGMA PVMBG.'
  },
  {
    id: 'salak',
    name: 'Gunung Salak',
    province: 'Jawa Barat',
    region: 'Jawa',
    lat: -6.72,
    lon: 106.73,
    elevation: 2211,
    type: 'Stratovolcano',
    statusLevel: 0, // diisi real-time dari MAGMA ESDM (default: belum diketahui)
    dangerRadiusKm: 0.5,
    lastEruption: '1938',
    note: 'Stratovolcano di Jawa Barat dengan Kawah Ratu. Status dan rekomendasi terkini ikuti MAGMA PVMBG.'
  },
  {
    id: 'ciremai',
    name: 'Gunung Ciremai',
    province: 'Jawa Barat',
    region: 'Jawa',
    lat: -6.89,
    lon: 108.40,
    elevation: 3078,
    type: 'Stratovolcano',
    statusLevel: 0, // diisi real-time dari MAGMA ESDM (default: belum diketahui)
    dangerRadiusKm: 0.5,
    lastEruption: '1951',
    note: 'Stratovolcano di Jawa Barat. Status dan rekomendasi terkini ikuti MAGMA PVMBG.'
  },
  {
    id: 'papandayan',
    name: 'Gunung Papandayan',
    province: 'Jawa Barat',
    region: 'Jawa',
    lat: -7.32,
    lon: 107.73,
    elevation: 2665,
    type: 'Stratovolcano',
    statusLevel: 0, // diisi real-time dari MAGMA ESDM (default: belum diketahui)
    dangerRadiusKm: 0.5,
    lastEruption: '2002',
    note: 'Stratovolcano di Jawa Barat dengan lapangan fumarol dan belerang. Status dan rekomendasi terkini ikuti MAGMA PVMBG.'
  },
  {
    id: 'raung',
    name: 'Gunung Raung',
    province: 'Jawa Timur',
    region: 'Jawa',
    lat: -8.125,
    lon: 114.042,
    elevation: 3332,
    type: 'Stratovolcano',
    statusLevel: 0, // diisi real-time dari MAGMA ESDM (default: belum diketahui)
    dangerRadiusKm: 3.0,
    lastEruption: '2022',
    note: 'Stratovolcano berkaldera di Jawa Timur. Status dan rekomendasi terkini ikuti MAGMA PVMBG.'
  },
  {
    id: 'ijen',
    name: 'Gunung Ijen',
    province: 'Jawa Timur',
    region: 'Jawa',
    lat: -8.058,
    lon: 114.242,
    elevation: 2769,
    type: 'Stratovolcano / Kawah Asam',
    statusLevel: 0, // diisi real-time dari MAGMA ESDM (default: belum diketahui)
    dangerRadiusKm: 1.5,
    lastEruption: '2024',
    note: 'Stratovolcano dengan danau kawah asam di Jawa Timur. Status dan rekomendasi terkini ikuti MAGMA PVMBG.'
  },

  // SUMATERA & SELAT SUNDA
  {
    id: 'marapi-sumbar',
    name: 'Gunung Marapi',
    province: 'Sumatera Barat',
    region: 'Sumatera',
    lat: -0.381,
    lon: 100.473,
    elevation: 2891,
    type: 'Complex Volcano',
    statusLevel: 0, // diisi real-time dari MAGMA ESDM (default: belum diketahui)
    dangerRadiusKm: 4.5,
    lastEruption: 'Lihat MAGMA PVMBG',
    note: 'Kompleks gunung api di Sumatera Barat dengan Kawah Verbeek. Status dan rekomendasi terkini ikuti MAGMA PVMBG.'
  },
  {
    id: 'sinabung',
    name: 'Gunung Sinabung',
    province: 'Sumatera Utara',
    region: 'Sumatera',
    lat: 3.17,
    lon: 98.392,
    elevation: 2460,
    type: 'Stratovolcano',
    statusLevel: 0, // diisi real-time dari MAGMA ESDM (default: belum diketahui)
    dangerRadiusKm: 3.0,
    lastEruption: 'Lihat MAGMA PVMBG',
    note: 'Stratovolcano di Sumatera Utara. Status dan rekomendasi terkini ikuti MAGMA PVMBG.'
  },
  {
    id: 'anak-krakatau',
    name: 'Gunung Anak Krakatau',
    province: 'Lampung (Selat Sunda)',
    region: 'Sumatera',
    lat: -6.102,
    lon: 105.423,
    elevation: 157,
    type: 'Caldera Island',
    statusLevel: 0, // diisi real-time dari MAGMA ESDM (default: belum diketahui)
    dangerRadiusKm: 5.0,
    lastEruption: 'Lihat MAGMA PVMBG',
    note: 'Pulau kaldera di Selat Sunda, Lampung. Status dan rekomendasi terkini ikuti MAGMA PVMBG.'
  },
  {
    id: 'kerinci',
    name: 'Gunung Kerinci',
    province: 'Jambi & Sumatera Barat',
    region: 'Sumatera',
    lat: -1.697,
    lon: 101.264,
    elevation: 3805,
    type: 'Stratovolcano',
    statusLevel: 0, // diisi real-time dari MAGMA ESDM (default: belum diketahui)
    dangerRadiusKm: 3.0,
    lastEruption: 'Lihat MAGMA PVMBG',
    note: 'Stratovolcano di Jambi dan Sumatera Barat. Status dan rekomendasi terkini ikuti MAGMA PVMBG.'
  },
  {
    id: 'dempo',
    name: 'Gunung Dempo',
    province: 'Sumatera Selatan',
    region: 'Sumatera',
    lat: -4.03,
    lon: 103.13,
    elevation: 3173,
    type: 'Stratovolcano',
    statusLevel: 0, // diisi real-time dari MAGMA ESDM (default: belum diketahui)
    dangerRadiusKm: 1.0,
    lastEruption: 'Lihat MAGMA PVMBG',
    note: 'Stratovolcano di Sumatera Selatan. Status dan rekomendasi terkini ikuti MAGMA PVMBG.'
  },

  // BALI & NUSA TENGGARA
  {
    id: 'agung',
    name: 'Gunung Agung',
    province: 'Bali',
    region: 'Bali & Nusa Tenggara',
    lat: -8.343,
    lon: 115.508,
    elevation: 3142,
    type: 'Stratovolcano',
    statusLevel: 0, // diisi real-time dari MAGMA ESDM (default: belum diketahui)
    dangerRadiusKm: 1.5,
    lastEruption: '2019',
    note: 'Stratovolcano di Bali. Status dan rekomendasi terkini ikuti MAGMA PVMBG.'
  },
  {
    id: 'batur',
    name: 'Gunung Batur',
    province: 'Bali',
    region: 'Bali & Nusa Tenggara',
    lat: -8.242,
    lon: 115.375,
    elevation: 1717,
    type: 'Caldera Volcano',
    statusLevel: 0, // diisi real-time dari MAGMA ESDM (default: belum diketahui)
    dangerRadiusKm: 1.0,
    lastEruption: '2000',
    note: 'Gunung api kaldera di Bali. Status dan rekomendasi terkini ikuti MAGMA PVMBG.'
  },
  {
    id: 'rinjani',
    name: 'Gunung Rinjani',
    province: 'Nusa Tenggara Barat',
    region: 'Bali & Nusa Tenggara',
    lat: -8.42,
    lon: 116.47,
    elevation: 3726,
    type: 'Stratovolcano & Kaldera Segara Anak',
    statusLevel: 0, // diisi real-time dari MAGMA ESDM (default: belum diketahui)
    dangerRadiusKm: 1.5,
    lastEruption: '2016 (Barujari)',
    note: 'Stratovolcano dengan kaldera Segara Anak dan Gunung Barujari di Nusa Tenggara Barat. Status dan rekomendasi terkini ikuti MAGMA PVMBG.'
  },
  {
    id: 'lewotobi',
    name: 'Gunung Lewotobi Laki-laki',
    aliases: ['Lewotobi Laki'],
    province: 'Nusa Tenggara Timur (Flores Timur)',
    region: 'Bali & Nusa Tenggara',
    lat: -8.538,
    lon: 122.768,
    elevation: 1584,
    type: 'Stratovolcano',
    statusLevel: 0, // diisi real-time dari MAGMA ESDM (default: belum diketahui)
    dangerRadiusKm: 7.0,
    lastEruption: 'Lihat MAGMA PVMBG',
    note: 'Stratovolcano di Flores Timur, Nusa Tenggara Timur, berpasangan dengan Lewotobi Perempuan. Status dan rekomendasi terkini ikuti MAGMA PVMBG.'
  },
  {
    id: 'ili-lewotolok',
    name: 'Gunung Ili Lewotolok',
    aliases: ['Ile Lewotolok'],
    province: 'Nusa Tenggara Timur (Lembata)',
    region: 'Bali & Nusa Tenggara',
    lat: -8.272,
    lon: 123.505,
    elevation: 1423,
    type: 'Stratovolcano',
    statusLevel: 0, // diisi real-time dari MAGMA ESDM (default: belum diketahui)
    dangerRadiusKm: 3.0,
    lastEruption: 'Lihat MAGMA PVMBG',
    note: 'Stratovolcano di Lembata, Nusa Tenggara Timur. Status dan rekomendasi terkini ikuti MAGMA PVMBG.'
  },

  // SULAWESI & MALUKU
  {
    id: 'ruang',
    name: 'Gunung Ruang',
    province: 'Sulawesi Utara (Kep. Sitaro)',
    region: 'Sulawesi',
    lat: 2.298,
    lon: 125.367,
    elevation: 725,
    type: 'Stratovolcano Island',
    statusLevel: 0, // diisi real-time dari MAGMA ESDM (default: belum diketahui)
    dangerRadiusKm: 4.0,
    lastEruption: 'Lihat MAGMA PVMBG',
    note: 'Pulau stratovolcano di Kepulauan Sitaro, Sulawesi Utara. Status dan rekomendasi terkini ikuti MAGMA PVMBG.'
  },
  {
    id: 'lokon',
    name: 'Gunung Lokon',
    province: 'Sulawesi Utara (Tomohon)',
    region: 'Sulawesi',
    lat: 1.358,
    lon: 124.792,
    elevation: 1580,
    type: 'Stratovolcano',
    statusLevel: 0, // diisi real-time dari MAGMA ESDM (default: belum diketahui)
    dangerRadiusKm: 1.5,
    lastEruption: 'Lihat MAGMA PVMBG',
    note: 'Stratovolcano di Tomohon, Sulawesi Utara, dengan Kawah Tompaluan. Status dan rekomendasi terkini ikuti MAGMA PVMBG.'
  },
  {
    id: 'soputan',
    name: 'Gunung Soputan',
    province: 'Sulawesi Utara',
    region: 'Sulawesi',
    lat: 1.112,
    lon: 124.737,
    elevation: 1785,
    type: 'Stratovolcano',
    statusLevel: 0, // diisi real-time dari MAGMA ESDM (default: belum diketahui)
    dangerRadiusKm: 1.5,
    lastEruption: '2018',
    note: 'Stratovolcano di Sulawesi Utara. Status dan rekomendasi terkini ikuti MAGMA PVMBG.'
  },
  {
    id: 'karangetang',
    name: 'Gunung Karangetang',
    province: 'Sulawesi Utara (Kep. Siau)',
    region: 'Sulawesi',
    lat: 2.78,
    lon: 125.40,
    elevation: 1784,
    type: 'Stratovolcano',
    statusLevel: 0, // diisi real-time dari MAGMA ESDM (default: belum diketahui)
    dangerRadiusKm: 3.5,
    lastEruption: 'Lihat MAGMA PVMBG',
    note: 'Stratovolcano di Kepulauan Siau, Sulawesi Utara. Status dan rekomendasi terkini ikuti MAGMA PVMBG.'
  },
  {
    id: 'ibu',
    name: 'Gunung Ibu',
    province: 'Maluku Utara (Halmahera Barat)',
    region: 'Maluku',
    lat: 1.488,
    lon: 127.63,
    elevation: 1325,
    type: 'Stratovolcano',
    statusLevel: 0, // diisi real-time dari MAGMA ESDM (default: belum diketahui)
    dangerRadiusKm: 4.0,
    lastEruption: 'Lihat MAGMA PVMBG',
    note: 'Stratovolcano di Halmahera Barat, Maluku Utara. Status dan rekomendasi terkini ikuti MAGMA PVMBG.'
  },
  {
    id: 'dukono',
    name: 'Gunung Dukono',
    province: 'Maluku Utara (Halmahera Utara)',
    region: 'Maluku',
    lat: 1.693,
    lon: 127.894,
    elevation: 1229,
    type: 'Complex Volcano',
    statusLevel: 0, // diisi real-time dari MAGMA ESDM (default: belum diketahui)
    dangerRadiusKm: 3.0,
    lastEruption: 'Lihat MAGMA PVMBG',
    note: 'Kompleks gunung api di Halmahera Utara, Maluku Utara. Status dan rekomendasi terkini ikuti MAGMA PVMBG.'
  },
  {
    id: 'gamalama',
    name: 'Gunung Gamalama',
    province: 'Maluku Utara (Kota Ternate)',
    region: 'Maluku',
    lat: 0.80,
    lon: 127.33,
    elevation: 1715,
    type: 'Stratovolcano',
    statusLevel: 0, // diisi real-time dari MAGMA ESDM (default: belum diketahui)
    dangerRadiusKm: 1.5,
    lastEruption: 'Lihat MAGMA PVMBG',
    note: 'Stratovolcano di Kota Ternate, Maluku Utara. Status dan rekomendasi terkini ikuti MAGMA PVMBG.'
  }
];

// Gabungan: 29 gunung dengan radius bahaya referensi + 40 gunung tambahan
// (daftar MAGMA, tanpa duplikat Ile/Ili Lewotolok dan Lewotobi Laki/Laki-laki).
export const SEMUA_GUNUNG_API = [...INDONESIA_VOLCANOES, ...VOLCANO_TAMBAHAN];
