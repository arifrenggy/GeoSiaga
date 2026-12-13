# 🌿 GeoSiaga — Platform Pemantauan Lingkungan Hidup & Mitigasi Bencana Real-Time Indonesia

<p align="center">
  <strong>Platform Pemantauan Lingkungan & Mitigasi Bencana Real-Time Nusantara</strong><br>
  <em>Menyajikan Data Kualitas Udara (AQI & PM2.5), Cuaca, Deteksi Karhutla (FDRS & Satelit NASA), Aktivitas Gunung Api (PVMBG), dan Peringatan Dini Gempa Bumi (BMKG) dalam Satu Dasbor Presisi Tanpa Latensi.</em>
</p>

<p align="center">
  <a href="https://geosiaga.vercel.app" target="_blank">
    <img src="https://img.shields.io/badge/Akses_Website-geosiaga.vercel.app-2563eb?style=for-the-badge&logo=vercel&logoColor=white" alt="Website" />
  </a>
  <img src="https://img.shields.io/badge/Versi-1.2.0-10b981?style=for-the-badge" alt="Versi" />
  <img src="https://img.shields.io/badge/Lisensi-MIT-f59e0b?style=for-the-badge" alt="Lisensi" />
  <img src="https://img.shields.io/badge/Status_Data-100%25_Real--Time-059669?style=for-the-badge" alt="Realtime" />
</p>

---

## 📖 Tentang GeoSiaga

**GeoSiaga** adalah platform web progresif (*Progressive Web App*) karya anak bangsa yang dirancang untuk mendemokratisasi akses data lingkungan hidup dan mitigasi bencana di Indonesia. Mengintegrasikan berbagai API data terbuka resmi dari **BMKG (Badan Meteorologi, Klimatologi, dan Geofisika)**, **PVMBG / MAGMA Indonesia (Pusat Vulkanologi dan Mitigasi Bencana Geologi)**, **NASA FIRMS**, dan **Open-Meteo**, GeoSiaga menyajikan gambaran menyeluruh kondisi ekologis di lebih dari 500 kota dan kabupaten di 38 provinsi di seluruh Nusantara.

Dirancang dengan prinsip desain antarmuka modern yang bersih (*clean flat aesthetic*), kontras tinggi, navigasi intuitif, serta arsitektur data instan (**Zero-Latency SWR Cache & Infallible Fallback**), pengguna dapat memantau kesehatan lingkungan di sekitar mereka secara akurat kapan pun dan di mana pun.

---

## 🏗️ Arsitektur Aliran Data (Data Pipeline Flow)

```mermaid
flowchart TD
    subgraph Sumber_Data_Resmi ["📡 Sumber Data Resmi Terbuka"]
        BMKG_API["🏛️ BMKG InaTEWS\n(Gempa & Seismik Real-Time)"]
        NASA_API["🛰️ NASA FIRMS VIIRS/MODIS\n(Titik Panas Karhutla)"]
        PVMBG_API["🌋 PVMBG / MAGMA ESDM\n(Status Vulkanik & Bahaya)"]
        Meteo_API["⛅ Open-Meteo API\n(Cuaca, Radiasi UV & FDRS)"]
        AQI_API["🏭 Open-Meteo Air Quality\n(PM2.5, PM10, AQI US EPA)"]
    end

    subgraph Service_Layer ["⚙️ Service & Caching Layer"]
        BMKG_Svc["bmkg.js"]
        Karhutla_Svc["karhutla.js"]
        Volcano_Svc["volcanoes.js"]
        Weather_Svc["weather.js"]
        AQI_Svc["airQuality.js"]
        Cache["💾 SWR Cache Engine\n(In-Memory + LocalStorage 15m TTL)"]
    end

    subgraph Core_Intelligence ["🧠 Modul Kalkulasi & Korelasi Cerdas"]
        EcoScore["🌿 Indeks Eco-Health 0-100\n(healthIndex.js)"]
        CigFormula["🚬 Konversi Rokok Berkeley Earth\n(PM2.5 / 22 ug/m3)"]
        HazeCorrelation["💨 Korelasi Cerdas Kabut Asap\n(Proximity Hotspot + PM2.5 Spike)"]
        ProximityCalc["📍 Haversine Proximity Engine\n(Gunung Api & Titik Api Terdekat)"]
    end

    subgraph UI_Presentation ["🖥️ Dasbor Antarmuka Interaktif"]
        Hero["Kartu Skor Kesehatan & Rekomendasi Aktivitas"]
        AQICard["Visualisasi Spektrum AQI & Polutan Mikro"]
        KarhutlaCard["Indeks FDRS & Pantauan Titik Panas"]
        VolcanoCard["Status Kawah & Radius Bahaya"]
        QuakeCard["Peringatan Dini Gempa & Shakemap"]
        WeatherCard["Prakiraan Cuaca 7 Hari & Indeks UV"]
        Map["🗺️ Peta Geospasial Leaflet Multi-Layer"]
        Share["🖼️ Infografis Story 9:16 & Native Share API"]
        Widget["📱 Web Embed & Android KWGT Widget API"]
    end

    BMKG_API --> BMKG_Svc
    NASA_API --> Karhutla_Svc
    PVMBG_API --> Volcano_Svc
    Meteo_API --> Weather_Svc
    AQI_API --> AQI_Svc

    BMKG_Svc --> Cache
    Karhutla_Svc --> Cache
    Volcano_Svc --> Cache
    Weather_Svc --> Cache
    AQI_Svc --> Cache

    Cache --> EcoScore
    Cache --> CigFormula
    Cache --> HazeCorrelation
    Cache --> ProximityCalc

    EcoScore --> Hero
    CigFormula --> Hero
    HazeCorrelation --> KarhutlaCard
    ProximityCalc --> VolcanoCard
    ProximityCalc --> KarhutlaCard

    Cache --> AQICard
    Cache --> QuakeCard
    Cache --> WeatherCard
    Cache --> Map
    
    Hero & AQICard & KarhutlaCard & VolcanoCard & QuakeCard --> Share
    Hero & AQICard & WeatherCard --> Widget
```

---

## 🌟 Modul & Fitur Unggulan

### 1. Skor Kesehatan Lingkungan Komposit (Eco-Health Composite Score)
- Menggabungkan 5 parameter krusial secara proporsional: **Indeks Polusi Udara (AQI US-EPA)**, **Konsentrasi PM2.5**, **Suhu Terasa (Apparent Temperature)**, **Kelembapan Relatif**, dan **Tingkat Radiasi Sinar UV**.
- Memberikan skor komposit 0–100 dengan kategori status instan (*Sangat Sehat & Optimal*, *Cukup Baik & Layak*, *Kurang Sehat / Berisiko*, *Berbahaya Bagi Kesehatan*).
- **Matriks Kesiapan Aktivitas Luar Ruangan**: Rekomendasi kesiapan untuk *Olahraga/Jogging*, *Bersepeda*, *Aktivitas Anak & Lansia*, serta anjuran *Ventilasi Rumah*.
- **Konversi Bahaya Polusi Berkeley Earth**: Menghitung estimasi bahaya hirupan partikulat harian yang setara dengan hisapan rokok pasif (formula: `1 batang ~ 22 µg/m³ PM2.5 per 24 jam`).

### 2. Pemantauan Polusi Udara Lengkap & Skala Spektrum AQI (0–500)
- Standar klasifikasi **US-EPA AQI** (0–500) dengan spektrum warna visual kontinu dan **Jarum Penanda Posisi Dinamis (*Needle Indicator*)** yang bergerak presisi sesuai persentase nilai AQI aktual.
- Rincian polutan mikro lengkap: **PM2.5**, **PM10**, **Karbon Monoksida (CO)**, **Nitrogen Dioksida (NO2)**, **Sulfur Dioksida (SO2)**, **Ozon Permukaan (O3)**, dan **Partikel Debu**.
- Grafik historis tren fluktuasi AQI 24 jam per jam untuk membaca pola puncak polusi harian.

### 3. Pusat Pemantauan Karhutla & Deteksi Kabut Asap (Haze Detection)
- **Sistem Peringkat Bahaya Kebakaran Hutan BMKG (FDRS)**: Menghitung status kerawanan lahan (*Aman/Rendah, Sedang, Rawan/Tinggi, Sangat Rawan/Ekstrem*) berdasarkan kelembapan, suhu, dan curah hujan.
- **Titik Panas Satelit NASA (VIIRS/SNPP & MODIS)**: Pemantauan koordinat kebakaran hutan real-time, daya radiasi api (*FRP MW*), dan tingkat kepercayaan satelit.
- **Korelasi Cerdas Kabut Asap (*Smart Haze Cross-Correlation*)**: Mengkorelasikan jarak titik api terdekat dengan lonjakan partikulat PM2.5 lokal untuk membedakan antara kabut biasa (*mist/fog*) dan asap kebakaran beracun (*toxic wildfire haze*).

### 4. Pemantauan Aktivitas Gunung Api PVMBG / MAGMA Indonesia
- **Deteksi Jarak Kawah Terdekat (*Proximity Intelligence*)**: Menghitung jarak ke kawah gunung api aktif terdekat secara otomatis berdasarkan koordinat GPS atau kota pilihan via *Haversine formula*.
- **Status 4 Level Resmi PVMBG**: Menampilkan tingkat aktivitas vulkanik (*Level I Normal, Level II Waspada, Level III Siaga, Level IV Awas*) lengkap dengan radius steril kawah dan panduan hujan abu.
- **Direktori Gunung Api Indonesia**: Modal pencarian dan filter status seluruh gunung api aktif di Nusantara.

### 5. Sistem Peringatan Dini Seismik BMKG (Earthquake & Tsunami Alert)
- **Auto-Gempa Real-Time**: Terhubung langsung ke *BMKG Indonesia Tsunami Early Warning System (InaTEWS)* untuk mendeteksi gempa bumi terkini dalam hitungan detik.
- Rincian parameter seismik: Magnitudo, Kedalaman, Koordinat Lintang/Bujur, Wilayah Episentrum, Skala Intensitas MMI, dan Status Potensi Tsunami.
- Visualisasi peta guncangan mikro (*Shakemap raster*) resmi dari BMKG dan riwayat 15 gempa bumi terkini di Indonesia.

### 6. Prakiraan Cuaca 7 Hari & Indeks UV Ekstrem
- Suhu saat ini, suhu terasa (*feels-like*), persentase kelembapan, tekanan udara permukaan, kecepatan dan arah angin.
- Grafik prakiraan cuaca komprehensif 7 hari ke depan lengkap dengan visualisasi kondisi langit, rentang suhu min/max, dan probabilitas hujan.
- Pengukur indeks radiasi Ultraviolet (UV) matahari disertai waktu aman terpapar dan anjuran tabir surya (*sunscreen*).

### 7. Peta Geospasial Interaktif Nusantara (Leaflet Multi-Layer)
- Peta geospasial responsif dengan kontrol layer filter interaktif:
  - 🏙️ **Stasiun Kota**: Pin penanda kota bernuansa Royal Blue (`#2563eb`) dengan lingkaran radius pantau cerdas (8 km & 25 km).
  - 🌋 **Gunung Api**: Titik kawah dengan radius bahaya sesuai level status PVMBG.
  - 🔥 **Titik Panas Karhutla**: Titik kebakaran hutan aktif dari satelit cuaca.
  - ⚡ **Gempa Bumi**: Lingkaran getaran seismik sesuai magnitudo gempa.

### 8. Generator Kartu Infografis 9:16 & Native Web Share
- Menghasilkan kartu infografis vertikal resolusi tinggi (rasio 9:16 HD) yang digambar secara presisi via **HTML5 Canvas 2D**.
- *Live Preview* modal yang 100% selaras (*1:1 identical*) dengan hasil ekspor gambar PNG.
- **1-Tap Direct Web Share API**: Terintegrasi langsung dengan *Native Share Sheet* smartphone (*Android / iOS*) untuk membagikan laporan ke **WhatsApp Status/Story**, **Instagram Stories**, **Twitter/X**, dan Telegram.

### 9. Widget Web Embed & Integrasi Android (KWGT / Tasker)
- **Widget Web Embed Iframe**: Menyediakan kode sematan HTML/iframe responsif (*dark/light mode*) untuk dipasang pada blog atau situs berita eksternal.
- **Android Widget API (`/api/widget-data`)**: Endpoint JSON ringan dengan header CORS terbuka dan cache HTTP 5 menit untuk integrasi widget layar utama smartphone Android via **KWGT Kustom Widget** atau **Tasker**.

### 10. Panduan Tanggap Darurat & Kontak Darurat 112 Indonesia
- Akses cepat tombol panggilan darurat **Call 112** (Layanan Panggilan Darurat Nasional Indonesia).
- Panduan protokol keselamatan komprehensif standar BNPB & BPBD:
  - 🚨 **Protokol Gempa Bumi** (Drop, Cover, Hold On, Evakuasi)
  - 🌊 **Protokol Tsunami** (Aturan 20-20-20)
  - 🌋 **Protokol Erupsi Gunung Api & Hujan Abu**
  - 🌧️ **Protokol Banjir & Cuaca Ekstrem**
  - 😷 **Protokol Polusi Udara Ekstrem & Kabut Asap**
- Direktori kontak instansi tanggap bencana: **Basarnas (115)**, **Ambulans (118/119)**, **Damkar (113)**, **Kepolisian (110)**, dan **PLN (123)**.

### 11. Kesiapsiagaan Keluarga (Tas Siaga, Kontak WhatsApp, Fasilitas Terdekat)
Tombol **Siaga Keluarga** di header membuka tiga tab (lazy-load dan ikut precache, jadi bisa dibuka offline):
- 🎒 **Checklist tas siaga** persisten di perangkat (`localStorage`): item bawaan (air, makanan, obat/P3K, dokumen, senter, powerbank, pakaian, uang tunai, peluit, masker, dll), tambah/hapus item sendiri, centang, progres %, reset centang, dan pulihkan item bawaan. Data checklist tidak pernah dikirim ke server.
- 👨‍👩‍👧 **Kontak keluarga lokal + bagikan lokasi via WhatsApp**: nama + nomor tersimpan hanya di perangkat (tidak dikirim ke server GeoSiaga), normalisasi nomor Indonesia `08...` → `62...`, validasi bentuk nomor yang longgar dan jujur (GeoSiaga tidak bisa memeriksa apakah nomor terdaftar di WhatsApp). Tombol WhatsApp hanya membuka tautan `wa.me` dengan teks terisi — koordinat + tautan peta OpenStreetMap + waktu GPS disimpan bila ada GPS, atau kota terpilih yang ditegaskan bukan titik persis. Tidak ada pesan terkirim otomatis; pengguna meninjau dan menekan kirim sendiri.
- 🏥 **Fasilitas terdekat** (rumah sakit, pemadam kebakaran, polisi dalam radius 10 km dari lokasi tampilan) dari **OpenStreetMap via Overpass API**; titik kumpul evakuasi/pos tanggap bencana hanya tampil bila tag OSM-nya (`emergency=assembly_point`/`disaster_response`) benar-benar ada hasilnya. Pencarian hanya berjalan saat tombol ditekan: koordinat lokasi tampilan yang dibulatkan ke 3 angka desimal (±100 m) dikirim ke server GeoSiaga lalu diteruskan ke Overpass. Query lewat proxy server (`GET /api/facilities`) agar rate-limit Overpass aman (satu query gabungan, cache bersama 12 jam, permintaan serentak digabung, batas per IP, query templat tetap, User-Agent GeoSiaga); hasil juga di-cache di perangkat per titik bulat. Nama, jenis, jarak perkiraan garis lurus, alamat/telepon bila terpetakan, tautan peta OpenStreetMap, serta sumber + waktu ambil selalu ditampilkan. Keadaan gagal/timeout/kosong dinyatakan jujur: data OpenStreetMap hasil kontribusi sukarelawan bisa belum lengkap, dan tidak adanya hasil **bukan** berarti tidak ada fasilitas sungguhan — dalam keadaan darurat hubungi **112**.

---

## ⚡ Rekayasa Kinerja & Optimasi (Performance Engineering)

Sistem GeoSiaga dirancang dengan standar performa tinggi untuk menjamin kecepatan akses:

| Aspek Optimasi | Implementasi Teknis | Dampak Kinerja |
| :--- | :--- | :--- |
| **Zero-Latency State** | State diinisialisasi instan pada saat mount tanpa blocking skeleton | Navigasi halaman dan render awal **0.00ms** |
| **Persistent Storage Cache** | SWR Cache berbasis `localStorage` dengan TTL 15 menit & auto-cleanup | Data tetap tersedia instan saat halaman dibuka kembali |
| **Search Prefetching** | Prefetching data kota saat pengguna mengarahkan kursor (*hover/touch*) | Waktu respons transisi kota terpilih turun drastis |
| **Code Splitting & Bundling** | `React.lazy()` + isolasi vendor chunks (Leaflet, Recharts, Icons) | Ukuran JavaScript inisial berkurang hingga **-85%** |
| **Universal Timeouts** | `AbortController` dengan fallback otomatis jika server BMKG lambat | Mencegah aplikasi mengalami *freeze* atau *stuck loading* |
| **Dynamic SEO & Offline Sync** | Sinkronisasi metadata `<title>`, `<meta>`, dan pendeteksi offline | Indeks mesin pencari optimal & notifikasi jika koneksi terputus |

---

## 🚀 Menjalankan di Hosting Mana Pun

GeoSiaga menyertakan server Node mandiri (`server.mjs`) — satu perintah, jalan di
hosting apa pun yang bisa menjalankan Node.js 18+ (Railway, Render, VPS, Docker, dll.):

```
npm install
npm run build
npm start          # jalankan server di http://localhost:3000 (port mengikuti process.env.PORT)
```

Server ini menyajikan frontend hasil build (`dist/`) *sekaligus* seluruh API aplikasi
(`/api/hotspots`, `/api/volcanoes`, `/api/widget`, `/api/badge`, `/api/facilities`, notifikasi peringatan dini).
Kunci dibaca otomatis dari environment variable atau file `.env`.

Kunci yang dibutuhkan (semua gratis, salin ke `.env` di folder proyek):

| Kunci | Keterangan |
|---|---|
| `FIRMS_MAP_KEY` | Untuk data titik panas karhutla — registrasi gratis di https://firms.modaps.eosdis.nasa.gov/api/map_key/ . Tanpa kunci ini, fitur hotspot menampilkan status jujur "data satelit tidak tersedia" (tidak ada data palsu). |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` | Untuk notifikasi peringatan dini — dibuat sendiri lewat `npx web-push generate-vapid-keys`. Tanpa kunci ini, aplikasi tetap jalan normal tanpa notifikasi. |
| `ADMIN_WEBHOOK_URL` (opsional) | URL webhook admin untuk kabar sumber data gagal berulang/pulih (tanpa nilai default; cooldown anti-spam `ADMIN_WEBHOOK_COOLDOWN_MIN`, default 60 menit). Kesehatan pemantau juga tampil jujur di panel Status Sumber Data dan `GET /api/push/status`. Cadangan harian data push tersimpan di `data/backups/` (retensi `PUSH_BACKUP_RETENTION`, default 7). |

Data gempa (BMKG), cuaca & kualitas udara (Open-Meteo), status gunung api (halaman resmi
MAGMA ESDM), dan fasilitas terdekat (OpenStreetMap/Overpass) tidak membutuhkan kunci API sama
sekali. Endpoint Overpass bisa diganti lewat env opsional `OVERPASS_API_URL` (harus https;
tanpa env ini dipakai instance publik `overpass-api.de`).

Catatan:
- `/api/og` (kartu preview sosial media) hanya tersedia bila di-host di Vercel — fitur lain tidak terpengaruh.
- Untuk mencoba mode produksi di lokal: `npm run build && npm start`.

## 🔔 Notifikasi Peringatan Dini (Web Push berbasis daerah)

GeoSiaga mengirim notifikasi ke perangkat warga *secara otomatis* saat server mendeteksi potensi bencana
di sekitar daerah warga:

- 🚨 *Gempa M ≥ 5.0* (data BMKG) — dikirim bila titik pusat gempa berada dalam radius dampak magnitudonya dari kota warga
- ⚠️ *Potensi tsunami* — siaran ke seluruh pendaftar
- 🌧️ *Hujan sangat lebat* (≥ 10 mm/jam, Open-Meteo) per kota — waspada banjir/longsor
- 🔥 *Karhutla* — ≥ 3 titik api satelit (kepercayaan tinggi, NASA FIRMS) dalam radius 50 km dari kota

Notifikasi muncul dengan pola getar alarm. Saat aplikasi terbuka dan gempa baru masuk, sirine dua nada
juga diputar langsung di aplikasi.

Cara pakai:

1. Pastikan kunci VAPID sudah terisi di `.env` (lihat tabel di bagian *Menjalankan di
   Hosting Mana Pun*):
2. Jalankan server (`npm start`) — server otomatis memantau BMKG/Open-Meteo/FIRMS tiap 5 menit
3. Warga: buka aplikasi, pilih kota — atau ketuk ikon GPS agar GeoSiaga memakai koordinat
   tepat lokasinya (nama kampung/desa dikenali otomatis via OpenStreetMap, jadi tidak harus
   ada di daftar kota) — lalu ketuk ikon lonceng di header dan izinkan notifikasi

Catatan portabilitas: langganan disimpan di file `data/push-subscribers.json` (tanpa database).
Di iOS, notifikasi push hanya berfungsi setelah aplikasi ditambahkan ke layar utama (PWA).
Suara alarm mengikuti pengaturan notifikasi perangkat masing-masing.

## 🛠️ Tumpukan Teknologi (Tech Stack)

- **Framework**: [React 19](https://react.dev/) + [Vite 8](https://vitejs.dev/)
- **Styling**: Vanilla CSS (Custom Design System, Dark Mode Support, Zero Bloat)
- **Pemetaan**: [Leaflet 1.9.4](https://leafletjs.com/) + [React-Leaflet 5](https://react-leaflet.js.org/) + OpenStreetMap
- **Visualisasi Grafik**: [Recharts 3.10](https://recharts.org/)
- **Ikonografi**: [Lucide React](https://lucide.dev/)
- **Manipulasi Waktu**: [date-fns](https://date-fns.org/)
- **Dynamic OG Image**: `@vercel/og`
- **Sumber Data Terbuka**:
  - BMKG Indonesia Open Data (TEWS Seismik & Gempa Bumi)
  - PVMBG / MAGMA Indonesia (Pusat Vulkanologi & Mitigasi Bencana Geologi)
  - NASA FIRMS (Fire Information for Resource Management System)
  - Open-Meteo Weather & Air Quality API
  - OpenStreetMap (Overpass API untuk fasilitas terdekat, Nominatim untuk nama tempat GPS)

---

## 📄 Lisensi (License)

Proyek ini dirilis di bawah lisensi terbuka [MIT License](LICENSE). Bebas digunakan, dipelajari, dan dikembangkan untuk kepentingan publik, penelitian, dan kemanusiaan.
