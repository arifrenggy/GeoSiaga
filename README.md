# GeoSiaga — Pemantauan Gempa BMKG, Tsunami, Gunung Api, Karhutla, Kualitas Udara & Cuaca Indonesia

<p align="center"><img src="public/logo.svg" alt="Logo GeoSiaga" width="96" height="96" /></p>
<p align="center"><em>Logo “Huruf G Sinyal”: huruf G terbuka seperti sinyal peringatan yang menyebar, palang hijau arah tindakan/evakuasi, titik kuning lokasi pengguna yang siaga.</em></p>

**GeoSiaga** adalah aplikasi web progresif (PWA) berbahasa Indonesia untuk memantau
kondisi lingkungan dan bencana di lokasi Anda: **gempa bumi dan potensi tsunami
dari BMKG**, **aktivitas gunung api dari PVMBG/MAGMA**, **titik panas kebakaran
hutan dan lahan (karhutla) dari satelit NASA FIRMS**, **kualitas udara (US AQI &
PM2.5, bukan ISPU) dan cuaca dari Open-Meteo**, lengkap dengan **notifikasi push per daerah**
dan alarm darurat yang bisa dipasang di layar utama HP.

> **Di lokasiku sekarang aman nggak, dan aku harus ngapain?**
> GeoSiaga menjawab pertanyaan itu untuk kota atau lokasi pilihan Anda — dengan
> sumber data dan waktu pembaruan yang selalu ditampilkan, bukan sekadar angka.

<p align="center">
  <a href="https://geosiaga-app.arifrenggy.site"><img src="https://img.shields.io/badge/Website_Live-geosiaga--app.arifrenggy.site-2563eb?style=for-the-badge" alt="Website live GeoSiaga" /></a>
  <img src="https://img.shields.io/badge/Versi-1.2.0-10b981?style=for-the-badge" alt="Versi 1.2.0" />
  <img src="https://img.shields.io/badge/Node.js-22-339933?style=for-the-badge&logo=node.js&logoColor=white" alt="Node.js 22" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/Lisensi-MIT-f59e0b?style=for-the-badge" alt="Lisensi MIT" /></a>
</p>

- 🌐 **Website:** https://geosiaga-app.arifrenggy.site
- 💻 **Repositori:** https://github.com/arifrenggy/GeoSiaga
- 🇬🇧 **English version:** [README.en.md](README.en.md)

---

## Daftar Isi

- [Tentang GeoSiaga](#tentang-geosiaga)
- [Fitur](#fitur)
- [Prinsip Kepercayaan Data](#prinsip-kepercayaan-data)
- [Sumber Data](#sumber-data)
- [Arsitektur](#arsitektur)
- [Menjalankan Secara Lokal](#menjalankan-secara-lokal)
- [Variabel Lingkungan](#variabel-lingkungan)
- [Endpoint API](#endpoint-api)
- [Notifikasi Push & Alarm Darurat](#notifikasi-push--alarm-darurat)
- [Privasi & Data Lokal](#privasi--data-lokal)
- [Pengujian](#pengujian)
- [Deployment](#deployment)
- [Struktur Proyek](#struktur-proyek)
- [Kontribusi](#kontribusi)
- [Penafian Keselamatan](#penafian-keselamatan)
- [Lisensi](#lisensi)

---

## Tentang GeoSiaga

Indonesia berada di pertemuan tiga lempeng tektonik, memiliki lebih dari seratus
gunung api aktif, dan menghadapi musim kemarau dengan risiko karhutla serta kabut
asap. Informasi resminya tersebar di banyak lembaga: BMKG untuk gempa, tsunami,
dan cuaca; PVMBG/MAGMA untuk gunung api; NASA FIRMS untuk titik panas satelit;
dan layanan cuaca global untuk kualitas udara.

GeoSiaga menyatukan sumber-sumber itu dalam satu dasbor yang berorientasi pada
**lokasi pengguna**, bukan sekadar daftar kejadian nasional:

1. Pilih kota (515 kota/kabupaten di 38 provinsi) atau gunakan GPS secara
   opsional.
2. Lihat ringkasan kondisi lokasi tersebut: skor Eco-Health, udara, cuaca, UV,
   gempa terdekat, gunung api terdekat, dan titik panas di sekitar.
3. Aktifkan notifikasi untuk menerima peringatan yang relevan dengan lokasi
   Anda — lengkap dengan alasan kenapa peringatan itu dikirim.
4. Siapkan keluarga: panduan darurat offline, checklist tas siaga, kontak
   keluarga, dan fasilitas terdekat.

GeoSiaga adalah **alat bantu informasi**, bukan pengganti peringatan resmi.
Lihat [Penafian Keselamatan](#penafian-keselamatan).

## Fitur

### Pemantauan lingkungan & bencana

- **Gempa bumi BMKG** — gempa terbaru, gempa dirasakan, dan gempa signifikan
  (M ≥ 5) dari umpan terbuka BMKG, termasuk potensi tsunami dan **shakemap**
  bila field-nya tersedia di umpan `autogempa.json`. Data pembanding dari USGS
  dan EMSC Seismic Portal dipakai sebagai pelengkap dan dilabeli sumbernya.
- **Perkiraan intensitas guncangan (MMI)** di lokasi Anda dari magnitudo, jarak
  hiposenter, dan kedalaman. Selalu dilabeli **"perkiraan GeoSiaga, bukan data
  resmi BMKG"**; bila data tidak cukup, nilai tidak ditampilkan.
- **Gunung api PVMBG/MAGMA** — tingkat aktivitas (Normal–Awas) gunung api
  Indonesia dan jaraknya dari lokasi Anda.
- **Karhutla NASA FIRMS** — titik panas satelit (**deteksi 3 hari terakhir**,
  bukan hanya hari ini) dengan tingkat kepercayaan dan
  **umur deteksi** yang ditampilkan jujur (mis. "terdeteksi 2 jam lalu"), plus
  indeks bahaya kebakaran (FDRS) per kota.
- **Kualitas udara** — **US AQI** dari Open-Meteo Air Quality (model
  Copernicus), PM2.5, dan polutan lain. Nilai ini **bukan ISPU** Indonesia,
  jadi angkanya bisa berbeda dari ISPU KLHK/BMKG. Trennya ditampilkan dalam
  **bahasa awam**: satu kalimat kondisi udara hari ini, strip warna per hari
  selama 7 hari (rata-rata harian US AQI dari data per jam Open-Meteo, selalu
  dengan kata kategorinya; hari yang datanya belum cukup tampil abu-abu
  "belum ada data"), ringkasan membaik/memburuk/stabil, dan grafik per jam
  sebagai detail yang bisa dibuka.
- **Cuaca & UV** — kondisi saat ini, prakiraan, peluang dan intensitas hujan,
  serta indeks UV dari Open-Meteo, mengikuti zona waktu lokasi (WIB/WITA/WIT).
- **Skor Eco-Health** — ringkasan komposit kondisi lingkungan lokasi Anda
  beserta penjelasan komponennya, dan **tren 7 hari** dari snapshot harian yang
  tersimpan di perangkat (hari tanpa data ditampilkan sebagai celah, bukan
  dikarang).
- **Peta interaktif** (Leaflet/OpenStreetMap) dengan lapisan gempa, gunung api,
  dan titik panas.
- **Kartu bagikan 9:16** untuk WhatsApp/Instagram Story, mencantumkan sumber,
  waktu data, dan peringatan bila data sudah basi.
- **Widget embed** untuk situs lain dan badge ringkas.

### Notifikasi yang bisa diatur

- **8 jenis notifikasi** yang bisa dinyalakan/dimatikan sendiri: gempa, tsunami,
  hujan lebat, karhutla, kualitas udara, gunung api, laporan berkala, dan
  perubahan penting.
- **Jam tenang** per zona waktu kota: notifikasi non-urgent dibungkam pada jam
  yang Anda tentukan, sedangkan peringatan urgent keselamatan (potensi tsunami
  dan gempa M ≥ 6) tetap menembus jam tenang. Jenis yang Anda matikan secara
  eksplisit tidak pernah dikirim.
- **Lokasi favorit** hingga 5 lokasi selain kota utama; peringatan dievaluasi
  untuk lokasi yang paling relevan, satu notifikasi per kejadian per perangkat.
- **Riwayat peringatan** perangkat Anda (maks. 50 entri) — hanya bisa dibaca
  oleh perangkat itu sendiri.
- **Alasan pengiriman** pada setiap peringatan ("kenapa saya menerima ini"),
  termasuk jarak dan ambang yang terlampaui.
- **Uji alarm mandiri** dari pengaturan, hanya ke perangkat Anda sendiri dan
  berlabel jelas sebagai uji.
- **Indikator kesehatan langganan**: kapan push terakhir berhasil terkirim dan
  pendaftaran ulang bila endpoint perangkat berubah/kedaluwarsa.
- **Alarm darurat berbunyi berulang** untuk kejadian urgent sampai dihentikan
  pengguna, dengan label SIMULASI yang jelas pada simulasi admin.

### Kesiapsiagaan keluarga

- **Panduan darurat & kontak penting** (termasuk 112) yang bisa dibuka
  **offline** setelah kunjungan pertama.
- **Checklist tas siaga** yang tersimpan di perangkat: tambah, hapus, centang,
  dan pantau progres.
- **Kontak keluarga** tersimpan lokal, dengan tombol bagikan lokasi lewat
  WhatsApp — teks disiapkan untuk Anda tinjau dulu, tidak terkirim otomatis.
- **Fasilitas terdekat** (rumah sakit, pemadam kebakaran, polisi, titik kumpul)
  dari OpenStreetMap/Overpass, dengan jarak, sumber, dan waktu pengambilan.
  Koordinat dibulatkan ±100 m sebelum dikirim ke server. Bila layanan Overpass
  sedang penuh/timeout, aplikasi menampilkan kegagalan secara jujur — bukan
  daftar kosong yang menyesatkan — dan hasil sukses di-cache 12 jam.

### GeoSiaga Siaga Desa — Mode Darurat berbasis skor ancaman

Panel Mode Darurat **tidak selalu tampil** dan tidak ada mode latihan.
Setiap bahaya dari data nyata yang sudah dimuat aplikasi diberi **skor
ancaman 0–100** yang menggabungkan kekuatan kejadian, jarak ke lokasi
Anda, dan kesegaran data. Tiga tingkat tampilannya:

| Skor ancaman | Tampilan |
| --- | --- |
| < 35 | Tidak tampil (kejadian jauh/lemah/lama) |
| 35–54 | **Waspada**: banner kuning kecil di beranda |
| ≥ 55 | **Darurat**: panel merah + layar Mode Darurat satu layar |

Rumus skor per jenis bahaya (juga didokumentasikan di
`src/utils/nearbyDanger.js`; skor adalah perkiraan GeoSiaga untuk
memilah tampilan, bukan ukuran resmi BMKG/PVMBG):

- **Gempa**: titik perkiraan MMI di lokasi Anda (I=0, II=10, III=30,
  IV=50, V=65, VI=80, VII+=95) + bonus magnitudo (M−4,5)×6 (maks 15) +
  bonus tsunami 25 bila BMKG eksplisit menyatakan berpotensi tsunami dan
  episenter ≤ 1.000 km. Magnitudo membatasi skor maksimum (M<5,0 maks
  54; M5,0–5,4 maks 74; M≥5,5 maks 100) agar gempa kecil sangat dekat
  tidak jadi panel merah. Umur kejadian meluruhkan skor (≤2 jam ×1,0;
  2–6 jam ×0,9; 6–12 jam ×0,75; >12 jam tidak memicu).
  Contoh: M6,1 kedalaman 18 km sejauh 15 km → skor 100 (darurat);
  M6,5 kedalaman 100 km sejauh 300 km → skor 42 (waspada);
  M7,0 sejauh 500 km berpotensi tsunami → darurat, tanpa tsunami hanya
  waspada.
- **Gunung api**: dasar level III=45 / IV=70 + bonus jarak (≤10 km +20,
  ≤25 km +12, ≤50 km +5), berkurang 0,3/km di luar 50 km.
- **Titik panas FIRMS**: dasar jarak (≤2 km 75, ≤5 km 65, ≤10 km 55,
  ≤25 km 40) + keyakinan tinggi +10, umur deteksi ≤3 jam +5 dan
  12–24 jam −10; >24 jam atau keyakinan rendah tidak memicu.
- **Cuaca ekstrem**: hujan ≥30 mm/jam 75, ≥20 mm/jam 65, ≥10 mm/jam 50,
  ≥5 mm/jam 35; prakiraan BMKG hujan sangat lebat 65 / hujan petir 55 /
  hujan lebat 50; sinyal terkuat dipakai.
- **Alarm push darurat** yang masuk ke perangkat ini: skor 90.

Aturan anti-berisik dan kejujuran:

- Satu kejadian satu identitas stabil. Menandai **Saya Aman** untuk
  kejadian itu menyembunyikan panel/banner-nya dan diingat di perangkat;
  tampil lagi hanya bila ada bahaya baru atau eskalasi nyata (skor naik
  ≥10 poin / naik tingkat). **Butuh Bantuan** tidak menghilangkan akses
  darurat. Histeresis mencegah tampilan berkedip di sekitar ambang.
- Bila beberapa bahaya bersamaan, skor tertinggi tampil utama dan
  bahaya lain diringkas.
- **Data basi** (sumber gagal, menampilkan cache lama) tidak memicu
  panel merah: skor dibatasi maksimal waspada dan dilabeli data terakhir
  tersimpan. Data kosong tidak pernah diklaim aman; status sumber tetap
  terlihat di panel status sumber. MMI/jarak selalu berlabel perkiraan.
- Layar Mode Darurat satu layar: apa yang terjadi (sumber resmi), jarak,
  skor ancaman, langkah tindakan, fasilitas terdekat, telepon 112, dan
  tombol bagikan lokasi WhatsApp (teks ditinjau Anda dulu).
- **Status Saya Aman / Butuh Bantuan offline**: tersimpan dulu di
  perangkat, tersinkron saat online, hanya ditandai terkirim setelah
  server mengonfirmasi. Koordinat terkirim dibulatkan ±100 m dengan id
  perangkat anonim, hanya bila Anda menekan tombol status.
- **Hitungan orang sekitar**: panel/layar status menampilkan berapa
  pengguna GeoSiaga dalam radius 50 km (24 jam terakhir) yang terakhir
  menandai Aman / Butuh Bantuan. Hanya angka agregat — tanpa nama,
  koordinat, atau id perangkat — dan dilabeli jujur sebagai hitungan
  pengguna GeoSiaga yang menandai status, bukan sensus resmi. Angka 0
  ditampilkan apa adanya.
- Tanpa bahaya dekat, yang selalu tersedia hanya tautan kecil
  **Status keselamatan** di beranda untuk membuka status, riwayat, dan
  hitungan orang sekitar.

### Keandalan & kepercayaan

- **Panel status sumber data**: kesehatan BMKG, Open-Meteo, NASA FIRMS, dan
  PVMBG/MAGMA dari pemeriksaan server, termasuk riwayat hasil terakhir dan
  penanda basi/gagal berulang.
- **Pemantauan watcher**: heartbeat siklus pemantau peringatan; kegagalan
  berulang dicatat sebagai log terstruktur dan dapat diteruskan ke webhook
  admin opsional.
- **Cadangan harian data push** di volume server dengan retensi terbatas,
  termasuk cadangan sekali-jalan sebelum migrasi format data.
- **Rate limiting** per IP pada endpoint publik.
- **Aksesibilitas**: modal dengan focus trap dan tombol Escape, kontras AA,
  target sentuh 44px, dukungan `prefers-reduced-motion`.
- **PWA offline**: service worker melakukan precache shell aplikasi dan panduan
  darurat; data API tidak pernah disajikan dari cache seolah-olah segar.

## Prinsip Kepercayaan Data

GeoSiaga dibangun di atas aturan sederhana: **lebih baik mengaku tidak tahu
daripada menampilkan angka yang salah.**

1. **Sumber dan waktu selalu tampil** pada kartu penting.
2. **Data basi ditandai basi.** Cache lama hanya ditampilkan dengan label
   kedaluwarsa yang jelas.
3. **Tidak ada data contoh yang menyamar sebagai data live.** Bila sumber gagal,
   kartu menampilkan keadaan "tidak tersedia", bukan nilai aman karangan.
4. **Ketiadaan data bukan berarti aman.** Potensi tsunami yang belum diketahui
   ditampilkan sebagai "belum diketahui", bukan "tidak berpotensi tsunami".
5. **Perkiraan dilabeli perkiraan** (mis. MMI), dibedakan dari data resmi.
6. **Anti-false-alarm**: gempa lama tidak disiarkan sebagai peringatan baru,
   kejadian yang sama tidak dikirim dua kali (dedup), ada cooldown per jenis
   peringatan, dan radius dampak mengikuti magnitudo.
7. **Revisi resmi dihormati**: bila BMKG memperbarui potensi tsunami atau
   magnitudo naik signifikan, pembaruan dikirim sekali dengan label
   "Pembaruan BMKG".

## Sumber Data

| Penyedia | Data yang dipakai | Kunci API | Catatan |
| --- | --- | --- | --- |
| [BMKG](https://data.bmkg.go.id) | Gempa terbaru/dirasakan/signifikan, potensi tsunami, shakemap | Tidak perlu | Umpan terbuka TEWS (`autogempa.json`, `gempaterkini.json`, `gempadirasakan.json`) |
| [BMKG prakiraan cuaca](https://api.bmkg.go.id/publik/prakiraan-cuaca) | Pembanding resmi suhu/kondisi per kelurahan/desa di kartu cuaca (slot 3-jam, kode wilayah adm4) | Tidak perlu | Di-cache 30 menit di server; bila kelurahan belum terpetakan, ditampilkan tidak tersedia |
| [PVMBG / MAGMA Indonesia](https://magma.esdm.go.id) | Tingkat aktivitas gunung api | Tidak perlu | Diambil lewat proxy server; kegagalan ditampilkan jujur |
| [NASA FIRMS](https://firms.modaps.eosdis.nasa.gov) | Titik panas karhutla satelit (deteksi 3 hari terakhir) | **Perlu** `FIRMS_MAP_KEY` (gratis) | Tanpa kunci, fitur titik panas tampil "tidak tersedia" |
| [Open-Meteo](https://open-meteo.com) | Cuaca, prakiraan hujan, UV, kualitas udara (US AQI/PM2.5, bukan ISPU) | Tidak perlu | Mengikuti zona waktu lokasi |
| [USGS](https://earthquake.usgs.gov) & [EMSC](https://www.seismicportal.eu) | Data gempa pembanding | Tidak perlu | Dilabeli sumbernya, bukan pengganti BMKG |
| [OpenStreetMap / Overpass](https://www.openstreetmap.org) | Peta dasar & fasilitas terdekat | Tidak perlu | Layanan publik dapat penuh/timeout; ada cermin cadangan dan cache |
| [Leaflet](https://leafletjs.com) | Pustaka peta interaktif | — | Ubin peta dari OpenStreetMap |

Data dari penyedia di atas tetap milik penyedianya dan tunduk pada ketentuan
masing-masing. GeoSiaga hanya menampilkan dan menafsirkannya untuk lokasi Anda.

## Arsitektur

GeoSiaga adalah satu aplikasi Node.js mandiri: server yang sama menyajikan
frontend hasil build, menjalankan API, dan memantau sumber bencana untuk
notifikasi push. Tidak membutuhkan database — data langganan push disimpan
sebagai berkas JSON di folder `data/` (dipasangi volume saat deployment).

```mermaid
flowchart TD
    subgraph Klien["Perangkat pengguna (PWA)"]
        UI["React + Vite<br/>dasbor, peta Leaflet, grafik"]
        SW["Service Worker<br/>precache offline + push"]
        LS["localStorage<br/>preferensi, favorit, tas siaga,<br/>kontak keluarga, tren Eco-Health"]
    end

    subgraph Server["Server Node.js (server.mjs)"]
        API["API proxy & publik<br/>/api/hotspots, /api/volcanoes,<br/>/api/facilities, /api/widget, /api/badge"]
        PUSH["Watcher push (server/push.mjs)<br/>cek berkala, anti-false-alarm,<br/>kesehatan sumber, cadangan harian"]
        DATA[("data/<br/>push-subscribers.json<br/>push-state.json, backups/")]
    end

    subgraph Sumber["Sumber data eksternal"]
        BMKG["BMKG<br/>gempa & tsunami"]
        MAGMA["PVMBG / MAGMA<br/>gunung api"]
        FIRMS["NASA FIRMS<br/>titik panas"]
        OM["Open-Meteo<br/>cuaca & udara"]
        OSM["OpenStreetMap / Overpass<br/>fasilitas terdekat"]
    end

    UI -->|"HTTPS"| API
    UI --> SW
    UI --> LS
    API --> MAGMA
    API --> FIRMS
    API --> OSM
    UI -->|"langsung dari klien"| BMKG
    UI -->|"langsung dari klien"| OM
    PUSH -->|"pantau berkala"| BMKG
    PUSH --> OM
    PUSH --> FIRMS
    PUSH --> MAGMA
    PUSH --> DATA
    PUSH -->|"Web Push (VAPID)"| SW
```

Catatan arsitektur:

- **Frontend**: React 19 + Vite, PWA dengan service worker tulisan tangan
  (`public/sw.js`) dan manifest; peta dan grafik di-lazy-load agar muatan awal
  ringan.
- **Server**: Node.js 22 tanpa framework web; handler API memakai standar Web
  `Request`/`Response` yang sama dengan fungsi serverless di folder `api/`.
- **Watcher push** berjalan di proses server yang sama, memeriksa sumber data
  tiap beberapa menit (default 5 menit), menerapkan aturan anti-false-alarm di
  `server/pushRules.mjs`, dan mencatat kesehatan tiap sumber.
- **Penyimpanan berkas** aman untuk satu instance server (mutex + tulis atomik).
  Menjalankan banyak instance yang berbagi berkas yang sama membutuhkan
  database — di luar cakupan saat ini.

## Menjalankan Secara Lokal

Prasyarat: **Node.js 22** (sesuai `Dockerfile`) dan npm.

```bash
git clone https://github.com/arifrenggy/GeoSiaga.git
cd GeoSiaga
npm install

# Pengembangan frontend (Vite dev server)
npm run dev

# Produksi lokal: build lalu jalankan server Node
npm run build
npm start          # http://localhost:3000

# Atau sekaligus
npm run start:prod

# Pengujian
npm test
```

Tanpa konfigurasi apa pun aplikasi tetap berjalan: data BMKG, Open-Meteo, dan
gunung api tampil; titik panas FIRMS dan notifikasi push tampil sebagai belum
aktif sampai kuncinya diisi. Salin `.env.example` menjadi `.env` untuk
mengaktifkannya:

```bash
cp .env.example .env
# isi FIRMS_MAP_KEY dan kunci VAPID (npx web-push generate-vapid-keys)
```

## Variabel Lingkungan

Semua variabel bersifat opsional kecuali yang ditandai perlu untuk fitur
tertentu. Jangan pernah meng-commit nilai rahasia ke repositori.

| Variabel | Perlu untuk | Default | Keterangan |
| --- | --- | --- | --- |
| `PORT` | Server | `3000` | Port HTTP server |
| `FIRMS_MAP_KEY` | Titik panas karhutla | — | Kunci gratis dari NASA FIRMS |
| `HOTSPOT_DAYS` | Titik panas | `3` | Rentang hari titik panas (1–5) |
| `VAPID_PUBLIC_KEY` | Notifikasi push | — | Pasangan kunci VAPID (`npx web-push generate-vapid-keys`) |
| `VAPID_PRIVATE_KEY` | Notifikasi push | — | Rahasia; hanya di server |
| `VAPID_SUBJECT` | Notifikasi push | `mailto:admin@geosiaga.id` | Kontak pemilik aplikasi untuk layanan push |
| `PUSH_SIM_KEY` | Uji/simulasi admin | — | Tanpa kunci ini endpoint uji/simulasi admin dimatikan; permintaan wajib membawa header `x-sim-key` |
| `PUSH_CHECK_INTERVAL_MIN` | Watcher | `5` | Interval pemeriksaan sumber (menit) |
| `PUSH_DAILY_HOUR` | Laporan harian | `7` | Jam laporan harian menurut zona kota penerima |
| `PUSH_STATUS_MODE` | Laporan berkala | `daily` | `daily` (jam tetap) atau `random` (interval acak) |
| `PUSH_FIRST_STATUS_MIN` | Mode random | `3` | Laporan pertama setelah server menyala (menit) |
| `PUSH_STATUS_MIN_MIN` / `PUSH_STATUS_MAX_MIN` | Mode random | `45` / `240` | Rentang interval laporan acak (menit) |
| `PUSH_REPORT_EVERY_MIN` | Laporan gabungan | `60` | Interval laporan gabungan mode random; `0` mematikan |
| `PUSH_TEST_ALARM` | Uji alarm | — | `1` mengirim uji alarm sekali saat server mulai; matikan setelah uji |
| `PUSH_ALARM_REPEAT` | Alarm darurat | `4` | Berapa kali alarm urgent dibunyikan ulang; `0` mematikan |
| `PUSH_ALARM_REPEAT_SEC` | Alarm darurat | `40` | Jarak antar bunyi ulang (detik) |
| `PUSH_RAIN_PROB` | Notif bakal hujan | `60` | Ambang peluang hujan (%) |
| `PUSH_AIR_BAD` | Notif udara | `60` | US AQI mulai dianggap tidak sehat |
| `PUSH_PERUBAHAN` | Notif perubahan | `on` | `off` mematikan notifikasi perubahan status |
| `PUSH_PERUBAHAN_COOLDOWN_MIN` | Notif perubahan | `5` | Cooldown antar notifikasi perubahan (menit) |
| `PUSH_PERUBAHAN_CAP_HARIAN` | Notif perubahan | `40` | Batas notifikasi perubahan per hari |
| `PUSH_BACKUP_RETENTION` | Cadangan data | `7` | Jumlah cadangan harian data push yang disimpan |
| `ADMIN_WEBHOOK_URL` | Pemantauan | — | Opsional, tanpa default: POST JSON saat sumber gagal berulang/pulih |
| `ADMIN_WEBHOOK_COOLDOWN_MIN` | Pemantauan | `60` | Cooldown anti-spam webhook per kejadian (menit) |
| `OVERPASS_API_URL` | Fasilitas terdekat | instance publik + cermin | Harus HTTPS; bila diisi, hanya endpoint ini yang dipakai |
| `TRUST_PROXY` | Rate limiting | percaya proxy | Set `0` bila server diakses langsung tanpa proxy tepercaya |
| `VITE_CARTO_API_KEY` | — | — | Tercantum di `.env.example` lama; saat ini tidak dibaca kode |

## Endpoint API

Semua endpoint dilayani server Node yang sama dan dibatasi rate limit per IP.
Endpoint bertanda 🔒 membutuhkan header `x-sim-key` yang cocok dengan
`PUSH_SIM_KEY`.

| Metode | Endpoint | Keterangan |
| --- | --- | --- |
| GET | `/api/hotspots` | Titik panas NASA FIRMS, deteksi 3 hari terakhir (butuh `FIRMS_MAP_KEY` di server) |
| GET | `/api/volcanoes` | Tingkat aktivitas gunung api PVMBG/MAGMA |
| GET | `/api/facilities?lat=…&lon=…` | Fasilitas terdekat dari OpenStreetMap/Overpass untuk koordinat di Indonesia |
| GET | `/api/widget?lat=…&lon=…&city=…` | Data ringkas widget/embed; `lat`/`lon` wajib (tanpa itu 400, tidak diganti Jakarta), `city` opsional (tanpa itu `city: null`), field `aqiStandard: "US AQI"` |
| GET | `/api/badge?city=…` | Badge SVG ringkas |
| GET | `/api/push/public-key` | Kunci publik VAPID untuk berlangganan push |
| POST | `/api/push/subscribe` | Daftar/perbarui langganan (kota, lokasi favorit, preferensi) |
| POST | `/api/push/unsubscribe` | Berhenti berlangganan |
| POST | `/api/push/history` | Riwayat peringatan milik endpoint pemanggil |
| POST | `/api/push/subscription-health` | Kesehatan langganan milik endpoint pemanggil |
| POST | `/api/push/self-test` | Uji alarm hanya ke perangkat pemanggil yang terdaftar |
| GET | `/api/push/status` | Status watcher, kesehatan sumber data, dan jumlah langganan |
| POST | `/api/push/test` 🔒 | Uji alarm admin ke semua pelanggan |
| POST | `/api/push/simulasi` 🔒 | Simulasi darurat berlabel SIMULASI ke semua pelanggan |
| POST | `/api/safety-status` | Sinkronisasi status Saya Aman / Butuh Bantuan per perangkat anonim (idempoten) |
| GET | `/api/safety-status/summary?lat=…&lon=…&radiusKm=50&hours=24` | Agregat anonim hitungan Aman / Butuh Bantuan (status terakhir tiap perangkat dalam jendela; tanpa koordinat = nasional; hanya angka, tanpa data pribadi) |

`api/og.jsx` (gambar Open Graph dinamis) hanya tersedia pada deployment Vercel
dan tidak dilayani server mandiri.

## Notifikasi Push & Alarm Darurat

Watcher memeriksa sumber data secara berkala (default tiap 5 menit) dan hanya
mengirim peringatan yang relevan untuk lokasi tiap pelanggan:

| Jenis | Pemicu utama |
| --- | --- |
| Gempa | Gempa BMKG M ≥ 5,0 dalam radius dampak menurut magnitudo (150–800 km), kejadian segar (< 6 jam), belum pernah dikirim |
| Tsunami | BMKG menyatakan potensi tsunami — disiarkan ke semua pelanggan |
| Hujan lebat | Prakiraan hujan maksimum ≥ 10 mm/jam dalam 6 jam ke depan (Open-Meteo) |
| Karhutla | ≥ 3 titik api berkeyakinan tinggi dalam radius 50 km (NASA FIRMS) |
| Kualitas udara | US AQI melampaui ambang tidak sehat (default 60) |
| Gunung api | Perubahan tingkat aktivitas gunung api terdekat |
| Laporan berkala | Ringkasan harian/berkala menurut zona waktu kota penerima |
| Perubahan penting | Perubahan status penting lain di wilayah pelanggan, dengan cooldown dan batas harian |

Aturan mainnya:

- Preferensi jenis dan jam tenang tiap pelanggan selalu dihormati; peringatan
  urgent (tsunami, gempa M ≥ 6) menembus jam tenang, tetapi jenis yang
  dimatikan pengguna tidak pernah dikirim.
- Alarm urgent berbunyi berulang (default 4 kali tiap 40 detik) sampai
  dihentikan dari notifikasi/aplikasi.
- Simulasi dan uji admin selalu berlabel jelas dan tidak dicatat sebagai
  peringatan nyata di riwayat.
- Di iPhone/iPad, Web Push hanya bekerja setelah GeoSiaga **ditambahkan ke
  Layar Utama** (PWA terpasang) dan izin notifikasi diberikan dari sana.
- Pengiriman push bergantung pada layanan push peramban dan koneksi perangkat;
  GeoSiaga tidak dapat menjamin notifikasi selalu tiba tepat waktu. Untuk
  peringatan resmi, ikuti BMKG dan BPBD setempat.

## Privasi & Data Lokal

- **Tanpa akun.** GeoSiaga tidak meminta nama, email, atau kata sandi.
- **Lokasi perangkat bersifat opt-in.** Pencarian dilakukan bertahap: posisi
  tersimpan perangkat, GPS presisi, lalu lokasi perkiraan jaringan/Wi-Fi.
  Akurasi, sumber, dan waktu posisi ditampilkan apa adanya, termasuk bila
  titik berasal dari cache. Koordinat tersimpan di perangkat Anda dan hanya
  dikirim ke server bila Anda secara eksplisit menjadikannya lokasi
  notifikasi/favorit. Koordinat di luar Indonesia ditolak untuk notifikasi.
- **Data perangkat** (preferensi notifikasi, lokasi favorit, checklist tas
  siaga, kontak keluarga, tren Eco-Health) tersimpan di `localStorage`
  peramban Anda dan tidak dikirim ke server, kecuali lokasi/preferensi yang
  memang diperlukan untuk mengirim notifikasi.
- **Data server** berupa langganan push (endpoint perangkat, kunci push
  peramban, kota/lokasi pilihan, preferensi, riwayat peringatan perangkat
  itu) dan status aman yang Anda kirim sendiri lewat tombol status: id
  perangkat anonim, jenis status, waktu, label wilayah, dan titik lokasi
  yang dibulatkan ±100 m. Hitungan orang sekitar yang dibaca publik
  hanya berupa angka agregat anonim. Riwayat dan
  kesehatan langganan hanya dapat dibaca oleh endpoint pemiliknya.
- **Fasilitas terdekat**: koordinat dibulatkan ±100 m di klien dan server
  sebelum diteruskan ke OpenStreetMap/Overpass.
- Berhenti berlangganan menghapus langganan Anda dari server.

## Pengujian

```bash
npm test
```

Suite pengujian memakai test runner bawaan Node (`node --test`) dan saat ini
berisi **198 pengujian** yang mencakup aturan anti-false-alarm, migrasi dan
validasi langganan, preferensi/jam tenang, kesehatan sumber dan cadangan,
perkiraan MMI, GPS dan privasi lokasi, kesiapsiagaan keluarga, fasilitas
terdekat (termasuk cermin Overpass), skor ancaman Mode Darurat (tiga tingkat, data basi, eskalasi), status
aman offline, agregat hitungan aman/butuh bantuan, serta kejujuran data basi. Seluruhnya harus
lolos sebelum perubahan digabungkan ke `main`.

## Deployment

Deployment resmi berjalan di **Railway** dan terhubung ke repositori ini:
setiap push ke branch `main` memicu build dan deploy otomatis.

- Build memakai `Dockerfile` (Node 22): `npm ci`, `npm run build`, lalu
  `node server.mjs` (lihat juga `railway.json`).
- Folder `/app/data` dipasangi **volume persisten** agar langganan push tidak
  hilang saat deploy ulang; cadangan harian ditulis ke `data/backups/`.
- Variabel rahasia (`FIRMS_MAP_KEY`, kunci VAPID, `PUSH_SIM_KEY`) diatur di
  dashboard Railway, tidak pernah di repositori.
- Healthcheck Railway memakai `GET /`.

Menjalankan di tempat lain (VPS, Render, Docker) pada dasarnya sama: build
frontend, jalankan `node server.mjs`, pasang volume persisten untuk `data/`,
dan isi variabel lingkungan yang dibutuhkan. Satu instance server adalah
konfigurasi yang didukung untuk penyimpanan berkas saat ini.

## Struktur Proyek

```text
GeoSiaga/
├── api/                  # Handler API (hotspots, volcanoes, facilities,
│                         #   widget, badge, og khusus Vercel)
├── public/               # Service worker, manifest PWA, ikon, robots.txt,
│                         #   sitemap.xml
├── server/               # Logika server: push & watcher, aturan peringatan,
│                         #   kesehatan sumber, cadangan, rate limiting
├── server.mjs            # Server Node mandiri (statis + API + watcher)
├── src/
│   ├── components/       # Kartu data, modal, peta, grafik, embed
│   ├── hooks/            # Hook React (geolokasi, mode gelap, aksesibilitas)
│   ├── services/         # Klien sumber data (BMKG, cuaca, udara, gunung)
│   └── utils/            # Logika murni teruji (MMI, preferensi, tas siaga, …)
├── tests/                # Pengujian Node test runner
├── data/                 # Data runtime server (langganan push; volume)
├── index.html            # Shell PWA + meta SEO/Open Graph/JSON-LD
├── vite.config.js        # Build Vite + precache service worker
├── Dockerfile            # Image produksi Node 22
└── railway.json          # Konfigurasi deploy Railway
```

## Kontribusi

Kontribusi dipersilakan, terutama yang memperkuat kepercayaan data dan
keandalan peringatan:

1. Fork repositori dan buat branch dari `main`.
2. Jaga prinsip [kepercayaan data](#prinsip-kepercayaan-data): jangan tampilkan
   data contoh/basi sebagai data live, selalu cantumkan sumber dan waktu.
3. Tambahkan atau perbarui pengujian untuk logika baru; pastikan `npm test`
   dan `npm run build` lolos.
4. Jelaskan perubahan dan cara memverifikasinya pada pull request.

Untuk laporan bug yang berkaitan dengan peringatan yang salah/tidak terkirim,
sertakan waktu kejadian, kota/lokasi pilihan, dan tangkapan layar bila ada —
tanpa membagikan endpoint push atau kunci apa pun.

## Penafian Keselamatan

GeoSiaga adalah alat bantu informasi publik dan **bukan pengganti peringatan
resmi** dari BMKG, PVMBG, BNPB/BPBD, atau otoritas setempat. Data dapat
terlambat, tidak lengkap, atau tidak tersedia karena gangguan sumber data,
jaringan, atau perangkat. Perkiraan yang ditampilkan aplikasi (mis. intensitas
guncangan) bukan data resmi dan tidak boleh menjadi satu-satunya dasar
keputusan keselamatan.

Dalam keadaan darurat, hubungi **112** dan ikuti arahan otoritas setempat.
Bila merasakan guncangan kuat atau tanda alam tsunami (air laut surut tiba-tiba,
suara gemuruh), segera menjauh ke tempat tinggi tanpa menunggu notifikasi apa
pun.

## Lisensi

[MIT](LICENSE) © 2026 GeoSiaga Contributors.

Data bencana dan lingkungan yang ditampilkan berasal dari BMKG, PVMBG/MAGMA,
NASA FIRMS, Open-Meteo, USGS, EMSC, dan OpenStreetMap, dan tetap tunduk pada
ketentuan serta atribusi masing-masing penyedia.
