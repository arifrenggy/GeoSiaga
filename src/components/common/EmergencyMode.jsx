import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  GraduationCap,
  LifeBuoy,
  MapPin,
  PhoneCall,
  Share2,
  ShieldAlert,
  Wifi,
  WifiOff,
  X
} from 'lucide-react';
import { useModalA11y } from '../../hooks/useModalA11y.js';
import {
  fetchNearbyFacilities,
  formatDistanceKm,
  loadFacilitiesCache,
  saveFacilitiesCache
} from '../../utils/facilities.js';
import { buildWhatsAppShareUrl } from '../../utils/familyContacts.js';
import {
  SAFETY_STATUSES,
  TRAINING_LABEL,
  appendSafetyStatus,
  buildEmergencySummary,
  buildSafetyShareText,
  buildTrainingScenario,
  latestSafetyEntry,
  loadSafetyState,
  pendingSafetyEntries,
  saveSafetyState,
  syncSafetyStatus
} from '../../utils/safetyStatus.js';
import { triggerHaptic } from '../../utils/haptics.js';

function formatWaktu(iso) {
  if (!iso || Number.isNaN(Date.parse(iso))) return '';
  try {
    return new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short' }).format(
      new Date(iso)
    );
  } catch {
    return '';
  }
}

/**
 * Mode Darurat satu layar (Siaga Desa Tahap 1) + mode latihan.
 * Latihan hanya berjalan di perangkat yang menekan tombolnya; tidak ada
 * alarm massal dari sini. Semua teks latihan berlabel LATIHAN/SIMULASI.
 */
export function EmergencyMode({ isOpen, onClose, mode = 'darurat', location, gpsLocation, earthquake, isOnline }) {
  const isTraining = mode === 'latihan';
  const modalRef = useModalA11y({ isOpen, onClose });
  const [scenario, setScenario] = useState(null);
  const [safetyState, setSafetyState] = useState(() => loadSafetyState());
  const [syncing, setSyncing] = useState(false);
  const [message, setMessage] = useState('');
  const [facilities, setFacilities] = useState(null);
  const [facilitiesError, setFacilitiesError] = useState('');
  const [facilitiesLoading, setFacilitiesLoading] = useState(false);
  const [trainingSummary, setTrainingSummary] = useState(null);
  const startedAtRef = useRef(null);

  const event = isTraining ? scenario : earthquake;
  const summary = useMemo(
    () => buildEmergencySummary({ earthquake: event, location, isTraining }),
    [event, location, isTraining]
  );
  const latest = latestSafetyEntry(safetyState, { isTraining });
  const pendingCount = pendingSafetyEntries(safetyState).length;
  const history = safetyState.entries.slice(0, 5);

  const runSync = async () => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return null;
    setSyncing(true);
    try {
      const result = await syncSafetyStatus({});
      setSafetyState(result.state);
      return result;
    } finally {
      setSyncing(false);
    }
  };

  // Buka mode: siapkan skenario latihan (bila latihan), muat status lokal,
  // coba sinkronkan antrean lama, dan siapkan fasilitas terdekat dari
  // cache perangkat dulu agar tetap berguna saat offline.
  useEffect(() => {
    if (!isOpen) return;
    setMessage('');
    setTrainingSummary(null);
    setSafetyState(loadSafetyState());
    if (isTraining) {
      const nextScenario = buildTrainingScenario(location);
      setScenario(nextScenario);
      startedAtRef.current = Date.now();
    } else {
      setScenario(null);
      startedAtRef.current = null;
    }
    runSync().catch(() => {});

    const cached = loadFacilitiesCache(location?.lat, location?.lon);
    if (cached?.entry) {
      setFacilities({ ...cached.entry, fresh: cached.fresh });
      setFacilitiesError('');
    } else {
      setFacilities(null);
    }
    if (typeof navigator !== 'undefined' && navigator.onLine && (!cached || !cached.fresh)) {
      setFacilitiesLoading(true);
      fetchNearbyFacilities(location?.lat, location?.lon)
        .then((result) => {
          saveFacilitiesCache(result);
          setFacilities({ ...result, fresh: !result.stale });
          setFacilitiesError('');
        })
        .catch((error) => {
          if (!cached?.entry) setFacilitiesError(error?.message || 'Fasilitas terdekat belum bisa dimuat.');
        })
        .finally(() => setFacilitiesLoading(false));
    }
    // location sengaja dibaca saat mode dibuka; perubahan kota di belakang
    // modal tidak boleh mengulang skenario latihan yang sedang berjalan.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, isTraining]);

  if (!isOpen) return null;

  const handleStatus = async (status) => {
    triggerHaptic(status === 'aman' ? 30 : [80, 60, 80]);
    const { state, entry } = appendSafetyStatus(loadSafetyState(), {
      status,
      location,
      gpsLocation,
      isTraining
    });
    if (!entry) return;
    saveSafetyState(state);
    setSafetyState(state);
    const label = SAFETY_STATUSES[status].label;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setMessage(
        `${isTraining ? `${TRAINING_LABEL}: ` : ''}Status "${label}" tersimpan di HP ini. Belum terkirim karena offline; akan tersinkron saat sinyal kembali.`
      );
      return;
    }
    setMessage(`Status "${label}" tersimpan di HP ini. Mengirim ke server…`);
    const result = await runSync();
    if (result?.ok) {
      setMessage(
        `${isTraining ? `${TRAINING_LABEL}: ` : ''}Status "${label}" tersimpan dan terkirim ke server GeoSiaga.`
      );
    } else {
      setMessage(
        `Status "${label}" tersimpan di HP ini, tetapi belum terkirim ke server. Jangan dianggap sudah diterima; GeoSiaga akan mencoba lagi saat koneksi pulih.`
      );
    }
  };

  const shareText = buildSafetyShareText({ entry: latest, location, gpsLocation, isTraining });
  const shareUrl = buildWhatsAppShareUrl({ text: shareText });
  const nearestFacilities = (facilities?.facilities || []).slice(0, 3);

  const finishTraining = () => {
    const durationSec = startedAtRef.current
      ? Math.max(1, Math.round((Date.now() - startedAtRef.current) / 1000))
      : null;
    setTrainingSummary({
      durationSec,
      statusLabel: latest ? SAFETY_STATUSES[latest.status].label : 'Belum menandai status',
      synced: latest ? Boolean(latest.syncedAt) : false,
      pendingCount
    });
  };

  const bannerBg = isTraining ? '#b45309' : '#b91c1c';

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 10000,
        backgroundColor: 'rgba(2, 6, 23, 0.72)',
        display: 'flex',
        alignItems: 'stretch',
        justifyContent: 'center'
      }}
    >
      <div
        ref={modalRef}
        role="dialog"
        aria-modal="true"
        aria-label={isTraining ? 'Mode latihan simulasi GeoSiaga' : 'Mode Darurat GeoSiaga'}
        tabIndex={-1}
        style={{
          width: 'min(720px, 100%)',
          maxHeight: '100dvh',
          overflowY: 'auto',
          backgroundColor: 'var(--bg-canvas)',
          color: 'var(--text-main)',
          outline: 'none'
        }}
      >
        {/* Spanduk status: label latihan tidak boleh hilang dari layar */}
        <div
          style={{
            position: 'sticky',
            top: 0,
            zIndex: 2,
            background: bannerBg,
            color: '#fff',
            padding: '0.85rem 1rem',
            display: 'flex',
            alignItems: 'center',
            gap: '0.65rem'
          }}
        >
          {isTraining ? <GraduationCap size={26} /> : <ShieldAlert size={26} />}
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 900, fontSize: '1.05rem', lineHeight: 1.2 }}>
              {isTraining ? `${TRAINING_LABEL} — Mode Darurat` : 'MODE DARURAT'}
            </div>
            <div style={{ fontSize: '0.8rem', opacity: 0.95 }}>
              {isTraining
                ? 'Ini latihan di HP Anda saja. Bukan kejadian nyata, bukan alarm untuk orang lain.'
                : 'Satu layar tindakan. Tetap tenang, ikuti langkah di bawah.'}
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label={isTraining ? 'Tutup latihan' : 'Tutup Mode Darurat'}
            style={{
              background: 'rgba(255,255,255,0.16)',
              color: '#fff',
              border: '1px solid rgba(255,255,255,0.5)',
              borderRadius: 999,
              width: 40,
              height: 40,
              display: 'grid',
              placeItems: 'center',
              cursor: 'pointer',
              flexShrink: 0
            }}
          >
            <X size={20} />
          </button>
        </div>

        <div style={{ padding: '1rem', display: 'grid', gap: '1rem' }}>
          {/* Apa yang terjadi */}
          <section aria-label="Kejadian" style={{ display: 'grid', gap: '0.35rem' }}>
            <h2 style={{ margin: 0, fontSize: '1.45rem', lineHeight: 1.25 }}>{summary.headline}</h2>
            {summary.detail ? (
              <p style={{ margin: 0, fontSize: '1rem', fontWeight: 650 }}>{summary.detail}</p>
            ) : null}
            {summary.distanceText ? (
              <p style={{ margin: 0, display: 'flex', gap: '0.4rem', alignItems: 'center', fontWeight: 700 }}>
                <MapPin size={18} color="var(--color-primary)" /> {summary.distanceText}
              </p>
            ) : null}
            {summary.mmiText ? <p style={{ margin: 0, color: 'var(--text-muted)' }}>Guncangan di lokasi Anda {summary.mmiText}.</p> : null}
            <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--text-muted)' }}>{summary.sourceLine}</p>
            <p style={{ margin: 0, fontSize: '0.82rem', fontWeight: 700, display: 'flex', gap: '0.35rem', alignItems: 'center' }}>
              {isOnline ? <Wifi size={15} /> : <WifiOff size={15} />}
              {isOnline
                ? 'Online: status bisa tersinkron ke server.'
                : 'Offline: layar ini dan status aman tetap bekerja dari data tersimpan di HP.'}
            </p>
          </section>

          {/* Langkah tindakan */}
          <section
            aria-label="Langkah tindakan"
            style={{
              backgroundColor: 'var(--bg-muted)',
              border: 'var(--border-thick)',
              borderRadius: 'var(--radius-lg)',
              padding: '0.9rem 1rem'
            }}
          >
            <h3 style={{ margin: '0 0 0.5rem', fontSize: '1rem' }}>Lakukan sekarang</h3>
            <ol style={{ margin: 0, paddingLeft: '1.25rem', display: 'grid', gap: '0.4rem', fontSize: '0.98rem', lineHeight: 1.45 }}>
              {summary.guidance.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ol>
          </section>

          {/* Tombol status besar */}
          <section aria-label="Tandai status keselamatan" style={{ display: 'grid', gap: '0.65rem' }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.65rem' }}>
              <button
                onClick={() => handleStatus('aman')}
                disabled={syncing}
                style={{
                  minHeight: 76,
                  borderRadius: 'var(--radius-lg)',
                  border: 'none',
                  backgroundColor: '#047857',
                  color: '#fff',
                  fontSize: '1.15rem',
                  fontWeight: 900,
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '0.25rem',
                  padding: '0.7rem'
                }}
              >
                <CheckCircle2 size={26} /> Saya Aman
              </button>
              <button
                onClick={() => handleStatus('butuh-bantuan')}
                disabled={syncing}
                style={{
                  minHeight: 76,
                  borderRadius: 'var(--radius-lg)',
                  border: 'none',
                  backgroundColor: '#b91c1c',
                  color: '#fff',
                  fontSize: '1.15rem',
                  fontWeight: 900,
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '0.25rem',
                  padding: '0.7rem'
                }}
              >
                <LifeBuoy size={26} /> Butuh Bantuan
              </button>
            </div>
            <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--text-muted)', lineHeight: 1.45 }}>
              Menekan tombol status menyimpan kabar di HP ini. Bila online, status dan titik lokasi
              yang dibulatkan (±100 m) terkirim ke server GeoSiaga dengan id perangkat anonim.
              Tanpa menekan tombol ini, lokasi presisi Anda tidak dikirim untuk status.
            </p>
            {message ? (
              <p
                role="status"
                style={{
                  margin: 0,
                  padding: '0.7rem 0.85rem',
                  borderRadius: 'var(--radius-md)',
                  backgroundColor: 'var(--color-secondary-bg)',
                  border: '1px solid var(--color-secondary)',
                  fontWeight: 700,
                  lineHeight: 1.45
                }}
              >
                {message}
              </p>
            ) : null}
            {latest ? (
              <p style={{ margin: 0, fontSize: '0.9rem', display: 'flex', gap: '0.4rem', alignItems: 'center', flexWrap: 'wrap' }}>
                <Clock3 size={16} />
                <span>
                  Status terakhir{isTraining ? ` (${TRAINING_LABEL})` : ''}:{' '}
                  <strong>{SAFETY_STATUSES[latest.status].label}</strong>, {formatWaktu(latest.createdAt)} —{' '}
                  {latest.syncedAt
                    ? `terkirim ke server ${formatWaktu(latest.syncedAt)}`
                    : 'belum terkirim, tersimpan di HP ini'}
                  .
                </span>
              </p>
            ) : (
              <p style={{ margin: 0, fontSize: '0.9rem', color: 'var(--text-muted)' }}>
                Belum ada status yang ditandai{isTraining ? ' pada latihan ini' : ''}.
              </p>
            )}
            {pendingCount > 0 ? (
              <button
                onClick={runSync}
                disabled={syncing || !isOnline}
                className="flat-btn-secondary"
                style={{ minHeight: 44, fontWeight: 800 }}
              >
                {syncing ? 'Menyinkronkan…' : `Coba kirim ${pendingCount} status yang belum terkirim`}
              </button>
            ) : null}
          </section>

          {/* Bagikan + telepon darurat */}
          <section style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.65rem' }}>
            <a
              href={shareUrl || '#'}
              target="_blank"
              rel="noreferrer"
              style={{
                minHeight: 56,
                borderRadius: 'var(--radius-lg)',
                backgroundColor: 'var(--color-primary)',
                color: '#fff',
                fontWeight: 900,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '0.45rem',
                textDecoration: 'none',
                padding: '0.6rem',
                textAlign: 'center'
              }}
            >
              <Share2 size={20} /> Bagikan Lokasi via WhatsApp
            </a>
            <a
              href="tel:112"
              style={{
                minHeight: 56,
                borderRadius: 'var(--radius-lg)',
                border: '2px solid var(--color-danger)',
                color: 'var(--color-danger)',
                backgroundColor: 'var(--color-danger-bg)',
                fontWeight: 900,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '0.45rem',
                textDecoration: 'none',
                padding: '0.6rem',
                textAlign: 'center'
              }}
            >
              <PhoneCall size={20} /> Telepon 112
            </a>
          </section>
          <p style={{ margin: '-0.4rem 0 0', fontSize: '0.82rem', color: 'var(--text-muted)' }}>
            Tombol WhatsApp hanya membuka teks siap kirim untuk Anda tinjau; tidak ada pesan terkirim otomatis.
          </p>

          {/* Ke mana: fasilitas terdekat */}
          <section aria-label="Fasilitas terdekat" style={{ display: 'grid', gap: '0.5rem' }}>
            <h3 style={{ margin: 0, fontSize: '1rem' }}>Ke mana bila perlu bantuan</h3>
            {facilitiesLoading && nearestFacilities.length === 0 ? (
              <p style={{ margin: 0, color: 'var(--text-muted)' }}>Mencari fasilitas terdekat…</p>
            ) : nearestFacilities.length > 0 ? (
              <>
                <div style={{ display: 'grid', gap: '0.5rem' }}>
                  {nearestFacilities.map((facility) => (
                    <div
                      key={facility.id}
                      style={{
                        border: 'var(--border-thick)',
                        borderRadius: 'var(--radius-md)',
                        padding: '0.7rem 0.85rem',
                        display: 'flex',
                        justifyContent: 'space-between',
                        gap: '0.75rem',
                        alignItems: 'center'
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 850 }}>{facility.name}</div>
                        <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                          {facility.categoryLabel}
                          {facility.address ? ` • ${facility.address}` : ''}
                        </div>
                      </div>
                      <strong style={{ whiteSpace: 'nowrap' }}>{formatDistanceKm(facility.distanceKm) || ''}</strong>
                    </div>
                  ))}
                </div>
                <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--text-muted)', lineHeight: 1.45 }}>
                  Sumber: {facilities.source || 'OpenStreetMap'}
                  {facilities.fetchedAt ? ` • data diambil ${formatWaktu(facilities.fetchedAt)}` : ''}
                  {facilities.fresh === false ? ' • data tersimpan, mungkin sudah berubah' : ''}
                  {facilities.localFallback ? ' • paket lokal wilayah uji' : ''}. Data peta sukarelawan bisa
                  belum lengkap; dalam keadaan darurat hubungi 112, jangan hanya mengandalkan daftar ini.
                </p>
              </>
            ) : (
              <p
                style={{
                  margin: 0,
                  padding: '0.7rem 0.85rem',
                  borderRadius: 'var(--radius-md)',
                  backgroundColor: 'var(--color-accent-bg)',
                  border: '1px solid var(--color-accent)',
                  lineHeight: 1.45,
                  display: 'flex',
                  gap: '0.5rem'
                }}
              >
                <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
                <span>
                  {facilitiesError ||
                    'Daftar fasilitas terdekat belum tersimpan di HP ini dan belum bisa dimuat. Ini bukan berarti tidak ada fasilitas; hubungi 112 atau tanya petugas setempat.'}
                </span>
              </p>
            )}
          </section>

          {/* Riwayat singkat */}
          {history.length > 0 ? (
            <section aria-label="Riwayat status" style={{ display: 'grid', gap: '0.4rem' }}>
              <h3 style={{ margin: 0, fontSize: '1rem' }}>Riwayat status di HP ini</h3>
              {history.map((entry) => (
                <div
                  key={entry.id}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    gap: '0.75rem',
                    fontSize: '0.88rem',
                    padding: '0.45rem 0',
                    borderBottom: '1px solid var(--border-flat)'
                  }}
                >
                  <span>
                    <strong>{SAFETY_STATUSES[entry.status].label}</strong>
                    {entry.isTraining ? ` • ${TRAINING_LABEL}` : ''}
                    {entry.locationLabel ? ` • ${entry.locationLabel}` : ''}
                  </span>
                  <span style={{ color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                    {formatWaktu(entry.createdAt)} • {entry.syncedAt ? 'terkirim' : 'belum terkirim'}
                  </span>
                </div>
              ))}
            </section>
          ) : null}

          {/* Ringkasan latihan */}
          {isTraining ? (
            <section
              aria-label="Ringkasan latihan"
              style={{
                border: '2px solid #b45309',
                backgroundColor: 'var(--color-accent-bg)',
                borderRadius: 'var(--radius-lg)',
                padding: '0.9rem 1rem',
                display: 'grid',
                gap: '0.55rem'
              }}
            >
              <h3 style={{ margin: 0 }}>{TRAINING_LABEL}: ringkasan</h3>
              {trainingSummary ? (
                <ul style={{ margin: 0, paddingLeft: '1.2rem', lineHeight: 1.55 }}>
                  <li>Durasi latihan: {trainingSummary.durationSec} detik.</li>
                  <li>Status yang ditandai: {trainingSummary.statusLabel}.</li>
                  <li>
                    Sinkronisasi: {trainingSummary.synced ? 'status latihan terkirim dan ditandai latihan di server' : 'belum terkirim, tersimpan di HP ini'}.
                  </li>
                  <li>Latihan ini hanya berjalan di HP Anda; tidak ada alarm yang dikirim ke pengguna lain.</li>
                </ul>
              ) : (
                <p style={{ margin: 0, lineHeight: 1.5 }}>
                  Tandai Saya Aman atau Butuh Bantuan seperti peserta latihan, lalu tekan Selesai Latihan
                  untuk melihat ringkasannya.
                </p>
              )}
              <button
                onClick={finishTraining}
                style={{
                  minHeight: 50,
                  borderRadius: 'var(--radius-md)',
                  border: 'none',
                  backgroundColor: '#b45309',
                  color: '#fff',
                  fontWeight: 900,
                  fontSize: '1rem',
                  cursor: 'pointer'
                }}
              >
                Selesai Latihan
              </button>
            </section>
          ) : null}
        </div>
      </div>
    </div>
  );
}
