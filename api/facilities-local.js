/**
 * Paket data fasilitas lokal wilayah uji Waingapu, Sumba Timur.
 *
 * Diambil dari OpenStreetMap via Overpass API (cermin
 * overpass.openstreetmap.fr) pada 2026-12-16, radius 15 km dari titik
 * Waingapu/Matawai (-9.655, 120.263), lisensi ODbL 1.0.
 *
 * Paket ini HANYA fallback berlabel jelas saat semua cermin Overpass
 * gagal dan tidak ada cache server: respons menandai source paket lokal
 * beserta tanggal ambilnya, tidak pernah menyamar sebagai data live.
 * Tujuannya demo/uji wilayah Waingapu tidak bergantung layanan publik.
 */
export const LOCAL_FACILITY_PACKS = [{
  "id": "waingapu",
  "label": "Waingapu, Sumba Timur",
  "center": {
    "lat": -9.655,
    "lon": 120.263
  },
  "coverageRadiusM": 5000,
  "dataRadiusM": 15000,
  "fetchedAt": "2026-12-16T11:00:56.000Z",
  "source": "OpenStreetMap (paket lokal GeoSiaga, diambil via Overpass API)",
  "license": "ODbL 1.0 — © kontributor OpenStreetMap",
  "elements": [
    {
      "type": "node",
      "id": 1689774293,
      "tags": {
        "amenity": "police"
      },
      "lat": -9.6562616,
      "lon": 120.2710696
    },
    {
      "type": "node",
      "id": 2172833158,
      "tags": {
        "amenity": "hospital",
        "name": "Pustu Maradamundi"
      },
      "lat": -9.7802957,
      "lon": 120.2649379
    },
    {
      "type": "node",
      "id": 2172833159,
      "tags": {
        "amenity": "hospital",
        "name": "Pustu"
      },
      "lat": -9.7743564,
      "lon": 120.246044
    },
    {
      "type": "node",
      "id": 2605777982,
      "tags": {
        "amenity": "police",
        "name": "POS BRIGADE MOBIL"
      },
      "lat": -9.679147,
      "lon": 120.2091522
    },
    {
      "type": "node",
      "id": 2997593818,
      "tags": {
        "amenity": "hospital",
        "healthcare": "hospital",
        "name": "Puskesmas Waingapu"
      },
      "lat": -9.6492248,
      "lon": 120.2628639
    },
    {
      "type": "way",
      "id": 171485742,
      "tags": {
        "amenity": "police",
        "building": "yes",
        "building:roof": "tin",
        "building:structure": "reinforced_masonry",
        "building:use": "BRIMOB (government office)",
        "building:walls": "brick"
      },
      "center": {
        "lat": -9.6798329,
        "lon": 120.2088498
      }
    },
    {
      "type": "way",
      "id": 171485745,
      "tags": {
        "amenity": "police",
        "building": "yes",
        "building:roof": "tin",
        "building:structure": "reinforced_masonry",
        "building:use": "BRIMOB (government office)",
        "building:walls": "brick"
      },
      "center": {
        "lat": -9.6788932,
        "lon": 120.2099817
      }
    },
    {
      "type": "way",
      "id": 179414563,
      "tags": {
        "amenity": "police",
        "building": "yes"
      },
      "center": {
        "lat": -9.6801041,
        "lon": 120.2088966
      }
    },
    {
      "type": "way",
      "id": 179414565,
      "tags": {
        "amenity": "police",
        "building": "yes"
      },
      "center": {
        "lat": -9.6800302,
        "lon": 120.2089973
      }
    },
    {
      "type": "way",
      "id": 189632850,
      "tags": {
        "addr:city": "Waingapu",
        "addr:country": "ID",
        "addr:district": "Kabupaten Sumba Timur",
        "addr:housenumber": "54",
        "addr:province": "Provinsi Nusa Tenggara Timur",
        "addr:street": "Jalan Adam Malik",
        "addr:subdistrict": "Kecamatan Kota Waingapu",
        "addr:suburb": "Kelurahan Kambajawa",
        "amenity": "hospital",
        "emergency": "yes",
        "healthcare": "hospital",
        "name": "RSUD Umbu Rara Meha",
        "phone": "+62 387 61302"
      },
      "center": {
        "lat": -9.6662996,
        "lon": 120.2463564
      }
    },
    {
      "type": "way",
      "id": 190617690,
      "tags": {
        "amenity": "police",
        "building": "roof",
        "name": "Pos Polisi Lalulintas"
      },
      "center": {
        "lat": -9.651967,
        "lon": 120.2651984
      }
    },
    {
      "type": "way",
      "id": 192081488,
      "tags": {
        "admin_level": "5",
        "amenity": "police",
        "building": "yes",
        "name": "POLRES SUMBA TIMUR"
      },
      "center": {
        "lat": -9.6556141,
        "lon": 120.2711464
      }
    }
  ]
}];
