import React, { useState, useEffect, useRef, lazy, Suspense } from 'react';
import { Header } from './components/common/Header';
import { EcoHealthCard } from './components/cards/EcoHealthCard';
import { AqiCard } from './components/cards/AqiCard';
import { WeatherCard } from './components/cards/WeatherCard';
import { EarthquakeCard } from './components/cards/EarthquakeCard';
import { UvCard } from './components/cards/UvCard';
import { VolcanoCard } from './components/cards/VolcanoCard';
import { KarhutlaCard } from './components/cards/KarhutlaCard';
import { fetchKarhutlaData } from './services/karhutla';
import { refreshVolcanoStatuses, getVolcanoMeta, getNearbyVolcanoes } from './services/volcano';
import { Footer } from './components/common/Footer';
import { WidgetEmbedView } from './components/embed/WidgetEmbedView';
import { INDONESIA_CITIES } from './utils/cities';
import { apiCache } from './utils/apiCache';
import { useGeolocation } from './hooks/useGeolocation';
import { useDarkMode } from './hooks/useDarkMode';
import { triggerHaptic } from './utils/haptics';
import { registerDisasterPush } from './utils/push';
import {
  isQuietHoursActive,
  loadFavoriteLocations,
  loadNotificationPreferences,
  normalizeFavoriteLocations,
  normalizeNotificationPreferences,
  pushRegistrationSignature,
  saveFavoriteLocations,
  saveNotificationPreferences
} from './utils/notificationPrefs.js';
import { playDisasterAlarm, mulaiAlarm, hentikanAlarm, aktifkanAlarmSetelahInteraksi } from './utils/alarm';
import { fetchWeatherData } from './services/weather';
import { fetchBmkgWeather } from './services/bmkgWeather';
import { fetchAirQualityData } from './services/airQuality';
import { fetchLatestEarthquake, fetchAllEarthquakes } from './services/bmkg';
import { i18n } from './utils/i18n';
import { SourceStatusPanel } from './components/common/SourceStatusPanel';
import { makeMeta, sourceStatus } from './utils/dataMeta.js';
import { zoneLabel } from './utils/timezone.js';
import { calculateDistance } from './utils/geo.js';
import { calculateEcoHealthScore } from './utils/healthIndex.js';
import { Download, AlertTriangle, X, Loader2, WifiOff, ShieldAlert, Users } from 'lucide-react';
import {
  appendSafetyStatus,
  fetchSafetySummary,
  loadSafetyState,
  saveSafetyState,
  syncSafetyStatus
} from './utils/safetyStatus.js';
import {
  detectNearbyDanger,
  isDangerDismissed,
  loadDismissedDanger,
  saveDismissedDanger
} from './utils/nearbyDanger.js';

// Lazy load heavy components for peak initial load speed & performance
const AqiChart = lazy(() =>
  import('./components/charts/AqiChart').then((m) => ({ default: m.AqiChart }))
);
const WeatherForecastChart = lazy(() =>
  import('./components/charts/WeatherForecastChart').then((m) => ({
    default: m.WeatherForecastChart
  }))
);
const IndonesiaMap = lazy(() =>
  import('./components/map/IndonesiaMap').then((m) => ({ default: m.IndonesiaMap }))
);
const CitySearchModal = lazy(() =>
  import('./components/common/CitySearchModal').then((m) => ({ default: m.CitySearchModal }))
);
const ShareCardModal = lazy(() =>
  import('./components/common/ShareCardModal').then((m) => ({ default: m.ShareCardModal }))
);
const EmergencyGuideModal = lazy(() =>
  import('./components/common/EmergencyGuideModal').then((m) => ({
    default: m.EmergencyGuideModal
  }))
);
const KarhutlaListModal = lazy(() =>
  import('./components/common/KarhutlaListModal').then((m) => ({
    default: m.KarhutlaListModal
  }))
);
const VolcanoListModal = lazy(() =>
  import('./components/common/VolcanoListModal').then((m) => ({
    default: m.VolcanoListModal
  }))
);
const EmbedWidgetModal = lazy(() =>
  import('./components/common/EmbedWidgetModal').then((m) => ({
    default: m.EmbedWidgetModal
  }))
);
const NotificationSettingsModal = lazy(() =>
  import('./components/common/NotificationSettingsModal').then((m) => ({
    default: m.NotificationSettingsModal
  }))
);
const GpsConsentModal = lazy(() =>
  import('./components/common/GpsConsentModal').then((m) => ({
    default: m.GpsConsentModal
  }))
);
// Kesiapsiagaan keluarga (tas siaga, kontak/WA, fasilitas terdekat):
// lazy seperti panduan darurat dan ikut precache, jadi checklist +
// kontak tetap bisa dibuka offline tanpa membebani muatan awal.
const FamilyPreparednessModal = lazy(() =>
  import('./components/common/FamilyPreparednessModal').then((m) => ({
    default: m.FamilyPreparednessModal
  }))
);
// Siaga Desa: Mode Darurat satu layar + status aman offline + hitungan
// agregat. Lazy + precache agar tetap terbuka offline.
const EmergencyMode = lazy(() =>
  import('./components/common/EmergencyMode').then((m) => ({ default: m.EmergencyMode }))
);

// Loading Fallback Component
function ComponentSkeleton({ height = '200px', label = 'Memuat komponen...' }) {
  return (
    <div
      style={{
        minHeight: height,
        backgroundColor: 'var(--bg-card)',
        border: '2px solid var(--border-color, #e5e7eb)',
        borderRadius: 'var(--radius-lg, 12px)',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '0.5rem',
        color: 'var(--text-muted, #6b7280)',
        fontSize: '0.85rem',
        fontWeight: '600'
      }}
    >
      <Loader2 size={24} className="animate-spin" color="var(--color-primary, #3b82f6)" />
      <span>{label}</span>
    </div>
  );
}

export function App() {
  const { isDark, toggleDarkMode } = useDarkMode();
  const {
    location,
    notificationCity,
    gpsLocation,
    selectCity,
    requestGpsLocation,
    useGpsForNotifications,
    clearGpsLocation,
    gpsLoading,
    gpsStatus,
    gpsError
  } = useGeolocation();

  const [weatherData, setWeatherData] = useState(null);
  const [bmkgWeather, setBmkgWeather] = useState(null);
  const [airQualityData, setAirQualityData] = useState(null);
  const [latestEarthquake, setLatestEarthquake] = useState(null);
  const [recentEarthquakes, setRecentEarthquakes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [volcanoMeta, setVolcanoMeta] = useState(() => getVolcanoMeta());
  const loadRequestRef = useRef(0);
  const notificationsRef = useRef(false);
  const [alarmAktif, setAlarmAktif] = useState(false);
  const [alarmPesan, setAlarmPesan] = useState(null);

  // ===== Alarm Darurat GeoSiaga =====
  const nyalakanAlarm = (pesan) => {
    setAlarmAktif(true);
    setAlarmPesan(pesan);
    const ok = mulaiAlarm();
    if (!ok) aktifkanAlarmSetelahInteraksi();
  };

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    // pemicu uji dari browser: ?test_alarm=1 (tanpa menunggu push)
    if (params.get('test_alarm') === '1') {
      nyalakanAlarm({ title: 'UJI ALARM', body: 'Ini alarm uji GeoSiaga. Bunyi akan berhenti saat Anda menekan Hentikan Alarm.' });
    }
    // pemicu dari klik notifikasi darurat: ?alarm=1
    if (params.get('alarm') === '1') {
      const pesan = { title: 'PERINGATAN DARURAT', body: 'Buka panel bencana untuk detail kejadian di wilayah Anda.' };
      nyalakanAlarm(pesan);
      setAlarmDanger({ id: `alarm-${Date.now()}`, ...pesan });
      setEmergencyMode('darurat');
    }
    // pesan live dari service worker saat push darurat masuk & halaman terbuka
    const onSwMessage = (event) => {
      if (event.data && event.data.type === 'geosiaga-urgent') {
        const p = event.data.payload || {};
        const pesan = { title: p.title || 'PERINGATAN DARURAT', body: p.body || '' };
        nyalakanAlarm(pesan);
        setAlarmDanger({ id: `alarm-${Date.now()}`, ...pesan });
        setEmergencyMode('darurat');
      }
    };
    navigator.serviceWorker?.addEventListener('message', onSwMessage);
    return () => navigator.serviceWorker?.removeEventListener('message', onSwMessage);
  }, []);

  // Language state: 'id' or 'en'
  const t = i18n.id;
// Embed mode check
  const isEmbedMode = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('embed') === 'true';
  const cityParam = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('city') : null;

  useEffect(() => {
    if (cityParam) {
      const match = INDONESIA_CITIES.find(
        (c) => c.name.toLowerCase() === cityParam.toLowerCase() ||
               c.name.toLowerCase().includes(cityParam.toLowerCase()) ||
               cityParam.toLowerCase().includes(c.name.toLowerCase())
      );
      if (match && (match.lat !== location.lat || match.lon !== location.lon)) {
        selectCity(match);
      }
    }
  }, [cityParam]);


  // Modals
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isShareOpen, setIsShareOpen] = useState(false);
  const [isEmergencyOpen, setIsEmergencyOpen] = useState(false);
  const [isVolcanoOpen, setIsVolcanoOpen] = useState(false);
  const [isKarhutlaOpen, setIsKarhutlaOpen] = useState(false);
  const [karhutlaData, setKarhutlaData] = useState(null);
  // Tick untuk re-render setelah status gunung api live termuat
  const [volcanoStatusTick, setVolcanoStatusTick] = useState(0);
  const [isWidgetOpen, setIsWidgetOpen] = useState(false);
  const [isNotificationSettingsOpen, setIsNotificationSettingsOpen] = useState(false);
  const [isGpsConsentOpen, setIsGpsConsentOpen] = useState(false);
  const [isFamilyPreparednessOpen, setIsFamilyPreparednessOpen] = useState(false);
  // null | 'darurat' | 'status' (layar status dibuka manual lewat tautan kecil)
  const [emergencyMode, setEmergencyMode] = useState(null);
  // Alarm push darurat yang masuk ke perangkat ini (pemicu panel merah).
  const [alarmDanger, setAlarmDanger] = useState(null);
  // Ingatan "sudah menandai aman" per kejadian di perangkat ini.
  const [dismissedDanger, setDismissedDanger] = useState(() => loadDismissedDanger());
  // Hitungan agregat untuk panel darurat (diambil hanya saat panel tampil).
  const [panelCounts, setPanelCounts] = useState(null);
  const [safetyNotice, setSafetyNotice] = useState('');
  const previousDangerRef = useRef(null);

  // PWA Prompt
  const [installPrompt, setInstallPrompt] = useState(null);
  const [showPwaBanner, setShowPwaBanner] = useState(true);

  // Notification state
  const [notificationsEnabled, setNotificationsEnabled] = useState(false);
  // Preferensi notifikasi & lokasi favorit: persisten di perangkat ini,
  // dikirim ke server setiap pendaftaran push.
  const [notificationPreferences, setNotificationPreferences] = useState(() =>
    loadNotificationPreferences()
  );
  const [favoriteLocations, setFavoriteLocations] = useState(() => loadFavoriteLocations());
  // Sidik jari pendaftaran push terakhir yang berhasil/berjalan, agar efek
  // kota/preferensi/favorit tidak mendaftar ulang tanpa perubahan nyata.
  const lastPushSignatureRef = useRef(null);
  // Cermin preferensi untuk notifikasi lokal in-app (closure interval lama
  // tidak boleh membaca preferensi basi).
  const notificationPreferencesRef = useRef(notificationPreferences);
  useEffect(() => {
    notificationPreferencesRef.current = notificationPreferences;
  }, [notificationPreferences]);

  /**
   * Daftar/perbarui push dengan kota + favorit + preferensi.
   * Lewati bila sidik jarinya sama dengan pendaftaran terakhir (kecuali force,
   * mis. tombol Simpan & Terapkan atau aktivasi notifikasi).
   */
  const registerPushWithPreferences = async (city, locations, preferences, { force = false } = {}) => {
    const signature = pushRegistrationSignature(city, locations, preferences);
    if (!force && lastPushSignatureRef.current === signature) {
      return { ok: true, skipped: true };
    }
    // Tandai sebelum await supaya efek yang terpicu perubahan state tidak
    // ikut mendaftar ganda; batalkan tanda bila gagal agar bisa dicoba lagi.
    lastPushSignatureRef.current = signature;
    const result = await registerDisasterPush(city, {
      locations: normalizeFavoriteLocations(locations),
      preferences: normalizeNotificationPreferences(preferences)
    }).catch(() => ({ ok: false, reason: 'error' }));
    if (!result.ok && lastPushSignatureRef.current === signature) {
      lastPushSignatureRef.current = null;
    }
    return result;
  };

  const handleFavoritesChange = (nextFavorites) => {
    setFavoriteLocations(saveFavoriteLocations(nextFavorites));
  };

  const handleSelectFavorite = (favorite) => {
    selectCity(favorite);
    setIsNotificationSettingsOpen(false);
  };

  /**
   * Simpan preferensi dari modal pengaturan. Bila izin notifikasi sudah
   * granted, langsung daftarkan ulang push; bila belum, simpan lokal saja
   * dan jelaskan bahwa notifikasi perlu diaktifkan.
   */
  const handleSaveNotificationPreferences = async (nextPreferences) => {
    const saved = saveNotificationPreferences(nextPreferences);
    setNotificationPreferences(saved);
    const permission =
      typeof window !== 'undefined' && 'Notification' in window
        ? Notification.permission
        : 'unsupported';
    if (permission !== 'granted') {
      return {
        ok: true,
        applied: false,
        message:
          'Pengaturan tersimpan di perangkat ini. Aktifkan notifikasi lewat tombol lonceng agar peringatan terkirim sesuai pengaturan ini.'
      };
    }
    setNotificationsEnabled(true);
    notificationsRef.current = true;
    const result = await registerPushWithPreferences(notificationCity, favoriteLocations, saved, {
      force: true
    });
    return result.ok
      ? {
          ok: true,
          applied: true,
          message: 'Pengaturan tersimpan dan diterapkan. Peringatan berikutnya mengikuti pilihan Anda.'
        }
      : {
          ok: false,
          applied: false,
          message:
            'Pengaturan tersimpan di perangkat ini, tetapi belum berhasil diterapkan ke server. Periksa koneksi lalu tekan Simpan & Terapkan lagi.'
        };
  };

  /**
   * Daftar ulang push perangkat ini (endpoint berubah/kedaluwarsa di server).
   * Selalu force agar sidik jari pendaftaran tidak melewatkannya; preferensi
   * dan favorit yang tersimpan ikut dikirim ulang apa adanya.
   */
  const handleReregisterPush = async () => {
    const permission =
      typeof window !== 'undefined' && 'Notification' in window
        ? Notification.permission
        : 'unsupported';
    if (permission !== 'granted') {
      return {
        ok: false,
        message: 'Izin notifikasi belum aktif. Aktifkan lewat tombol lonceng, lalu daftar ulang.'
      };
    }
    setNotificationsEnabled(true);
    notificationsRef.current = true;
    const result = await registerPushWithPreferences(
      notificationCity,
      favoriteLocations,
      notificationPreferences,
      { force: true }
    );
    return result.ok
      ? { ok: true, message: 'Perangkat ini terdaftar ulang dengan alamat langganan terbaru.' }
      : { ok: false, message: 'Daftar ulang belum berhasil ke server. Periksa koneksi lalu coba lagi.' };
  };
  const lastQuakeIdRef = useRef(null);
  // Online / Offline Status
  const [isOnline, setIsOnline] = useState(() => typeof navigator !== 'undefined' ? navigator.onLine : true);

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      // Status aman yang tertahan offline tersinkron begitu sinyal kembali.
      syncSafetyStatus({}).catch(() => {});
      // Koneksi kembali: langsung sedot data terbaru (mode siaga terbatas)
      loadData(true);
      // Daftarkan background sync: begitu sinyal hidup lagi di lain waktu
      // (bahkan aplikasi tertutup), service worker menyegarkan cache otomatis
      navigator.serviceWorker?.ready
        .then((reg) => reg.sync?.register('geosiaga-refresh'))
        .catch(() => {});
    };
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Periodic background sync (PWA terpasang di Chrome/Android):
  // cache data bencana disegarkan tiap beberapa jam tanpa membuka aplikasi
  useEffect(() => {
    if (import.meta.env.PROD && 'serviceWorker' in navigator) {
      navigator.serviceWorker.ready
        .then((reg) =>
          reg.periodicSync?.register('geosiaga-refresh', { minInterval: 6 * 60 * 60 * 1000 })
        )
        .catch(() => {});
    }
  }, []);

  // Dynamic SEO Title & Meta Tag Synchronization
  useEffect(() => {
    if (typeof document !== 'undefined') {
      const aqiStr = airQualityData?.current?.aqi ? `AQI ${airQualityData.current.aqi}` : 'Data lingkungan';
      document.title = `GeoSiaga: ${location.name} • ${aqiStr} & Cuaca BMKG`;
      const metaDesc = document.querySelector('meta[name="description"]');
      if (metaDesc) {
        metaDesc.setAttribute(
          'content',
          `Pantauan kualitas udara (${aqiStr}), suhu ${weatherData?.current?.temp || 29}°C, gempa BMKG & karhutla di ${location.name}, ${location.province}.`
        );
      }
    }
  }, [location.name, location.province, airQualityData?.current?.aqi, weatherData?.current?.temp]);

  useEffect(() => {
    const handleBeforeInstallPrompt = (e) => {
      e.preventDefault();
      setInstallPrompt(e);
    };
    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);

    if ('serviceWorker' in navigator) {
      if (import.meta.env.PROD) {
        navigator.serviceWorker.register('/sw.js').catch((err) => {
          console.log('SW error:', err);
        });
      } else {
        // Unregister SW in development to prevent stale caches
        navigator.serviceWorker.getRegistrations().then((registrations) => {
          for (const reg of registrations) reg.unregister();
        });
      }
    }

    if ('Notification' in window && Notification.permission === 'granted') {
      setNotificationsEnabled(true); notificationsRef.current = true;
    }

    return () => window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
  }, []);

  const handleInstallPwa = async () => {
    if (!installPrompt) return;
    installPrompt.prompt();
    const { outcome } = await installPrompt.userChoice;
    if (outcome === 'accepted') {
      setInstallPrompt(null);
    }
  };

  const handleRequestNotification = async () => {
    if (!('Notification' in window)) {
      alert('Browser ini tidak mendukung notifikasi Web.');
      return;
    }
    const perm = await Notification.requestPermission();
    if (perm === 'granted') {
      setNotificationsEnabled(true); notificationsRef.current = true;
      // Daftar ke server peringatan dini: lokasi NOTIFIKASI (bukan GPS
      // tampilan) + favorit + preferensi. GPS presisi tidak ikut terkirim
      // kecuali pengguna eksplisit menjadikannya lokasi notifikasi/favorit.
      const result = notificationCity?.name
        ? await registerPushWithPreferences(
            notificationCity,
            favoriteLocations,
            notificationPreferences,
            { force: true }
          )
        : { ok: false, reason: 'no-city' };
      new Notification('GeoSiaga Aktif', {
        body: result.ok
          ? `Peringatan dini untuk wilayah ${notificationCity.name} aktif, mengikuti pengaturan notifikasi Anda.`
          : 'Notifikasi aktif di aplikasi, tetapi pendaftaran peringatan berbasis daerah belum berhasil. Periksa koneksi lalu coba lagi.',
        icon: '/icons/icon-192.png'
      });
    } else if (perm === 'denied') {
      alert('Notifikasi diblokir untuk situs ini. Izinkan notifikasi lewat pengaturan browser, lalu coba lagi.');
    }
  };

    // Load Nationwide Earthquake Data on mount or manual refresh
  const loadEarthquakeData = async (force = false) => {
    try {
      const [quake, quakeList] = await Promise.all([
        fetchLatestEarthquake(force),
        fetchAllEarthquakes(force)
      ]);
      if (quake) {
        const isNew = lastQuakeIdRef.current !== null && lastQuakeIdRef.current !== quake.dateTime;
        lastQuakeIdRef.current = quake.dateTime;
        setLatestEarthquake(quake);
        // Alarm in-app: gempa baru M>=5.0 saat aplikasi terbuka.
        // Gempa darurat menembus jam tenang, tetapi tetap tunduk pada
        // toggle jenis gempa yang dimatikan pengguna.
        if (
          isNew &&
          quake.magnitude >= 5 &&
          notificationPreferencesRef.current.types.gempa &&
          notificationsRef.current &&
          'Notification' in window &&
          Notification.permission === 'granted'
        ) {
          playDisasterAlarm();
          new Notification(`🚨 Gempa M${quake.magnitude.toFixed(1)} — ${quake.wilayah}`, {
            body: `Kedalaman ${quake.depth} • ${quake.potensi}. Buka GeoSiaga untuk detail & panduan darurat.`,
            icon: '/icons/icon-192.png',
            tag: 'gempa-terbaru'
          });
        }
      }
      if (quakeList && quakeList.length > 0) setRecentEarthquakes(quakeList);
    } catch (err) {
      console.warn('Earthquake fetch error:', err);
    }
  };

  useEffect(() => {
    // Antrean status aman dari sesi offline sebelumnya: coba kirim sekarang.
    syncSafetyStatus({}).catch(() => {});
    loadEarthquakeData();
    // Status aktivitas gunung api real-time dari MAGMA ESDM (via /api/volcanoes)
    refreshVolcanoStatuses().then((meta) => { setVolcanoMeta(meta); setVolcanoStatusTick((n) => n + 1); });
  }, []);

  // Load City-Specific Data (Weather, AQI, Karhutla) with Instant SWR Cache
  const loadData = async (force = false) => {
    const requestId = ++loadRequestRef.current;
    const masihBerlaku = () => loadRequestRef.current === requestId;
    // 1. Check synchronous cache first for instant 0ms UI render
    const safeLat = Number(location?.lat) || -6.1805;
    const safeLon = Number(location?.lon) || 106.8284;
    const cachedWeather = apiCache.get(`weather_${safeLat.toFixed(3)}_${safeLon.toFixed(3)}`);
    const cachedAqi = apiCache.get(`aqi_${safeLat.toFixed(3)}_${safeLon.toFixed(3)}`);

    if (cachedWeather && cachedAqi && !force) {
      setWeatherData(cachedWeather);
      setAirQualityData(cachedAqi);
      fetchKarhutlaData(location.lat, location.lon, cachedWeather, false).then((data) => { if (masihBerlaku()) setKarhutlaData(data); });
      fetchBmkgWeather(location.lat, location.lon, false)
        .then((bmkg) => { if (masihBerlaku()) setBmkgWeather(bmkg); })
        .catch(() => {});
      setLoading(false);
      // Revalidate in background silently
      Promise.all([
        fetchWeatherData(location.lat, location.lon, true),
        fetchAirQualityData(location.lat, location.lon, true)
      ]).then(([freshWeather, freshAqi]) => {
        if (!masihBerlaku()) return;
        if (freshWeather) setWeatherData(freshWeather);
        if (freshAqi) setAirQualityData(freshAqi);
        fetchKarhutlaData(location.lat, location.lon, freshWeather || cachedWeather, true)
          .then((data) => { if (masihBerlaku()) setKarhutlaData(data); });
      }).catch(() => {});
      return;
    }

    // 2. If not in cache or forced, show loading and fetch parallel
    setLoading(true);
    try {
      // Pembanding BMKG jalan paralel, tidak menahan kartu cuaca utama.
      fetchBmkgWeather(location.lat, location.lon, force)
        .then((bmkg) => { if (masihBerlaku()) setBmkgWeather(bmkg); })
        .catch(() => {});
      const [weather, aqi] = await Promise.all([
        fetchWeatherData(location.lat, location.lon, force),
        fetchAirQualityData(location.lat, location.lon, force)
      ]);

      if (!masihBerlaku()) return;
      if (weather) setWeatherData(weather);
      if (aqi) setAirQualityData(aqi);

      const karhutla = await fetchKarhutlaData(location.lat, location.lon, weather, force);
      if (!masihBerlaku()) return;
      setKarhutlaData(karhutla);

      if (notificationsRef.current && 'Notification' in window && Notification.permission === 'granted') {
        // Non-darurat: tunduk pada toggle kualitas udara dan jam tenang.
        if (
          aqi?.current?.aqi > 150 &&
          notificationPreferencesRef.current.types.udara &&
          !isQuietHoursActive(notificationPreferencesRef.current)
        ) {
          new Notification('Peringatan Polusi Udara', {
            body: `AQI di ${location.name} mencapai ${aqi.current.aqi} (Tidak Sehat).`,
            icon: '/icons/icon-192.png'
          });
        }
      }
    } catch (err) {
      console.error('Error fetching dashboard data:', err);
    } finally {
      if (masihBerlaku()) setLoading(false);
    }
  };

  // Penyegaran otomatis tiap 1 menit, plus saat tab dibuka kembali atau koneksi pulih
  useEffect(() => {
    const segarkan = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      loadData(true);
      loadEarthquakeData();
      refreshVolcanoStatuses(true).then((meta) => { setVolcanoMeta(meta); setVolcanoStatusTick((n) => n + 1); });
    };
    const jam = setInterval(segarkan, 60 * 1000);
    const saatTerlihat = () => { if (typeof document !== 'undefined' && !document.hidden) segarkan(); };
    document.addEventListener('visibilitychange', saatTerlihat);
    window.addEventListener('online', segarkan);
    return () => {
      clearInterval(jam);
      document.removeEventListener('visibilitychange', saatTerlihat);
      window.removeEventListener('online', segarkan);
    };
  }, [location?.lat, location?.lon]);

  useEffect(() => {
    loadData();
  }, [location?.lat, location?.lon]);

  // Saat lokasi NOTIFIKASI, favorit, atau preferensi berubah, perbarui
  // langganan push. Lokasi tampilan (termasuk GPS presisi) sengaja tidak
  // ada di sini: mengaktifkan GPS tidak boleh mendaftarkan koordinatnya
  // ke server. Sidik jari mencegah daftar berulang tanpa perubahan nyata.
  useEffect(() => {
    if (notificationsEnabled && notificationCity?.name && typeof notificationCity.lat === 'number') {
      registerPushWithPreferences(notificationCity, favoriteLocations, notificationPreferences).catch(
        () => {}
      );
    }
    // registerPushWithPreferences membaca nilai terbaru lewat argumen di atas.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    notificationsEnabled,
    notificationCity?.lat,
    notificationCity?.lon,
    notificationCity?.name,
    notificationCity?.province,
    favoriteLocations,
    notificationPreferences
  ]);

  // Touch Pull-to-Refresh on Mobile
  const [touchStart, setTouchStart] = useState(0);
  const [isPulling, setIsPulling] = useState(false);

  const handleTouchStart = (e) => {
    if (window.scrollY === 0 && e.touches.length === 1) {
      setTouchStart(e.touches[0].clientY);
    }
  };

  const handleTouchMove = (e) => {
    if (touchStart > 0 && window.scrollY === 0) {
      const dist = e.touches[0].clientY - touchStart;
      if (dist > 70) {
        setIsPulling(true);
      }
    }
  };

  const handleTouchEnd = () => {
    if (isPulling) {
      triggerHaptic(20);
      handleManualRefresh();
    }
    setTouchStart(0);
    setIsPulling(false);
  };

  const handleManualRefresh = () => {
    triggerHaptic(15);
    loadEarthquakeData(true);
    loadData(true);
  };

  const handleFocusQuake = (quake) => {
    if (quake && quake.lat && quake.lon) {
      selectCity({
        name: `Lokasi Gempa (${quake.magnitude} SR)`,
        province: quake.wilayah,
        lat: quake.lat,
        lon: quake.lon
      });
    }
  };

  // Alerts
  const currentAqi = airQualityData?.current?.aqi || 0;
  const isAqiAlert = currentAqi > 150;
  // Skor Eco-Health untuk baris detail tren udara: hanya dari nilai
  // nyata semua komponen, sama seperti EcoHealthCard.
  const ecoInputs = [
    airQualityData?.current?.aqi,
    weatherData?.current?.temp,
    weatherData?.current?.humidity,
    weatherData?.current?.uvIndex,
    airQualityData?.current?.pm25
  ];
  const ecoScore = ecoInputs.every((value) => Number.isFinite(value))
    ? calculateEcoHealthScore(...ecoInputs).score
    : null;
  const isQuakeAlert = latestEarthquake && latestEarthquake.magnitude >= 5.5;

  const sourceItems = [
    { name: 'BMKG (gempa)', meta: latestEarthquake?.meta || recentEarthquakes?.meta || makeMeta({ source: 'BMKG', error: 'Belum dimuat' }) },
    { name: 'PVMBG / MAGMA (gunung api)', meta: volcanoMeta },
    { name: 'NASA FIRMS (titik panas)', meta: karhutlaData?.meta || makeMeta({ source: 'NASA FIRMS', error: 'Belum dimuat' }) },
    { name: 'Open-Meteo (cuaca)', meta: weatherData?.meta || makeMeta({ source: 'Open-Meteo (cuaca)', error: 'Belum dimuat' }) },
    { name: 'Open-Meteo (kualitas udara)', meta: airQualityData?.meta || makeMeta({ source: 'Open-Meteo (kualitas udara)', error: 'Belum dimuat' }) }
  ];
  const sumberTerganggu = sourceItems.filter((item) => sourceStatus(item.meta).code !== 'ok').length;
  const sourceSummary = sumberTerganggu
    ? `${sumberTerganggu} sumber data terganggu`
    : 'semua sumber data segar';
  const jarakGempaKm = latestEarthquake
    ? Math.round(calculateDistance(location.lat, location.lon, latestEarthquake.lat, latestEarthquake.lon))
    : null;

  // ===== Skor ancaman bahaya dekat (pemicu banner waspada / panel darurat) =====
  // Panel merah hanya tampil bila skor ancaman >= 55, banner kuning kecil
  // pada skor 35-54, dan tidak ada panel permanen. Data basi dibatasi
  // maksimal waspada di dalam detectNearbyDanger.
  const nearbyVolcanoData = getNearbyVolcanoes(location?.lat, location?.lon);
  const danger = detectNearbyDanger({
    earthquakes: [latestEarthquake, ...(Array.isArray(recentEarthquakes) ? recentEarthquakes : [])],
    volcanoes: nearbyVolcanoData?.nearbyList || [],
    volcanoStale: Boolean(volcanoMeta?.stale),
    hotspots: karhutlaData?.available ? karhutlaData.allHotspots || [] : [],
    hotspotsStale: Boolean(karhutlaData?.meta?.stale),
    weather: weatherData,
    bmkgWeather,
    alarm: alarmDanger,
    location,
    previous: previousDangerRef.current
  });
  const visibleDanger = danger && !isDangerDismissed(danger, dismissedDanger) ? danger : null;

  useEffect(() => {
    previousDangerRef.current = danger;
  }, [danger?.id, danger?.tier, danger?.score]);

  // Hitungan agregat di panel: hanya diambil saat panel/banner tampil.
  useEffect(() => {
    if (!visibleDanger || !isOnline) return;
    let cancelled = false;
    const point = gpsLocation?.lat && gpsLocation?.lon ? gpsLocation : location;
    fetchSafetySummary({ lat: point?.lat, lon: point?.lon })
      .then((result) => {
        if (!cancelled && result.ok) setPanelCounts(result);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleDanger?.id, isOnline, location?.lat, location?.lon]);

  /**
   * Pengguna menandai status untuk kejadian yang sedang tampil.
   * Aman: panel/banner kejadian itu hilang dan diingat di perangkat ini
   * (muncul lagi hanya bila bahaya baru/eskalasi nyata). Butuh Bantuan:
   * akses darurat tetap tampil.
   */
  const handleStatusMarked = (status, markedDanger) => {
    if (!markedDanger?.id) return;
    if (status === 'aman') {
      setDismissedDanger(
        saveDismissedDanger({
          eventId: markedDanger.id,
          level: markedDanger.score,
          tier: markedDanger.tier,
          status: 'aman',
          at: new Date().toISOString()
        })
      );
      if (markedDanger.kind === 'alarm') {
        hentikanAlarm();
        setAlarmAktif(false);
        setAlarmPesan(null);
        setAlarmDanger(null);
        // Bersihkan ?alarm=1 agar muat ulang tidak memicu alarm yang sama.
        try {
          const url = new URL(window.location.href);
          url.searchParams.delete('alarm');
          window.history.replaceState(null, '', url.toString());
        } catch {
          // abaikan: ingatan aman tetap menyembunyikan panel sesi ini
        }
      }
      setSafetyNotice(
        'Status Saya Aman tercatat. Panel kejadian ini disembunyikan; lihat hitungan orang sekitar lewat Status keselamatan.'
      );
    } else {
      // Butuh Bantuan tidak menghilangkan akses darurat.
      if (dismissedDanger?.eventId === markedDanger.id) {
        setDismissedDanger(saveDismissedDanger(null));
      }
      setSafetyNotice('Status Butuh Bantuan tercatat. Panel darurat tetap tampil agar bantuan mudah diakses.');
    }
  };

  /** Tandai Saya Aman langsung dari panel/banner beranda. */
  const handleQuickSafe = async () => {
    if (!visibleDanger) return;
    triggerHaptic(30);
    const { state, entry } = appendSafetyStatus(loadSafetyState(), {
      status: 'aman',
      location,
      gpsLocation,
      eventId: visibleDanger.id
    });
    if (!entry) return;
    saveSafetyState(state);
    handleStatusMarked('aman', visibleDanger);
    if (isOnline) {
      const result = await syncSafetyStatus({}).catch(() => null);
      if (result?.ok) {
        const point = gpsLocation?.lat && gpsLocation?.lon ? gpsLocation : location;
        const counts = await fetchSafetySummary({ lat: point?.lat, lon: point?.lon }).catch(() => null);
        if (counts?.ok) setPanelCounts(counts);
      }
    }
  };

  if (isEmbedMode) {
    return (
      <WidgetEmbedView
        location={location}
        weatherData={weatherData}
        airQualityData={airQualityData}
        loading={loading}
        onRefresh={handleManualRefresh}
      />
    );
  }

  return (
    <div className="app-container" onTouchStart={handleTouchStart} onTouchMove={handleTouchMove} onTouchEnd={handleTouchEnd}>
      {alarmAktif && (
        <div
          style={{
            position: 'fixed', top: 0, left: 0, right: 0, zIndex: 9999,
            background: 'linear-gradient(90deg,#b91c1c,#dc2626)',
            color: '#fff', padding: '14px 16px', textAlign: 'center',
            boxShadow: '0 4px 18px rgba(0,0,0,.4)'
          }}>
          <div style={{ fontWeight: 800, letterSpacing: 0.5 }}>
            🚨 {(alarmPesan && alarmPesan.title) || 'PERINGATAN DARURAT'}
          </div>
          <div style={{ fontSize: 13, marginTop: 4, opacity: 0.95 }}>
            {(alarmPesan && alarmPesan.body) || 'Segera periksa informasi bencana di dasbor.'}
          </div>
          <button
            onClick={() => setEmergencyMode('darurat')}
            style={{
              marginTop: 10, marginRight: 8, minHeight: 44, padding: '8px 22px', fontWeight: 800, cursor: 'pointer',
              background: '#7f1d1d', color: '#fff', border: '1px solid #fff', borderRadius: 999
            }}>
            Buka Mode Darurat
          </button>
          <button
            onClick={() => { hentikanAlarm(); setAlarmAktif(false); setAlarmPesan(null); }}
            style={{
              marginTop: 10, minHeight: 44, padding: '8px 22px', fontWeight: 700, cursor: 'pointer',
              background: '#fff', color: '#b91c1c', border: 'none', borderRadius: 999
            }}>
            Hentikan Alarm
          </button>
        </div>
      )}
      {/* Header */}
      <Header
        location={location}
        onOpenSearch={() => setIsSearchOpen(true)}
        onGpsClick={() => setIsGpsConsentOpen(true)}
        gpsLoading={gpsLoading}
        gpsStatus={gpsStatus}
        isDark={isDark}
        onToggleDark={toggleDarkMode}
        onRefresh={handleManualRefresh}
        sourceSummary={sourceSummary}
        notificationsEnabled={notificationsEnabled}
        onRequestNotification={handleRequestNotification}
        onOpenNotificationSettings={() => setIsNotificationSettingsOpen(true)}
        onOpenShare={() => setIsShareOpen(true)}
        onOpenEmergency={() => setIsEmergencyOpen(true)}
        onOpenFamilyPreparedness={() => setIsFamilyPreparednessOpen(true)}
        onOpenWidget={() => setIsWidgetOpen(true)}
      />

      {/* Lazy Loaded City Search Modal */}
      {isSearchOpen && (
        <Suspense fallback={null}>
          <CitySearchModal
            isOpen={isSearchOpen}
            onClose={() => setIsSearchOpen(false)}
            onSelectCity={selectCity}
            currentCity={location}
          />
        </Suspense>
      )}

      {/* Lazy Loaded Notification Settings Modal */}
      {isNotificationSettingsOpen && (
        <Suspense fallback={null}>
          <NotificationSettingsModal
            isOpen={isNotificationSettingsOpen}
            onClose={() => setIsNotificationSettingsOpen(false)}
            location={location}
            notificationCity={notificationCity}
            gpsLocation={gpsLocation}
            onUseGpsForNotifications={useGpsForNotifications}
            onClearGps={clearGpsLocation}
            preferences={notificationPreferences}
            favorites={favoriteLocations}
            notificationsEnabled={notificationsEnabled}
            onFavoritesChange={handleFavoritesChange}
            onSelectFavorite={handleSelectFavorite}
            onSave={handleSaveNotificationPreferences}
            onReregister={handleReregisterPush}
          />
        </Suspense>
      )}

      {/* Penjelasan privasi sebelum izin GPS diminta (opt-in) */}
      {isGpsConsentOpen && (
        <Suspense fallback={null}>
          <GpsConsentModal
            isOpen={isGpsConsentOpen}
            onClose={() => setIsGpsConsentOpen(false)}
            gpsLocation={gpsLocation}
            notificationCity={notificationCity}
            gpsLoading={gpsLoading}
            gpsStatus={gpsStatus}
            gpsError={gpsError}
            onRequestGps={requestGpsLocation}
            onClearGps={clearGpsLocation}
          />
        </Suspense>
      )}

      {/* Lazy Loaded Share Card Modal */}
      {isShareOpen && (
        <Suspense fallback={null}>
          <ShareCardModal
            isOpen={isShareOpen}
            onClose={() => setIsShareOpen(false)}
            location={location}
            airQualityData={airQualityData}
            weatherData={weatherData}
            latestEarthquake={latestEarthquake}
            karhutlaData={karhutlaData}
          />
        </Suspense>
      )}

      {/* Lazy Loaded Emergency Guide Modal */}
      {isEmergencyOpen && (
        <Suspense fallback={null}>
          <EmergencyGuideModal
            isOpen={isEmergencyOpen}
            onClose={() => setIsEmergencyOpen(false)}
          />
        </Suspense>
      )}

      {/* Lazy Loaded Family Preparedness Modal (tas siaga/kontak/fasilitas) */}
      {isFamilyPreparednessOpen && (
        <Suspense fallback={null}>
          <FamilyPreparednessModal
            isOpen={isFamilyPreparednessOpen}
            onClose={() => setIsFamilyPreparednessOpen(false)}
            location={location}
            gpsLocation={gpsLocation}
          />
        </Suspense>
      )}

      {/* Siaga Desa: Mode Darurat (bahaya dekat) / layar Status Keselamatan */}
      {emergencyMode && (
        <Suspense fallback={null}>
          <EmergencyMode
            isOpen={Boolean(emergencyMode)}
            variant={emergencyMode}
            danger={visibleDanger || danger}
            onClose={() => setEmergencyMode(null)}
            location={location}
            gpsLocation={gpsLocation}
            earthquake={latestEarthquake}
            isOnline={isOnline}
            onStatusMarked={handleStatusMarked}
          />
        </Suspense>
      )}

      {/* Lazy Loaded Embed Widget Modal */}
      {isWidgetOpen && (
        <Suspense fallback={null}>
          <EmbedWidgetModal
            isOpen={isWidgetOpen}
            onClose={() => setIsWidgetOpen(false)}
            location={location}
            airQualityData={airQualityData}
            weatherData={weatherData}
          />
        </Suspense>
      )}

      
      {/* Lazy Loaded Karhutla Hotspot Modal */}
      {isKarhutlaOpen && (
        <Suspense fallback={null}>
          <KarhutlaListModal
            isOpen={isKarhutlaOpen}
            onClose={() => setIsKarhutlaOpen(false)}
            userLocation={location}
            hotspots={karhutlaData?.allHotspots || []}
            unavailable={karhutlaData ? karhutlaData.available !== true : false}
            error={karhutlaData?.error || null}
          />
        </Suspense>
      )}

      {/* Lazy Loaded Volcano List Modal */}
      {isVolcanoOpen && (
        <Suspense fallback={null}>
          <VolcanoListModal
            isOpen={isVolcanoOpen}
            onClose={() => setIsVolcanoOpen(false)}
            userLocation={location}
          />
        </Suspense>
      )}

      {/* PWA Install Banner */}
      {installPrompt && showPwaBanner && (
        <div className="pwa-banner animate-fade-in">
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
            <Download size={18} color="var(--color-primary)" />
            <span style={{ fontSize: '0.85rem', fontWeight: '700', color: 'var(--text-main)' }}>
              Pasang aplikasi GeoSiaga di layar utama HP Anda untuk akses instan & offline.
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <button
              onClick={handleInstallPwa}
              className="flat-btn-primary"
              style={{ minHeight: '36px', padding: '6px 14px', fontSize: '0.8rem' }}
            >
              {t.pwaInstall || 'Pasang Aplikasi'}
            </button>
            <button
              onClick={() => setShowPwaBanner(false)}
              aria-label="Tutup"
              className="flat-btn-secondary"
              style={{ minHeight: '36px', padding: '6px 10px' }}
            >
              <X size={16} />
            </button>
          </div>
        </div>
      )}

      {/* Offline Mode Indicator */}
      {!isOnline && (
        <div style={{
          backgroundColor: '#92400e',
          color: '#fef3c7',
          padding: '0.55rem 1rem',
          borderRadius: 'var(--radius-md)',
          marginBottom: '1rem',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '0.5rem',
          fontSize: '0.8rem',
          fontWeight: '700'
        }}>
          <WifiOff size={16} />
          <span>Mode Offline: Menampilkan data cache lokal terakhir.</span>
        </div>
      )}

      {/* Critical Alert Banner */}
      {(isAqiAlert || isQuakeAlert) && (
        <div className="alert-banner animate-fade-in">
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
            <AlertTriangle size={20} color="var(--color-danger)" style={{ flexShrink: 0 }} />
            <div>
              <strong style={{ fontSize: '0.85rem', color: 'var(--color-danger)', display: 'block' }}>
                {isAqiAlert ? t.alertAqiTitle : t.alertQuakeTitle}
              </strong>
              <span style={{ fontSize: '0.8rem', color: 'var(--text-main)', fontWeight: '600' }}>
                {isAqiAlert
                  ? `${t.alertAqiDesc} (AQI: ${currentAqi}, melewati ambang 150 — sumber Open-Meteo).`
                  : `Gempa M ${latestEarthquake?.magnitude} terjadi di ${latestEarthquake?.wilayah}${jarakGempaKm !== null && Number.isFinite(jarakGempaKm) ? `, sekitar ${jarakGempaKm} km dari ${location.name}` : ''}. Peringatan tampil karena magnitudo ≥ 5,5 (sumber BMKG).`}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Siaga Desa: panel darurat HANYA tampil bila ada bahaya dekat yang
          mengancam (skor ancaman >= 55), banner waspada kuning pada skor
          35-54. Tanpa bahaya dekat tidak ada panel besar; yang selalu ada
          hanya tautan kecil Status keselamatan di bawahnya. */}
      {visibleDanger && visibleDanger.tier === 'darurat' && (
        <section
          aria-label="Peringatan darurat bahaya dekat"
          style={{
            border: '2px solid #b91c1c',
            backgroundColor: 'var(--color-danger-bg)',
            borderRadius: 'var(--radius-lg)',
            padding: '0.9rem 1rem',
            marginBottom: '1rem',
            display: 'grid',
            gap: '0.65rem'
          }}
        >
          <div>
            <strong style={{ fontSize: '1.05rem', display: 'flex', alignItems: 'center', gap: '0.45rem', color: '#b91c1c' }}>
              <ShieldAlert size={22} /> {visibleDanger.title}
            </strong>
            <span style={{ fontSize: '0.95rem', fontWeight: 750, display: 'block', marginTop: '0.3rem' }}>
              {visibleDanger.headline}
            </span>
            <span style={{ fontSize: '0.85rem', color: 'var(--text-main)', display: 'block', marginTop: '0.2rem', lineHeight: 1.5 }}>
              {[visibleDanger.detail, visibleDanger.distanceText].filter(Boolean).join(' • ')}
            </span>
            <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)', display: 'block', marginTop: '0.2rem', lineHeight: 1.5 }}>
              {visibleDanger.scoreText} {visibleDanger.sourceLine}
            </span>
            {visibleDanger.others?.length > 0 && (
              <span style={{ fontSize: '0.82rem', display: 'block', marginTop: '0.2rem', lineHeight: 1.5 }}>
                Bahaya lain: {visibleDanger.others.map((o) => `${o.headline} (skor ${o.score})`).join('; ')}
              </span>
            )}
            {panelCounts && (
              <span style={{ fontSize: '0.88rem', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '0.4rem', marginTop: '0.45rem' }}>
                <Users size={17} /> Di sekitar Anda ({panelCounts.scope === 'radius' ? `radius ${panelCounts.radiusKm} km` : 'nasional'},{' '}
                {panelCounts.hours} jam terakhir): {panelCounts.aman} menandai Aman • {panelCounts.butuhBantuan} Butuh Bantuan
              </span>
            )}
          </div>
          <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
            <button
              onClick={() => setEmergencyMode('darurat')}
              style={{
                flex: '1 1 200px',
                minHeight: 52,
                borderRadius: 'var(--radius-md)',
                border: 'none',
                backgroundColor: '#b91c1c',
                color: '#fff',
                fontWeight: 900,
                fontSize: '1rem',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '0.45rem'
              }}
            >
              <ShieldAlert size={20} /> Buka Mode Darurat
            </button>
            <button
              onClick={handleQuickSafe}
              style={{
                flex: '1 1 160px',
                minHeight: 52,
                borderRadius: 'var(--radius-md)',
                border: '2px solid #047857',
                backgroundColor: 'var(--color-secondary-bg)',
                color: '#065f46',
                fontWeight: 900,
                fontSize: '1rem',
                cursor: 'pointer'
              }}
            >
              Saya Aman
            </button>
          </div>
        </section>
      )}

      {visibleDanger && visibleDanger.tier === 'waspada' && (
        <section
          aria-label="Banner waspada bahaya dekat"
          style={{
            border: '2px solid var(--color-accent)',
            backgroundColor: 'var(--color-accent-bg)',
            borderRadius: 'var(--radius-lg)',
            padding: '0.75rem 1rem',
            marginBottom: '1rem',
            display: 'grid',
            gap: '0.5rem'
          }}
        >
          <div>
            <strong style={{ fontSize: '0.95rem', display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
              <AlertTriangle size={19} /> Waspada: {visibleDanger.headline}
            </strong>
            <span style={{ fontSize: '0.83rem', display: 'block', marginTop: '0.2rem', lineHeight: 1.5 }}>
              {[visibleDanger.detail, visibleDanger.distanceText].filter(Boolean).join(' • ')}
            </span>
            <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)', display: 'block', marginTop: '0.15rem', lineHeight: 1.5 }}>
              {visibleDanger.scoreText} {visibleDanger.sourceLine}
            </span>
            {panelCounts && (
              <span style={{ fontSize: '0.85rem', fontWeight: 800, display: 'block', marginTop: '0.35rem' }}>
                Di sekitar Anda: {panelCounts.aman} menandai Aman • {panelCounts.butuhBantuan} Butuh Bantuan
              </span>
            )}
          </div>
          <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
            <button
              onClick={() => setEmergencyMode('darurat')}
              className="flat-btn-secondary"
              style={{ flex: '1 1 180px', minHeight: 48, fontWeight: 900 }}
            >
              Lihat Panduan & Tandai Status
            </button>
            <button
              onClick={handleQuickSafe}
              style={{
                flex: '1 1 140px',
                minHeight: 48,
                borderRadius: 'var(--radius-md)',
                border: '2px solid #047857',
                backgroundColor: 'var(--color-secondary-bg)',
                color: '#065f46',
                fontWeight: 900,
                cursor: 'pointer'
              }}
            >
              Saya Aman
            </button>
          </div>
        </section>
      )}

      {safetyNotice && (
        <p
          role="status"
          style={{
            margin: '0 0 1rem',
            padding: '0.65rem 0.85rem',
            borderRadius: 'var(--radius-md)',
            backgroundColor: 'var(--color-secondary-bg)',
            border: '1px solid var(--color-secondary)',
            fontWeight: 700,
            fontSize: '0.87rem',
            lineHeight: 1.5
          }}
        >
          {safetyNotice}
        </p>
      )}

      {/* Jalan manual kecil: status, riwayat, dan hitungan orang sekitar
          tanpa panel besar permanen. */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '0.75rem',
          flexWrap: 'wrap',
          marginBottom: '1rem'
        }}
      >
        <span style={{ fontSize: '0.85rem', color: 'var(--text-muted)', fontWeight: 650 }}>
          Kabar keselamatan Anda dan orang di sekitar
        </span>
        <button
          onClick={() => setEmergencyMode('status')}
          className="flat-btn-secondary"
          style={{ minHeight: 44, fontWeight: 850, display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}
        >
          <Users size={17} /> Status keselamatan
        </button>
      </div>

      <SourceStatusPanel items={sourceItems} />

      {/* UNIQUE DIFFERENTIATOR: Eco-Health Hero Score & Outdoor Activity Matrix */}
      <EcoHealthCard
        aqiData={airQualityData}
        weatherData={weatherData}
        loading={loading}
        location={location}
      />

      {/* Row 1: AQI, Weather, Quake */}
      <div className="dashboard-grid-3">
        <AqiCard data={airQualityData} loading={loading} />
        <WeatherCard data={weatherData} locationName={location.name} location={location} bmkg={bmkgWeather} loading={loading} />
        <EarthquakeCard
          earthquake={latestEarthquake}
          recentQuakes={recentEarthquakes}
          onFocusQuake={handleFocusQuake}
          loading={loading}
          location={location}
        />
      </div>

      
      {/* Karhutla & Fire Danger Rating Card (BMKG FDRS & NASA FIRMS) */}
      <KarhutlaCard
        karhutlaData={karhutlaData}
        airQualityData={airQualityData}
        location={location}
        onOpenModal={() => setIsKarhutlaOpen(true)}
        loading={loading}
      />

      {/* Volcano Proximity & Monitoring Card (PVMBG / MAGMA Indonesia) */}
      <VolcanoCard
        location={location}
        onOpenModal={() => setIsVolcanoOpen(true)}
      />

      {/* Row 2: UV + Hourly Chart */}
      <div className="dashboard-grid-2">
        <UvCard uvIndex={weatherData?.current?.uvIndex ?? 0} loading={loading} meta={weatherData?.meta} />
        <Suspense fallback={<ComponentSkeleton height="240px" label="Memuat tren kualitas udara..." />}>
          <AqiChart
            hourlyData={airQualityData?.hourly}
            timezone={zoneLabel(airQualityData?.timezone || airQualityData?.meta?.timezone)}
            current={airQualityData?.current}
            locationName={location.name}
            ecoScore={ecoScore}
            stale={Boolean(airQualityData?.meta?.stale || airQualityData?.meta?.error)}
            loading={loading}
          />
        </Suspense>
      </div>

      {/* Row 3: 7-Day Forecast */}
      <div style={{ marginBottom: '1.5rem' }}>
        <Suspense fallback={<ComponentSkeleton height="260px" label="Memuat Prakiraan Cuaca 7 Hari..." />}>
          <WeatherForecastChart dailyData={weatherData?.daily} />
        </Suspense>
      </div>

      {/* Row 4: Interactive Map */}
      <div style={{ marginBottom: '1.5rem' }}>
        <Suspense fallback={<ComponentSkeleton height="360px" label="Memuat Peta Interaktif Indonesia..." />}>
          <IndonesiaMap
            currentLocation={location}
            earthquakes={recentEarthquakes}
            hotspots={karhutlaData?.allHotspots || []}
            onSelectCity={selectCity}
          />
        </Suspense>
      </div>

      {/* Footer */}
      <Footer onOpenWidget={() => setIsWidgetOpen(true)} />

    </div>
  );
}

export default App;
