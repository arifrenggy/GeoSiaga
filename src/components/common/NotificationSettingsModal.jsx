import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BellRing, Check, Compass, HeartPulse, History, MapPin, Moon, Plus, RefreshCw, Siren, Star, Trash, X } from 'lucide-react';
import {
  MAX_FAVORITE_LOCATIONS,
  NOTIFICATION_TYPES,
  addFavoriteLocation,
  isFavoriteLocation,
  normalizeNotificationPreferences,
  removeFavoriteLocation
} from '../../utils/notificationPrefs.js';
import {
  detectEndpointChange,
  fetchAlertHistory,
  fetchSubscriptionHealth,
  rememberEndpointFingerprint,
  requestSelfTestAlarm,
  storedEndpointFingerprint
} from '../../utils/push.js';
import { useModalA11y } from '../../hooks/useModalA11y.js';
import { gpsPositionSummary, isInIndonesia, isSamePoint } from '../../utils/gpsLocation.js';

const TYPE_LABELS = Object.fromEntries(NOTIFICATION_TYPES.map((t) => [t.key, t.label]));

const DELIVERY_KIND_LABELS = {
  ...TYPE_LABELS,
  'uji-mandiri': 'Uji alarm mandiri',
  'uji-admin': 'Uji alarm admin',
  simulasi: 'Simulasi admin'
};

function formatHistoryTime(createdAt) {
  const date = new Date(createdAt);
  if (!createdAt || Number.isNaN(date.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('id-ID', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    }).format(date);
  } catch {
    return '';
  }
}

const sectionTitleStyle = {
  fontSize: '0.85rem',
  fontWeight: '800',
  margin: '0 0 0.35rem 0',
  color: 'var(--text-main)',
  display: 'flex',
  alignItems: 'center',
  gap: '0.4rem'
};

const hintStyle = {
  fontSize: '0.75rem',
  color: 'var(--text-muted)',
  margin: '0 0 0.6rem 0',
  lineHeight: 1.45,
  fontWeight: '500'
};

export function NotificationSettingsModal({
  isOpen,
  onClose,
  location,
  notificationCity,
  gpsLocation,
  onUseGpsForNotifications,
  onClearGps,
  preferences,
  favorites = [],
  notificationsEnabled,
  onFavoritesChange,
  onSelectFavorite,
  onSave,
  onReregister
}) {
  const [draft, setDraft] = useState(() => normalizeNotificationPreferences(preferences));
  const [favoriteMessage, setFavoriteMessage] = useState('');
  const [gpsMessage, setGpsMessage] = useState('');
  const [saveState, setSaveState] = useState({ status: 'idle', message: '' });
  const [historyState, setHistoryState] = useState({ status: 'idle', items: [] });
  const [healthState, setHealthState] = useState({ status: 'idle', health: null, endpointChanged: false });
  const [selfTestState, setSelfTestState] = useState({ status: 'idle', message: '' });
  const [reregisterState, setReregisterState] = useState({ status: 'idle', message: '' });
  const closeButtonRef = useRef(null);
  const dialogRef = useModalA11y({ isOpen, onClose, initialFocusRef: closeButtonRef });

  const loadHistory = useCallback(async () => {
    setHistoryState({ status: 'loading', items: [] });
    const result = await fetchAlertHistory();
    if (result.ok) {
      setHistoryState({
        status: result.history.length > 0 ? 'ok' : 'empty',
        items: result.history
      });
    } else if (result.reason === 'no-subscription') {
      setHistoryState({ status: 'no-subscription', items: [] });
    } else {
      setHistoryState({ status: 'error', items: [] });
    }
  }, []);

  const loadHealth = useCallback(async () => {
    setHealthState({ status: 'loading', health: null, endpointChanged: false });
    const result = await fetchSubscriptionHealth();
    if (result.ok) {
      const change = detectEndpointChange(result.endpoint, storedEndpointFingerprint());
      // Pengguna lama tanpa sidik jari: jadikan endpoint sehat ini patokan.
      if (change === 'unknown' && result.health.registered) {
        rememberEndpointFingerprint(result.endpoint);
      }
      setHealthState({
        status: 'ok',
        health: result.health,
        endpointChanged: change === 'changed'
      });
    } else if (result.reason === 'no-subscription') {
      setHealthState({ status: 'no-subscription', health: null, endpointChanged: false });
    } else {
      setHealthState({ status: 'error', health: null, endpointChanged: false });
    }
  }, []);

  // Setiap kali dibuka: samakan draf dengan pengaturan tersimpan, muat
  // riwayat + kesehatan langganan perangkat ini, dan pindahkan fokus.
  useEffect(() => {
    if (!isOpen) return;
    setDraft(normalizeNotificationPreferences(preferences));
    setFavoriteMessage('');
    setGpsMessage('');
    setSaveState({ status: 'idle', message: '' });
    setSelfTestState({ status: 'idle', message: '' });
    setReregisterState({ status: 'idle', message: '' });
    loadHistory();
    loadHealth();
    // preferences sengaja tidak jadi dependensi: draf tidak boleh tertimpa
    // saat pengguna sedang mengubah toggle.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, loadHistory, loadHealth]);


  if (!isOpen) return null;

  const toggleType = (key) => {
    setDraft((prev) => ({
      ...prev,
      types: { ...prev.types, [key]: !prev.types[key] }
    }));
    setSaveState({ status: 'idle', message: '' });
  };

  const updateQuietHours = (patch) => {
    setDraft((prev) => ({ ...prev, quietHours: { ...prev.quietHours, ...patch } }));
    setSaveState({ status: 'idle', message: '' });
  };

  const currentIsFavorite = isFavoriteLocation(favorites, location);
  const favoritesFull = favorites.length >= MAX_FAVORITE_LOCATIONS;

  const handleAddCurrent = () => {
    const result = addFavoriteLocation(favorites, location);
    if (result.added) {
      onFavoritesChange?.(result.locations);
      setFavoriteMessage(`${location?.name || 'Lokasi saat ini'} ditambahkan ke favorit.`);
    } else if (result.reason === 'duplicate') {
      setFavoriteMessage('Lokasi saat ini sudah ada di favorit.');
    } else if (result.reason === 'full') {
      setFavoriteMessage(`Favorit sudah penuh (maks ${MAX_FAVORITE_LOCATIONS} lokasi). Hapus salah satu dulu.`);
    } else if (location && !isInIndonesia(location.lat, location.lon)) {
      setFavoriteMessage('Lokasi saat ini di luar wilayah Indonesia, jadi tidak bisa dijadikan favorit notifikasi GeoSiaga.');
    } else {
      setFavoriteMessage('Lokasi saat ini belum bisa ditambahkan. Pilih kota terlebih dahulu.');
    }
  };

  const gpsIsNotificationCity = Boolean(
    gpsLocation && notificationCity && isSamePoint(gpsLocation, notificationCity)
  );
  const gpsOutsideIndonesia = Boolean(
    gpsLocation && !isInIndonesia(gpsLocation.lat, gpsLocation.lon)
  );

  // Tindakan EKSPLISIT: hanya tombol ini (atau tambah favorit) yang
  // mengirim koordinat GPS ke server notifikasi.
  const handleUseGpsForNotifications = () => {
    const result = onUseGpsForNotifications?.();
    if (result?.ok) {
      setGpsMessage(
        `Lokasi GPS (${gpsLocation?.name || 'titik Anda'}) sekarang menjadi lokasi notifikasi. Koordinatnya dikirim ke server GeoSiaga saat pendaftaran notifikasi diperbarui.`
      );
    } else if (result?.reason === 'outside-indonesia') {
      setGpsMessage('Lokasi GPS di luar wilayah Indonesia, jadi ditolak untuk notifikasi GeoSiaga.');
    } else {
      setGpsMessage('Belum ada lokasi GPS tersimpan. Aktifkan GPS lewat tombol kompas di header terlebih dahulu.');
    }
  };

  const handleClearGps = () => {
    const result = onClearGps?.();
    setGpsMessage(
      result?.wasNotificationCity
        ? 'GPS terhapus dari perangkat ini. Pendaftaran lokasi notifikasi di server tidak berubah oleh penghapusan lokal ini; pilih kota lain bila ingin menggantinya.'
        : 'Lokasi GPS tersimpan terhapus dari perangkat ini.'
    );
  };

  const handleRemoveFavorite = (favorite) => {
    onFavoritesChange?.(removeFavoriteLocation(favorites, favorite));
    setFavoriteMessage(`${favorite.name} dihapus dari favorit.`);
  };

  const handleSave = async () => {
    setSaveState({ status: 'saving', message: '' });
    try {
      const result = await onSave?.(normalizeNotificationPreferences(draft));
      setSaveState({
        status: result?.ok ? 'done' : 'error',
        message:
          result?.message ||
          (result?.ok
            ? 'Pengaturan tersimpan.'
            : 'Pengaturan tersimpan di perangkat ini, tetapi belum berhasil diterapkan ke server.')
      });
    } catch {
      setSaveState({
        status: 'error',
        message: 'Gagal menerapkan pengaturan. Periksa koneksi lalu coba lagi.'
      });
    }
  };

  const handleSelfTest = async () => {
    // Langkah konfirmasi: alarm sungguhan akan berbunyi di perangkat ini.
    if (selfTestState.status !== 'confirm') {
      setSelfTestState({
        status: 'confirm',
        message: 'Uji ini mengirim satu notifikasi berlabel UJI ke perangkat ini saja dan alarm akan berbunyi. Lanjutkan?'
      });
      return;
    }
    setSelfTestState({ status: 'sending', message: 'Mengirim uji alarm ke perangkat ini…' });
    const result = await requestSelfTestAlarm();
    if (result.ok) {
      setSelfTestState({
        status: 'done',
        message: 'Uji alarm terkirim ke perangkat ini. Bila tidak berbunyi, periksa izin notifikasi dan mode jangan ganggu.'
      });
      loadHealth();
    } else if (result.reason === 'rate-limited') {
      const menit = result.retryAfter ? Math.max(1, Math.ceil(result.retryAfter / 60)) : null;
      setSelfTestState({
        status: 'error',
        message: `Uji alarm dibatasi agar tidak disalahgunakan. Coba lagi${menit ? ` sekitar ${menit} menit lagi` : ' nanti'}.`
      });
    } else if (result.reason === 'not-registered' || result.reason === 'no-subscription') {
      setSelfTestState({
        status: 'error',
        message: 'Perangkat ini belum terdaftar di server. Daftar ulang notifikasi di bawah, lalu coba lagi.'
      });
      loadHealth();
    } else {
      setSelfTestState({
        status: 'error',
        message: result.message || 'Uji alarm gagal dikirim. Periksa koneksi lalu coba lagi.'
      });
    }
  };

  const handleReregister = async () => {
    setReregisterState({ status: 'saving', message: 'Mendaftarkan ulang perangkat ini…' });
    try {
      const result = onReregister
        ? await onReregister()
        : await onSave?.(normalizeNotificationPreferences(draft));
      if (result?.ok) {
        setReregisterState({
          status: 'done',
          message: result.message || 'Perangkat ini terdaftar ulang. Peringatan berikutnya memakai pendaftaran terbaru.'
        });
        loadHealth();
        loadHistory();
      } else {
        setReregisterState({
          status: 'error',
          message: result?.message || 'Daftar ulang belum berhasil. Periksa koneksi dan izin notifikasi, lalu coba lagi.'
        });
      }
    } catch {
      setReregisterState({
        status: 'error',
        message: 'Daftar ulang gagal. Periksa koneksi lalu coba lagi.'
      });
    }
  };

  const needsReregister = healthState.endpointChanged ||
    (healthState.status === 'ok' && healthState.health && !healthState.health.registered);
  const canSelfTest = healthState.status === 'ok' && healthState.health?.registered;

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(15, 23, 42, 0.75)',
        backdropFilter: 'blur(8px)',
        WebkitBackdropFilter: 'blur(8px)',
        zIndex: 9999,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '0.75rem',
        animation: 'fadeIn 0.2s cubic-bezier(0.16, 1, 0.3, 1)'
      }}
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Pengaturan Notifikasi"
        tabIndex={-1}
        className="flat-card"
        style={{
          width: '100%',
          maxWidth: '560px',
          maxHeight: '92vh',
          display: 'flex',
          flexDirection: 'column',
          backgroundColor: 'var(--bg-card)',
          borderRadius: 'var(--radius-lg)',
          overflow: 'hidden',
          boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
          animation: 'slideUp 0.25s cubic-bezier(0.16, 1, 0.3, 1)'
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Kepala modal */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            padding: '1rem 1.15rem',
            borderBottom: 'var(--border-thick)',
            backgroundColor: 'var(--bg-card)',
            gap: '0.75rem'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', minWidth: 0 }}>
            <div
              style={{
                width: '38px',
                height: '38px',
                minWidth: '38px',
                borderRadius: 'var(--radius-sm)',
                backgroundColor: 'var(--color-secondary)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--text-inverse)',
                flexShrink: 0
              }}
            >
              <BellRing size={20} strokeWidth={2.5} />
            </div>
            <div style={{ minWidth: 0 }}>
              <h3 style={{ fontSize: '1.05rem', fontWeight: '800', margin: 0, color: 'var(--text-main)', lineHeight: 1.25 }}>
                Pengaturan Notifikasi
              </h3>
              <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', margin: '2px 0 0 0', fontWeight: '500', lineHeight: 1.3 }}>
                {notificationsEnabled
                  ? 'Notifikasi perangkat ini aktif.'
                  : 'Notifikasi belum aktif — pengaturan tetap bisa disimpan di perangkat ini.'}
              </p>
            </div>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="Tutup pengaturan notifikasi"
            title="Tutup"
            className="flat-btn-secondary"
            style={{ minWidth: '36px', minHeight: '36px', padding: '0', flexShrink: 0 }}
          >
            <X size={16} strokeWidth={2.5} />
          </button>
        </div>

        {/* Isi modal */}
        <div style={{ overflowY: 'auto', padding: '1rem 1.15rem' }}>
          {/* Jenis peringatan */}
          <h4 style={sectionTitleStyle}>
            <BellRing size={15} color="var(--color-secondary)" /> Jenis peringatan
          </h4>
          <p style={hintStyle}>
            Peringatan dikirim untuk lokasi notifikasi
            {notificationCity?.name ? ` (${notificationCity.name})` : location?.name ? ` (${location.name})` : ''} dan lokasi favorit Anda.
            Jenis yang dimatikan tidak akan dikirim ke perangkat ini.
            {location?.isGps && !gpsIsNotificationCity
              ? ' Lokasi GPS yang sedang ditampilkan hanya tersimpan di perangkat ini dan tidak dikirim ke server notifikasi, kecuali Anda menjadikannya lokasi notifikasi atau favorit di bawah.'
              : ''}
          </p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem', marginBottom: '1.1rem' }}>
            {NOTIFICATION_TYPES.map((type) => (
              <label
                key={type.key}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '0.75rem',
                  padding: '0.55rem 0.75rem',
                  border: 'var(--border-thick)',
                  borderRadius: 'var(--radius-md)',
                  backgroundColor: draft.types[type.key] ? 'var(--color-secondary-bg)' : 'var(--bg-muted)',
                  cursor: 'pointer'
                }}
              >
                <span style={{ minWidth: 0 }}>
                  <span style={{ display: 'block', fontSize: '0.85rem', fontWeight: '700', color: 'var(--text-main)' }}>
                    {type.label}
                  </span>
                  <span style={{ display: 'block', fontSize: '0.72rem', color: 'var(--text-muted)', fontWeight: '500', lineHeight: 1.35 }}>
                    {type.description}
                  </span>
                </span>
                <input
                  type="checkbox"
                  checked={draft.types[type.key]}
                  onChange={() => toggleType(type.key)}
                  aria-label={`Notifikasi ${type.label}`}
                  style={{ width: '20px', height: '20px', flexShrink: 0, accentColor: 'var(--color-secondary)', cursor: 'pointer' }}
                />
              </label>
            ))}
          </div>

          {/* Jam tenang */}
          <h4 style={sectionTitleStyle}>
            <Moon size={15} color="var(--color-accent)" /> Jam tenang
          </h4>
          <div
            style={{
              padding: '0.65rem 0.75rem',
              border: 'var(--border-thick)',
              borderRadius: 'var(--radius-md)',
              backgroundColor: 'var(--bg-muted)',
              marginBottom: '1.1rem'
            }}
          >
            <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem', cursor: 'pointer' }}>
              <span style={{ fontSize: '0.85rem', fontWeight: '700', color: 'var(--text-main)' }}>
                Aktifkan jam tenang
              </span>
              <input
                type="checkbox"
                checked={draft.quietHours.enabled}
                onChange={(e) => updateQuietHours({ enabled: e.target.checked })}
                aria-label="Aktifkan jam tenang"
                style={{ width: '20px', height: '20px', flexShrink: 0, accentColor: 'var(--color-accent)', cursor: 'pointer' }}
              />
            </label>
            <div style={{ display: 'flex', gap: '0.75rem', marginTop: '0.6rem', flexWrap: 'wrap' }}>
              <label style={{ fontSize: '0.75rem', fontWeight: '700', color: 'var(--text-muted)' }}>
                Mulai
                <input
                  type="time"
                  value={draft.quietHours.start}
                  disabled={!draft.quietHours.enabled}
                  onChange={(e) => updateQuietHours({ start: e.target.value })}
                  aria-label="Jam mulai jam tenang"
                  style={{
                    display: 'block',
                    marginTop: '0.25rem',
                    padding: '0.4rem 0.5rem',
                    border: 'var(--border-thick)',
                    borderRadius: 'var(--radius-sm)',
                    backgroundColor: 'var(--bg-card)',
                    color: 'var(--text-main)',
                    fontSize: '0.85rem',
                    fontWeight: '700'
                  }}
                />
              </label>
              <label style={{ fontSize: '0.75rem', fontWeight: '700', color: 'var(--text-muted)' }}>
                Selesai
                <input
                  type="time"
                  value={draft.quietHours.end}
                  disabled={!draft.quietHours.enabled}
                  onChange={(e) => updateQuietHours({ end: e.target.value })}
                  aria-label="Jam selesai jam tenang"
                  style={{
                    display: 'block',
                    marginTop: '0.25rem',
                    padding: '0.4rem 0.5rem',
                    border: 'var(--border-thick)',
                    borderRadius: 'var(--radius-sm)',
                    backgroundColor: 'var(--bg-card)',
                    color: 'var(--text-main)',
                    fontSize: '0.85rem',
                    fontWeight: '700'
                  }}
                />
              </label>
            </div>
            <p style={{ ...hintStyle, margin: '0.6rem 0 0 0' }}>
              Selama jam tenang, notifikasi non-darurat ditahan. Peringatan darurat
              tsunami dan gempa tetap menembus jam tenang. Namun jenis yang Anda
              matikan di atas tetap tidak dikirim — termasuk gempa atau tsunami
              bila Anda mematikannya.
            </p>
          </div>

          {/* Lokasi GPS presisi (opt-in, lokal) */}
          <h4 style={sectionTitleStyle}>
            <Compass size={15} color="var(--color-secondary)" /> Lokasi GPS presisi
          </h4>
          {gpsLocation ? (
            <>
              <p style={hintStyle}>
                Tersimpan lokal di perangkat ini: {gpsLocation.detail || gpsLocation.name}
                {gpsPositionSummary(gpsLocation) ? ` (${gpsPositionSummary(gpsLocation)})` : ''}.
                {gpsIsNotificationCity
                  ? ' Titik ini adalah lokasi notifikasi Anda karena Anda menjadikannya demikian.'
                  : ' Titik ini belum dikirim ke server notifikasi.'}
                {gpsOutsideIndonesia
                  ? ' Titik ini di luar wilayah Indonesia, jadi tidak bisa dijadikan lokasi notifikasi/favorit.'
                  : ''}
              </p>
              <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.6rem' }}>
                <button
                  type="button"
                  onClick={handleUseGpsForNotifications}
                  disabled={gpsIsNotificationCity || gpsOutsideIndonesia}
                  className="flat-btn-secondary"
                  style={{ minHeight: '38px', padding: '0.45rem 0.85rem', fontWeight: '700', fontSize: '0.8rem' }}
                >
                  <Compass size={15} strokeWidth={2.5} />
                  <span>{gpsIsNotificationCity ? 'GPS sudah jadi lokasi notifikasi' : 'Jadikan GPS lokasi notifikasi'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleClearGps}
                  className="flat-btn-secondary"
                  style={{ minHeight: '38px', padding: '0.45rem 0.85rem', fontWeight: '700', fontSize: '0.8rem', color: 'var(--color-danger)' }}
                >
                  <Trash size={15} strokeWidth={2.2} />
                  <span>Hapus GPS tersimpan</span>
                </button>
              </div>
            </>
          ) : (
            <p style={hintStyle}>
              Belum ada GPS tersimpan. Aktifkan lewat tombol kompas di header; koordinatnya
              tersimpan lokal dan tidak otomatis dikirim ke server notifikasi.
            </p>
          )}
          {gpsMessage ? (
            <p role="status" style={{ ...hintStyle, color: 'var(--text-main)' }}>{gpsMessage}</p>
          ) : null}

          {/* Lokasi favorit */}
          <h4 style={sectionTitleStyle}>
            <Star size={15} color="var(--color-accent)" /> Lokasi favorit ({favorites.length}/{MAX_FAVORITE_LOCATIONS})
          </h4>
          <p style={hintStyle}>
            Selain lokasi notifikasi, peringatan juga dikirim untuk lokasi favorit —
            misalnya rumah keluarga. Klik nama lokasi untuk membuka wilayah itu.
            Favorit tersimpan otomatis di perangkat ini dan dikirim ke server
            notifikasi; menambahkan lokasi GPS saat ini ke favorit berarti
            koordinat GPS itu ikut terkirim.
          </p>
          {favorites.length > 0 ? (
            <ul style={{ listStyle: 'none', margin: '0 0 0.6rem 0', padding: 0, display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
              {favorites.map((favorite) => (
                <li
                  key={`${favorite.name}|${favorite.lat}|${favorite.lon}`}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.5rem',
                    padding: '0.45rem 0.6rem',
                    border: 'var(--border-thick)',
                    borderRadius: 'var(--radius-md)',
                    backgroundColor: 'var(--bg-card)'
                  }}
                >
                  <button
                    type="button"
                    onClick={() => onSelectFavorite?.(favorite)}
                    aria-label={`Pilih lokasi ${favorite.name}`}
                    style={{
                      flex: 1,
                      minWidth: 0,
                      display: 'flex',
                      alignItems: 'center',
                      gap: '0.5rem',
                      background: 'none',
                      border: 'none',
                      padding: '0.2rem 0',
                      cursor: 'pointer',
                      textAlign: 'left',
                      color: 'var(--text-main)'
                    }}
                  >
                    <MapPin size={15} color="var(--color-secondary)" style={{ flexShrink: 0 }} />
                    <span style={{ minWidth: 0 }}>
                      <span style={{ display: 'block', fontSize: '0.85rem', fontWeight: '700', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {favorite.name}
                      </span>
                      {favorite.province ? (
                        <span style={{ display: 'block', fontSize: '0.72rem', color: 'var(--text-muted)', fontWeight: '500' }}>
                          {favorite.province}
                        </span>
                      ) : null}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRemoveFavorite(favorite)}
                    aria-label={`Hapus ${favorite.name} dari favorit`}
                    title="Hapus dari favorit"
                    className="flat-btn-secondary"
                    style={{ minWidth: '34px', minHeight: '34px', padding: '0', flexShrink: 0, color: 'var(--color-danger)' }}
                  >
                    <Trash size={15} strokeWidth={2.2} />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p style={{ ...hintStyle, marginBottom: '0.6rem' }}>Belum ada lokasi favorit.</p>
          )}
          <button
            type="button"
            onClick={handleAddCurrent}
            disabled={currentIsFavorite || favoritesFull}
            className="flat-btn-secondary"
            style={{ minHeight: '38px', padding: '0.45rem 0.85rem', fontWeight: '700', fontSize: '0.8rem' }}
          >
            <Plus size={15} strokeWidth={2.5} />
            <span>
              {currentIsFavorite
                ? 'Lokasi saat ini sudah jadi favorit'
                : favoritesFull
                  ? `Favorit penuh (maks ${MAX_FAVORITE_LOCATIONS})`
                  : `Tambah lokasi saat ini${location?.name ? ` (${location.name})` : ''}`}
            </span>
          </button>
          {favoriteMessage ? (
            <p role="status" style={{ ...hintStyle, margin: '0.5rem 0 0 0', color: 'var(--text-main)' }}>
              {favoriteMessage}
            </p>
          ) : null}

          {/* Kesehatan langganan + uji alarm mandiri */}
          <h4 style={{ ...sectionTitleStyle, marginTop: '1.1rem' }}>
            <HeartPulse size={15} color="var(--color-secondary)" /> Kesehatan langganan perangkat ini
          </h4>
          {healthState.status === 'loading' || healthState.status === 'idle' ? (
            <p style={hintStyle}>Memeriksa pendaftaran perangkat ini di server…</p>
          ) : healthState.status === 'no-subscription' ? (
            <p style={hintStyle}>
              Perangkat ini belum punya langganan push. Aktifkan notifikasi lewat
              tombol lonceng agar peringatan bisa terkirim.
            </p>
          ) : healthState.status === 'error' ? (
            <div>
              <p style={hintStyle}>
                Kesehatan langganan gagal dimuat. Ini tidak membuktikan langganan
                rusak — periksa koneksi lalu coba lagi.
              </p>
              <button
                type="button"
                onClick={loadHealth}
                className="flat-btn-secondary"
                style={{ minHeight: '36px', padding: '0.4rem 0.8rem', fontWeight: '700', fontSize: '0.8rem' }}
              >
                Periksa lagi
              </button>
            </div>
          ) : (
            <div
              style={{
                padding: '0.65rem 0.75rem',
                border: 'var(--border-thick)',
                borderRadius: 'var(--radius-md)',
                backgroundColor: 'var(--bg-muted)',
                marginBottom: '0.6rem'
              }}
            >
              <p style={{ fontSize: '0.82rem', fontWeight: '700', color: 'var(--text-main)', margin: 0, lineHeight: 1.45 }}>
                {healthState.health.registered
                  ? `Terdaftar di server${healthState.health.cityName ? ` untuk ${healthState.health.cityName}` : ''}${healthState.health.locationsCount ? ` (${healthState.health.locationsCount} lokasi)` : ''}.`
                  : 'Tidak terdaftar di server — peringatan push tidak akan sampai ke perangkat ini.'}
              </p>
              <p style={{ ...hintStyle, margin: '0.35rem 0 0 0' }}>
                {healthState.health.lastDeliveredAt
                  ? `Pengiriman berhasil terakhir tercatat ${formatHistoryTime(healthState.health.lastDeliveredAt)}${healthState.health.lastDeliveryKind ? ` (${DELIVERY_KIND_LABELS[healthState.health.lastDeliveryKind] || healthState.health.lastDeliveryKind})` : ''}.`
                  : 'Belum ada pengiriman berhasil yang tercatat untuk perangkat ini. Pencatatan ini baru dimulai, jadi kosong tidak otomatis berarti langganan rusak — gunakan uji alarm di bawah untuk membuktikannya.'}
              </p>
              {healthState.endpointChanged ? (
                <p style={{ ...hintStyle, margin: '0.35rem 0 0 0', color: 'var(--color-danger)', fontWeight: '700' }}>
                  Alamat langganan (endpoint) perangkat ini berubah sejak pendaftaran
                  terakhir, misalnya karena browser merotasinya. Daftar ulang agar
                  server memakai alamat terbaru.
                </p>
              ) : null}
            </div>
          )}

          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={handleSelfTest}
              disabled={!canSelfTest || selfTestState.status === 'sending'}
              className="flat-btn-secondary"
              style={{ minHeight: '38px', padding: '0.45rem 0.85rem', fontWeight: '700', fontSize: '0.8rem' }}
            >
              <Siren size={15} strokeWidth={2.5} />
              <span>
                {selfTestState.status === 'sending'
                  ? 'Mengirim uji…'
                  : selfTestState.status === 'confirm'
                    ? 'Ya, kirim uji alarm sekarang'
                    : 'Uji alarm di perangkat ini'}
              </span>
            </button>
            {needsReregister ? (
              <button
                type="button"
                onClick={handleReregister}
                disabled={reregisterState.status === 'saving'}
                className="flat-btn-primary"
                style={{ minHeight: '38px', padding: '0.45rem 0.85rem', fontWeight: '800', fontSize: '0.8rem' }}
              >
                <RefreshCw size={15} strokeWidth={2.5} />
                <span>{reregisterState.status === 'saving' ? 'Mendaftarkan ulang…' : 'Daftar ulang perangkat ini'}</span>
              </button>
            ) : null}
          </div>
          {!canSelfTest && healthState.status === 'ok' ? (
            <p style={{ ...hintStyle, margin: '0.5rem 0 0 0' }}>
              Uji alarm hanya bisa dikirim ke perangkat yang sudah terdaftar, dan
              hanya ke perangkat ini sendiri (maks 3 kali per jam).
            </p>
          ) : null}
          {selfTestState.message ? (
            <p
              role="status"
              style={{
                ...hintStyle,
                margin: '0.5rem 0 0 0',
                color: selfTestState.status === 'error' ? 'var(--color-danger)' : 'var(--text-main)',
                fontWeight: '600'
              }}
            >
              {selfTestState.message}
            </p>
          ) : null}
          {reregisterState.message ? (
            <p
              role="status"
              style={{
                ...hintStyle,
                margin: '0.5rem 0 0 0',
                color: reregisterState.status === 'error' ? 'var(--color-danger)' : 'var(--text-main)',
                fontWeight: '600'
              }}
            >
              {reregisterState.message}
            </p>
          ) : null}

          {/* Riwayat peringatan */}
          <h4 style={{ ...sectionTitleStyle, marginTop: '1.1rem' }}>
            <History size={15} color="var(--color-primary)" /> Riwayat peringatan perangkat ini
          </h4>
          {historyState.status === 'loading' || historyState.status === 'idle' ? (
            <p style={hintStyle}>Memuat riwayat…</p>
          ) : historyState.status === 'no-subscription' ? (
            <p style={hintStyle}>
              Riwayat belum tersedia karena perangkat ini belum terdaftar menerima
              push. Aktifkan notifikasi terlebih dahulu.
            </p>
          ) : historyState.status === 'error' ? (
            <div>
              <p style={hintStyle}>Riwayat gagal dimuat. Periksa koneksi lalu coba lagi.</p>
              <button
                type="button"
                onClick={loadHistory}
                className="flat-btn-secondary"
                style={{ minHeight: '36px', padding: '0.4rem 0.8rem', fontWeight: '700', fontSize: '0.8rem' }}
              >
                Muat ulang riwayat
              </button>
            </div>
          ) : historyState.status === 'empty' ? (
            <p style={hintStyle}>Belum ada peringatan yang dikirim ke perangkat ini.</p>
          ) : (
            <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
              {historyState.items.map((item, index) => {
                const when = formatHistoryTime(item.createdAt);
                return (
                  <li
                    key={item.id || `${item.createdAt}-${index}`}
                    style={{
                      padding: '0.55rem 0.75rem',
                      border: 'var(--border-thick)',
                      borderRadius: 'var(--radius-md)',
                      backgroundColor: 'var(--bg-muted)'
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' }}>
                      <span style={{ fontSize: '0.82rem', fontWeight: '800', color: 'var(--text-main)' }}>
                        {item.title || TYPE_LABELS[item.type] || 'Peringatan'}
                      </span>
                      {when ? (
                        <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)', fontWeight: '600' }}>{when}</span>
                      ) : null}
                    </div>
                    {item.body ? (
                      <p style={{ fontSize: '0.78rem', color: 'var(--text-main)', margin: '0.25rem 0 0 0', lineHeight: 1.4 }}>
                        {item.body}
                      </p>
                    ) : null}
                    <p style={{ fontSize: '0.7rem', color: 'var(--text-muted)', margin: '0.3rem 0 0 0', fontWeight: '600', lineHeight: 1.4 }}>
                      {[
                        TYPE_LABELS[item.type] || item.type,
                        item.city,
                        item.source ? `Sumber: ${item.source}` : '',
                        item.reason
                      ]
                        .filter(Boolean)
                        .join(' • ')}
                    </p>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Kaki modal: simpan/terapkan */}
        <div
          style={{
            borderTop: 'var(--border-thick)',
            padding: '0.85rem 1.15rem',
            backgroundColor: 'var(--bg-card)'
          }}
        >
          {saveState.message ? (
            <p
              role="status"
              style={{
                fontSize: '0.78rem',
                fontWeight: '600',
                lineHeight: 1.45,
                margin: '0 0 0.6rem 0',
                color: saveState.status === 'error' ? 'var(--color-danger)' : 'var(--color-secondary)'
              }}
            >
              {saveState.message}
            </p>
          ) : !notificationsEnabled ? (
            <p style={{ ...hintStyle, margin: '0 0 0.6rem 0' }}>
              Simpan akan menyimpan pengaturan di perangkat ini. Agar peringatan
              benar-benar terkirim, aktifkan notifikasi lewat tombol lonceng.
            </p>
          ) : null}
          <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={onClose}
              className="flat-btn-secondary"
              style={{ minHeight: '40px', padding: '0.5rem 1rem', fontWeight: '700' }}
            >
              Tutup
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={saveState.status === 'saving'}
              className="flat-btn-primary"
              style={{ minHeight: '40px', padding: '0.5rem 1rem', fontWeight: '800' }}
            >
              <Check size={16} strokeWidth={2.5} />
              <span>{saveState.status === 'saving' ? 'Menyimpan…' : 'Simpan & Terapkan'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
