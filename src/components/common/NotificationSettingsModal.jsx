import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BellRing, Check, History, MapPin, Moon, Plus, Star, Trash, X } from 'lucide-react';
import {
  MAX_FAVORITE_LOCATIONS,
  NOTIFICATION_TYPES,
  addFavoriteLocation,
  isFavoriteLocation,
  normalizeNotificationPreferences,
  removeFavoriteLocation
} from '../../utils/notificationPrefs.js';
import { fetchAlertHistory } from '../../utils/push.js';
import { useModalA11y } from '../../hooks/useModalA11y.js';

const TYPE_LABELS = Object.fromEntries(NOTIFICATION_TYPES.map((t) => [t.key, t.label]));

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
  preferences,
  favorites = [],
  notificationsEnabled,
  onFavoritesChange,
  onSelectFavorite,
  onSave
}) {
  const [draft, setDraft] = useState(() => normalizeNotificationPreferences(preferences));
  const [favoriteMessage, setFavoriteMessage] = useState('');
  const [saveState, setSaveState] = useState({ status: 'idle', message: '' });
  const [historyState, setHistoryState] = useState({ status: 'idle', items: [] });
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

  // Setiap kali dibuka: samakan draf dengan pengaturan tersimpan, muat
  // riwayat perangkat ini, dan pindahkan fokus ke dalam dialog.
  useEffect(() => {
    if (!isOpen) return;
    setDraft(normalizeNotificationPreferences(preferences));
    setFavoriteMessage('');
    setSaveState({ status: 'idle', message: '' });
    loadHistory();
    // preferences sengaja tidak jadi dependensi: draf tidak boleh tertimpa
    // saat pengguna sedang mengubah toggle.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, loadHistory]);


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
    } else {
      setFavoriteMessage('Lokasi saat ini belum bisa ditambahkan. Pilih kota terlebih dahulu.');
    }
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
            Peringatan dikirim untuk lokasi saat ini
            {location?.name ? ` (${location.name})` : ''} dan lokasi favorit Anda.
            Jenis yang dimatikan tidak akan dikirim ke perangkat ini.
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

          {/* Lokasi favorit */}
          <h4 style={sectionTitleStyle}>
            <Star size={15} color="var(--color-accent)" /> Lokasi favorit ({favorites.length}/{MAX_FAVORITE_LOCATIONS})
          </h4>
          <p style={hintStyle}>
            Selain lokasi saat ini, peringatan juga dikirim untuk lokasi favorit —
            misalnya rumah keluarga. Klik nama lokasi untuk membuka wilayah itu.
            Favorit tersimpan otomatis di perangkat ini.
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
