import { useState, useEffect, useCallback, useRef } from 'react';
import { getCurrentPosition, reverseGeocode } from '../utils/geo';
import { INDONESIA_CITIES } from '../utils/cities';
import {
  applyClearGpsLocation,
  applyGpsLocation,
  applySelectCity,
  applyUseGpsForNotifications,
  clearGpsLocation as clearStoredGpsLocation,
  gpsErrorMessage,
  gpsPositionSummary,
  loadGpsLocation,
  loadNotificationCity,
  resolveInitialLocations,
  saveGpsLocation,
  saveNotificationCity
} from '../utils/gpsLocation.js';

const STORAGE_KEY = 'geosiaga_saved_city';

// Default canonical city for first-time access
export const DEFAULT_CITY = {
  name: 'Jakarta Pusat',
  province: 'DKI Jakarta',
  lat: -6.1805,
  lon: 106.8284,
  isGps: false
};

function readSavedCity() {
  if (typeof window === 'undefined') return null;
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return saved ? JSON.parse(saved) : null;
  } catch (err) {
    console.warn('Gagal membaca cache lokasi:', err);
    return null;
  }
}

/**
 * Lokasi pengguna dengan pemisahan privasi batch 4:
 * - `location`: lokasi yang ditampilkan (kota terpilih atau GPS).
 * - `notificationCity`: lokasi yang dikirim ke server notifikasi.
 *   GPS aktif TIDAK mengubahnya; hanya pilihan kota eksplisit atau
 *   tombol eksplisit "jadikan GPS lokasi notifikasi" yang mengubah.
 * - `gpsLocation`: koordinat GPS presisi tersimpan lokal, bisa dihapus.
 */
export function useGeolocation() {
  const [state, setState] = useState(() =>
    resolveInitialLocations({
      savedCity: readSavedCity(),
      gpsLocation: loadGpsLocation(),
      notificationCity: loadNotificationCity(),
      defaultCity: DEFAULT_CITY
    })
  );
  const [gpsLoading, setGpsLoading] = useState(false);
  const [gpsStatus, setGpsStatus] = useState(null);
  const [gpsError, setGpsError] = useState(null);
  const gpsRequestRef = useRef(null);

  const { location, gpsLocation, notificationCity } = state;

  // Lokasi tampilan persisten seperti sebelumnya; lokasi notifikasi
  // disimpan terpisah agar GPS tidak ikut terkirim ke server push.
  useEffect(() => {
    if (typeof window === 'undefined' || !location) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(location));
    } catch (err) {
      console.warn('Gagal menyimpan cache lokasi:', err);
    }
  }, [location]);

  useEffect(() => {
    if (notificationCity) saveNotificationCity(notificationCity);
  }, [notificationCity]);

  /**
   * Minta lokasi perangkat secara bertahap (cache -> GPS presisi ->
   * jaringan/Wi-Fi). HANYA dipanggil setelah pengguna membaca penjelasan
   * privasi dan menekan tombol konfirmasi (opt-in).
   * Gagal/ditolak/timeout -> gpsError jujur, lokasi tidak berubah.
   * Permintaan kedua saat pencarian berjalan memakai janji yang sama,
   * agar tidak ada permintaan geolocation yang saling mengganggu.
   */
  const requestGpsLocation = useCallback(() => {
    if (gpsRequestRef.current) return gpsRequestRef.current;

    const request = (async () => {
      setGpsLoading(true);
      setGpsError(null);
      setGpsStatus('Menyiapkan pencarian lokasi…');
      try {
        const coords = await getCurrentPosition({
          onStatus: ({ message }) => setGpsStatus(message)
        });

        // Kota terdekat sebagai label cadangan bila nama tempat gagal dimuat.
        let closestCity = INDONESIA_CITIES[0];
        let minDistance = Infinity;
        INDONESIA_CITIES.forEach((city) => {
          const dLat = city.lat - coords.latitude;
          const dLon = city.lon - coords.longitude;
          const dist = Math.sqrt(dLat * dLat + dLon * dLon);
          if (dist < minDistance) {
            minDistance = dist;
            closestCity = city;
          }
        });

        setGpsStatus('Lokasi ditemukan. Mencari nama kelurahan/desa dan wilayahnya…');

        // Nama kampung/desa asli via OpenStreetMap; kalau tak tersedia
        // (jaringan buruk), jatuh ke label kota terdekat. Pengiriman
        // koordinat ke OpenStreetMap/Open-Meteo dijelaskan di modal
        // privasi sebelum izin diminta.
        const place = await reverseGeocode(coords.latitude, coords.longitude);
        const gps = saveGpsLocation({
          name: place ? place.name : `${closestCity.name} (GPS)`,
          province: place ? place.province : closestCity.province,
          district: place ? place.district : '',
          regency: place ? place.regency : '',
          detail: place ? place.detail : '',
          lat: coords.latitude,
          lon: coords.longitude,
          accuracy: coords.accuracy,
          savedAt: new Date().toISOString(),
          positionAt: coords.positionAt,
          positionSource: coords.sourceLabel,
          isCached: coords.isCached,
          isGps: true
        });
        setState((prev) => applyGpsLocation(prev, gps));
        const summary = gpsPositionSummary(gps);
        const message = `Lokasi ditemukan: ${gps.detail || gps.name}${summary ? ` (${summary})` : ''}.`;
        setGpsStatus(message);
        return { ok: true, gpsLocation: gps, message };
      } catch (err) {
        console.warn('GPS location request failed:', err);
        const message = gpsErrorMessage(err);
        setGpsError(message);
        setGpsStatus(null);
        return { ok: false, message };
      } finally {
        setGpsLoading(false);
        gpsRequestRef.current = null;
      }
    })();

    gpsRequestRef.current = request;
    return request;
  }, []);

  const selectCity = useCallback((city) => {
    setGpsError(null);
    setGpsStatus(null);
    setState((prev) => applySelectCity(prev, city));
  }, []);

  /** Tindakan eksplisit: GPS tersimpan menjadi lokasi notifikasi. */
  const useGpsForNotifications = useCallback(() => {
    const result = applyUseGpsForNotifications(state);
    if (result.ok) setState(result);
    return result;
  }, [state]);

  /** Hapus GPS tersimpan dari perangkat ini. */
  const clearGpsLocation = useCallback(() => {
    clearStoredGpsLocation();
    const result = applyClearGpsLocation(state);
    setState(result);
    setGpsError(null);
    setGpsStatus(null);
    return result;
  }, [state]);

  return {
    location,
    notificationCity,
    gpsLocation,
    selectCity,
    requestGpsLocation,
    useGpsForNotifications,
    clearGpsLocation,
    gpsLoading,
    loading: gpsLoading,
    gpsStatus,
    gpsError,
    error: gpsError
  };
}
