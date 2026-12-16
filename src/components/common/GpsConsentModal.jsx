import React, { useState } from 'react';
import { X, Compass, ShieldCheck, Trash2, Loader2 } from 'lucide-react';
import { useModalA11y } from '../../hooks/useModalA11y.js';
import { gpsPositionSummary, isInIndonesia, isSamePoint } from '../../utils/gpsLocation.js';

/**
 * Penjelasan privasi SEBELUM izin GPS diminta (opt-in eksplisit).
 * Tombol GPS di header membuka modal ini; geolocation peramban hanya
 * dipanggil setelah pengguna menekan "Gunakan lokasi saat ini".
 */
export function GpsConsentModal({
  isOpen,
  onClose,
  gpsLocation,
  notificationCity,
  gpsLoading,
  gpsStatus,
  gpsError,
  onRequestGps,
  onClearGps
}) {
  const [message, setMessage] = useState('');
  const handleClose = () => {
    // Jangan tutup di tengah pencarian: status tahap harus tetap terlihat
    // dan pengguna tidak menekan permintaan kedua yang tumpang tindih.
    if (!gpsLoading) onClose?.();
  };
  const modalRef = useModalA11y({ isOpen, onClose: handleClose });

  if (!isOpen) return null;

  const gpsIsNotificationCity = Boolean(
    gpsLocation && notificationCity && isSamePoint(gpsLocation, notificationCity)
  );
  const gpsOutsideIndonesia = Boolean(
    gpsLocation && !isInIndonesia(gpsLocation.lat, gpsLocation.lon)
  );

  const handleRequest = async () => {
    setMessage('');
    const result = await onRequestGps?.();
    if (result?.ok) {
      // Tetap terbuka agar akurasi, sumber, dan waktu posisi terbaca.
      setMessage(result.message || 'Lokasi ditemukan.');
    }
    // Gagal: modal tetap terbuka, gpsError dari hook ditampilkan apa adanya.
  };

  const handleClear = () => {
    const result = onClearGps?.();
    setMessage(
      result?.wasNotificationCity
        ? 'Lokasi GPS terhapus dari perangkat ini. Catatan: titik itu sebelumnya Anda jadikan lokasi notifikasi, jadi pendaftaran di server tidak berubah oleh penghapusan lokal ini — pilih kota lain atau ubah di Pengaturan Notifikasi bila ingin menggantinya.'
        : 'Lokasi GPS tersimpan terhapus dari perangkat ini.'
    );
  };

  return (
    <div className="modal-overlay animate-fade-in" onClick={handleClose}>
      <div
        ref={modalRef}
        role="dialog"
        aria-modal="true"
        aria-label="Gunakan lokasi saat ini"
        tabIndex={-1}
        className="modal-content animate-scale-up"
        onClick={(e) => e.stopPropagation()}
        style={{
          maxWidth: '520px',
          width: '95%',
          padding: '1.5rem',
          maxHeight: '90vh',
          overflowY: 'auto',
          display: 'flex',
          flexDirection: 'column',
          gap: '1rem',
          position: 'relative',
          borderRadius: 'var(--radius-lg)'
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: 'var(--border-thick)', paddingBottom: '0.75rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
            <div style={{ padding: '7px', backgroundColor: 'var(--color-secondary-bg)', color: 'var(--color-secondary)', borderRadius: 'var(--radius-sm)' }}>
              <Compass size={19} strokeWidth={2.5} />
            </div>
            <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: '800', color: 'var(--text-main)' }}>
              Gunakan lokasi saat ini
            </h3>
          </div>
          <button onClick={handleClose} disabled={gpsLoading} className="flat-btn-secondary" style={{ padding: '6px', minWidth: '44px', minHeight: '44px' }} aria-label="Tutup penjelasan lokasi GPS">
            <X size={18} />
          </button>
        </div>

        <div style={{ fontSize: '0.85rem', color: 'var(--text-main)', fontWeight: '500', lineHeight: 1.6 }}>
          <p style={{ margin: '0 0 0.6rem 0' }}>
            GeoSiaga akan meminta izin lokasi ke peramban Anda. Lokasi itu dipakai
            untuk jarak yang lebih tepat ke gempa, gunung api, dan titik panas, serta
            perkiraan guncangan di titik Anda.
          </p>
          <ul style={{ margin: 0, paddingLeft: '1.15rem', display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
            <li>
              Koordinat lokasi <strong>tersimpan lokal di perangkat ini</strong> (localStorage)
              dan bisa Anda hapus kapan saja di sini.
            </li>
            <li>
              Koordinat lokasi <strong>tidak dikirim ke server notifikasi GeoSiaga</strong> hanya
              karena GPS aktif. Ia baru dikirim bila Anda sendiri menjadikannya lokasi
              notifikasi atau favorit di Pengaturan Notifikasi.
            </li>
            <li>
              Untuk nama tempat serta cuaca/kualitas udara di titik Anda, koordinat dikirim
              ke OpenStreetMap (Nominatim) dan Open-Meteo saat data dimuat.
            </li>
            <li>
              Pencarian dilakukan bertahap: posisi tersimpan perangkat, lalu GPS
              presisi, lalu lokasi perkiraan jaringan/Wi-Fi. Di dalam ruangan
              prosesnya bisa memakan waktu; status tahapnya ditampilkan di sini.
            </li>
            <li>
              Bila izin ditolak atau semua tahap gagal, lokasi tidak dikarang —
              Anda tetap bisa memilih kota secara manual.
            </li>
          </ul>
        </div>

        {gpsLocation ? (
          <div style={{ padding: '0.75rem 0.9rem', borderRadius: 'var(--radius-md)', backgroundColor: 'var(--bg-muted)', border: 'var(--border-thick)', fontSize: '0.8rem', fontWeight: '600', color: 'var(--text-main)', lineHeight: 1.5 }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
              <ShieldCheck size={15} color="var(--color-secondary)" strokeWidth={2.5} />
              GPS tersimpan di perangkat ini: {gpsLocation.detail || gpsLocation.name}
              {gpsPositionSummary(gpsLocation) ? ` (${gpsPositionSummary(gpsLocation)})` : ''}
            </span>
            {gpsIsNotificationCity ? (
              <span style={{ display: 'block', marginTop: '0.3rem', color: 'var(--text-muted)' }}>
                Titik ini juga lokasi notifikasi Anda karena sebelumnya Anda jadikan demikian.
              </span>
            ) : (
              <span style={{ display: 'block', marginTop: '0.3rem', color: 'var(--text-muted)' }}>
                Titik ini belum dikirim ke server notifikasi. Lokasi notifikasi saat ini:{' '}
                {notificationCity?.name || 'belum dipilih'}.
              </span>
            )}
            {gpsOutsideIndonesia ? (
              <span style={{ display: 'block', marginTop: '0.3rem', color: 'var(--color-accent)' }}>
                Titik ini di luar wilayah Indonesia, jadi tidak bisa dijadikan lokasi
                notifikasi/favorit GeoSiaga.
              </span>
            ) : null}
          </div>
        ) : null}

        {gpsLoading && gpsStatus ? (
          <p role="status" aria-live="polite" style={{ margin: 0, fontSize: '0.85rem', fontWeight: '700', color: 'var(--text-main)', lineHeight: 1.5 }}>
            {gpsStatus}
          </p>
        ) : null}
        {gpsError ? (
          <p role="alert" style={{ margin: 0, fontSize: '0.82rem', fontWeight: '700', color: 'var(--color-danger)', lineHeight: 1.5 }}>
            {gpsError}
          </p>
        ) : null}
        {message ? (
          <p role="status" style={{ margin: 0, fontSize: '0.82rem', fontWeight: '600', color: 'var(--text-main)', lineHeight: 1.5 }}>
            {message}
          </p>
        ) : null}

        <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={handleRequest}
            disabled={gpsLoading}
            className="flat-btn-primary"
            style={{ minHeight: '42px', padding: '0.55rem 1rem', fontWeight: '800', fontSize: '0.85rem' }}
          >
            {gpsLoading ? <Loader2 size={16} className="animate-spin" /> : <Compass size={16} strokeWidth={2.5} />}
            <span>{gpsLoading ? 'Mencari lokasi…' : gpsLocation ? 'Perbarui lokasi GPS' : 'Gunakan lokasi saat ini'}</span>
          </button>
          {gpsLocation ? (
            <button
              type="button"
              onClick={handleClear}
              className="flat-btn-secondary"
              style={{ minHeight: '42px', padding: '0.55rem 1rem', fontWeight: '700', fontSize: '0.85rem', color: 'var(--color-danger)' }}
            >
              <Trash2 size={16} strokeWidth={2.2} />
              <span>Hapus GPS tersimpan</span>
            </button>
          ) : null}
          <button
            type="button"
            onClick={handleClose}
            disabled={gpsLoading}
            className="flat-btn-secondary"
            style={{ minHeight: '42px', padding: '0.55rem 1rem', fontWeight: '700', fontSize: '0.85rem' }}
          >
            {message ? 'Tutup' : 'Batal'}
          </button>
        </div>
      </div>
    </div>
  );
}
