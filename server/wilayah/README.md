# Data kode wilayah adm4

`wilayah-adm4.json.gz` adalah indeks ringkas pemetaan
`kecamatan|kabupaten/kota -> [kode adm3, {kelurahan/desa: akhiran adm4}]`
yang dipakai endpoint `/api/bmkg-weather` untuk menentukan kode wilayah
Kemendagri tingkat IV (adm4) sebelum memanggil API publik prakiraan
cuaca BMKG.

Sumber data: repositori `cahyadsn/wilayah`, file `db/wilayah.sql`,
commit `bf8ba419c1e10ddc5fa0c1a8d704de76a875f336`, mengikuti
Kepmendagri No 300.2.2-2138 Tahun 2025.

Lisensi data: MIT License, Copyright (c) 2017-2025 Cahya DSN.
Teks lisensi MIT berlaku untuk data turunan ini; atribusi di atas
wajib dipertahankan.

Prakiraan cuaca sendiri berasal dari BMKG
(https://api.bmkg.go.id/publik/prakiraan-cuaca) dan ditampilkan
dengan atribusi sumber BMKG di aplikasi.
