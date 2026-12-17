import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  LifeBuoy,
  MapPin,
  PhoneCall,
  Share2,
  ShieldAlert,
  Users,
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
  appendSafetyStatus,
  buildEmergencySummary,
  buildSafetyShareText,
  fetchSafetySummary,
  latestSafetyEntry,
  loadSafetyState,
  pendingSafetyEntries,
  realSafetyEntries,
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
 * Hitungan agregat anonim: berapa pengguna GeoSiaga di sekitar lokasi
 * (radius 50 km, 24 jam terakhir) yang terakhir menandai Aman / Butuh
 * Bantuan. Angka 0 ditampilkan apa adanya; gagal memuat dinyatakan
 * gagal, bukan diganti nol.
 */
export function SafetyCounts({ counts, countsError, loading }) {
  return (
    <section
      aria-label="Hitungan status keselamatan sekitar"
      style={{
        border: 'var(--border-thick)',
        borderRadius: 'var(--radius-lg)',
        padding: '0.9rem 1rem',
        display: 'grid',
        gap: '0.6rem'
      }}
    >
      <h3 style={{ margin: 0, fontSize: '1rem', display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
        <Users size={19} /> Kabar orang di sekitar
      </h3>
      {counts ? (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.65rem' }}>
            <div
              style={{
                borderRadius: 'var(--radius-md)',
                backgroundColor: 'var(--color-secondary-bg)',
                border: '1px solid var(--color-secondary)',
                padding: '0.7rem',
                textAlign: 'center'
              }}
            >
              <div style={{ fontSize: '1.9rem', fontWeight: 900, lineHeight: 1.1 }}>{counts.aman}</div>
              <div style={{ fontWeight: 800 }}>orang menandai Aman</div>
            </div>
            <div
              style={{
                borderRadius: 'var(--radius-md)',
                backgroundColor: 'var(--color-danger-bg)',
                border: '1px solid var(--color-danger)',
                padding: '0.7rem',
                textAlign: 'center'
              }}
            >
              <div style={{ fontSize: '1.9rem', fontWeight: 900, lineHeight: 1.1 }}>{counts.butuhBantuan}</div>
              <div style={{ fontWeight: 800 }}>orang Butuh Bantuan</div>
            </div>
          </div>
          <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--text-muted)', lineHeight: 1.5 }}>
            {counts.scope === 'radius'
              ? `Radius ${counts.radiusKm} km dari Anda, ${counts.hours} jam terakhir`
              : `Seluruh Indonesia, ${counts.hours} jam terakhir`}
            {counts.updatedAt ? ` • diperbarui ${formatWaktu(counts.updatedAt)}` : ''}. Ini laporan
            pengguna GeoSiaga saja (kabar terakhir tiap HP), bukan data resmi semua warga. Nama dan
            titik lokasi orang lain tidak ditampilkan.
          </p>
        </>
      ) : (
        <p style={{ margin: 0, fontSize: '0.9rem', color: 'var(--text-muted)', lineHeight: 1.5 }}>
          {loading
            ? 'Memuat hitungan…'
            : countsError ||
              'Hitungan belum termuat. Bukan berarti belum ada yang melapor.'}
        </p>
      )}
    </section>
  );
}

/**
 * Mode Darurat satu layar (bila ada bahaya dekat) sekaligus layar Status
 * Keselamatan (dibuka manual lewat tautan kecil, tanpa panel permanen).
 * Menandai "Saya Aman" untuk kejadian yang sedang tampil menyembunyikan
 * panel/banner kejadian itu di beranda; "Butuh Bantuan" tidak
 * menghilangkan akses darurat.
 */
export function EmergencyMode({
  isOpen,
  onClose,
  variant = 'darurat',
  danger = null,
  location,
  gpsLocation,
  earthquake,
  isOnline,
  onStatusMarked
}) {
  const modalRef = useModalA11y({ isOpen, onClose });
  const [safetyState, setSafetyState] = useState(() => loadSafetyState());
  const [syncing, setSyncing] = useState(false);
  const [message, setMessage] = useState('');
  const [facilities, setFacilities] = useState(null);
  const [facilitiesError, setFacilitiesError] = useState('');
  const [facilitiesLoading, setFacilitiesLoading] = useState(false);
  const [counts, setCounts] = useState(null);
  const [countsError, setCountsError] = useState('');
  const [countsLoading, setCountsLoading] = useState(false);
  const locationRef = useRef(location);
  locationRef.current = location;

  const isEmergency = variant === 'darurat' && Boolean(danger);
  const summary = useMemo(
    () => buildEmergencySummary({ danger, earthquake: danger ? null : earthquake, location }),
    [danger, earthquake, location]
  );
  const latest = latestSafetyEntry(safetyState);
  const pendingCount = pendingSafetyEntries(safetyState).length;
  const history = realSafetyEntries(safetyState).slice(0, 5);
  const others = Array.isArray(danger?.others) ? danger.others : [];

  const loadCounts = useCallback(async () => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setCountsError('Offline, hitungan orang sekitar belum bisa diambil.');
      return null;
    }
    setCountsLoading(true);
    try {
      const point = gpsLocation?.lat && gpsLocation?.lon ? gpsLocation : locationRef.current;
      const result = await fetchSafetySummary({ lat: point?.lat, lon: point?.lon });
      if (result.ok) {
        setCounts(result);
        setCountsError('');
        return result;
      }
      setCountsError(
        result.reason === 'rate-limited'
          ? 'Terlalu sering meminta hitungan. Coba lagi sebentar lagi.'
          : 'Hitungan orang sekitar belum bisa diambil dari server.'
      );
      return null;
    } finally {
      setCountsLoading(false);
    }
  }, [gpsLocation?.lat, gpsLocation?.lon]);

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

  // Buka layar: muat status lokal, sinkronkan antrean lama, ambil hitungan
  // agregat, dan siapkan fasilitas terdekat dari cache perangkat dulu agar
  // tetap berguna saat offline.
  useEffect(() => {
    if (!isOpen) return;
    setMessage('');
    setSafetyState(loadSafetyState());
    runSync().then(() => loadCounts()).catch(() => {});
    loadCounts().catch(() => {});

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
          if (!cached?.entry) setFacilitiesError(error?.message || 'Tempat bantuan terdekat belum bisa dimuat.');
        })
        .finally(() => setFacilitiesLoading(false));
    }
    // location dibaca saat layar dibuka; perubahan kota di belakang modal
    // tidak boleh mengulang pemuatan yang sedang berjalan.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  if (!isOpen) return null;

  const handleStatus = async (status) => {
    triggerHaptic(status === 'aman' ? 30 : [80, 60, 80]);
    const { state, entry } = appendSafetyStatus(loadSafetyState(), {
      status,
      location,
      gpsLocation,
      eventId: danger?.id || null
    });
    if (!entry) return;
    saveSafetyState(state);
    setSafetyState(state);
    // Beri tahu beranda segera: aman menyembunyikan panel kejadian ini,
    // butuh bantuan mempertahankan akses darurat.
    onStatusMarked?.(status, danger);
    const label = SAFETY_STATUSES[status].label;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setMessage(
        `Kabar "${label}" tersimpan di HP ini. Belum terkirim karena offline; terkirim sendiri saat sinyal kembali.`
      );
      return;
    }
    setMessage(`Kabar "${label}" tersimpan di HP ini. Sedang dikirim…`);
    const result = await runSync();
    if (result?.ok) {
      setMessage(`Kabar "${label}" tersimpan dan sudah terkirim.`);
      // Hitungan diperbarui setelah menandai, agar angka terbaru terlihat.
      await loadCounts();
    } else {
      setMessage(
        `Kabar "${label}" tersimpan di HP ini, tapi belum terkirim. Belum diterima server; GeoSiaga mencoba lagi saat sinyal pulih.`
      );
    }
  };

  const shareText = buildSafetyShareText({ entry: latest, location, gpsLocation });
  const shareUrl = buildWhatsAppShareUrl({ text: shareText });
  const nearestFacilities = (facilities?.facilities || []).slice(0, 3);
  const bannerBg = isEmergency ? '#b91c1c' : 'var(--color-primary)';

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
        aria-label={isEmergency ? 'Mode Darurat GeoSiaga' : 'Status Keselamatan GeoSiaga'}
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
          <ShieldAlert size={26} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 900, fontSize: '1.05rem', lineHeight: 1.2 }}>
              {isEmergency ? 'MODE DARURAT' : 'Status Keselamatan'}
            </div>
            <div style={{ fontSize: '0.8rem', opacity: 0.95 }}>
              {isEmergency
                ? 'Tetap tenang. Ikuti langkah di bawah.'
                : 'Tandai kabar Anda dan lihat kabar orang sekitar.'}
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label={isEmergency ? 'Tutup Mode Darurat' : 'Tutup Status Keselamatan'}
            style={{
              background: 'rgba(255,255,255,0.16)',
              color: '#fff',
              border: '1px solid rgba(255,255,255,0.5)',
              borderRadius: 999,
              width: 44,
              height: 44,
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
            {summary.mmiText ? <p style={{ margin: 0, color: 'var(--text-muted)' }}>Guncangan yang mungkin terasa di tempat Anda {summary.mmiText}. MMI mengukur guncangan yang dirasakan orang; makin besar, makin kuat terasa.</p> : null}
            {danger?.scoreText ? (
              <p style={{ margin: 0, fontSize: '0.82rem', fontWeight: 700 }}>{danger.scoreText}</p>
            ) : null}
            <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--text-muted)' }}>{summary.sourceLine}</p>
            {others.length > 0 ? (
              <p style={{ margin: 0, fontSize: '0.85rem', lineHeight: 1.5 }}>
                <strong>Bahaya lain:</strong>{' '}
                {others
                  .map((other) => `${other.headline} (tingkat bahaya perkiraan ${other.score}/100, ${other.tier})`)
                  .join('; ')}
                .
              </p>
            ) : null}
            <p style={{ margin: 0, fontSize: '0.82rem', fontWeight: 700, display: 'flex', gap: '0.35rem', alignItems: 'center' }}>
              {isOnline ? <Wifi size={15} /> : <WifiOff size={15} />}
              {isOnline
                ? 'Online. Kabar Anda bisa terkirim ke server.'
                : 'Offline. Layar ini tetap bisa dipakai; kabar Anda tersimpan di HP dulu.'}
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

          {/* Hitungan orang sekitar */}
          <SafetyCounts counts={counts} countsError={countsError} loading={countsLoading} />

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
              Menekan tombol di atas menyimpan kabar di HP ini. Bila online, kabar dan titik lokasi
              yang dibulatkan (±100 m) terkirim ke server GeoSiaga tanpa nama (id HP anonim), lalu
              ikut terhitung di angka di atas. Tanpa menekan tombol ini, lokasi persis Anda tidak
              dikirim untuk kabar status.
              {danger
                ? ' Menandai Saya Aman menyembunyikan panel ini. Panel muncul lagi hanya bila ada bahaya baru atau kejadian ini memburuk.'
                : ''}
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
                  Kabar terakhir: <strong>{SAFETY_STATUSES[latest.status].label}</strong>,{' '}
                  {formatWaktu(latest.createdAt)} —{' '}
                  {latest.syncedAt
                    ? `terkirim ke server ${formatWaktu(latest.syncedAt)}`
                    : 'belum terkirim (tersimpan di HP ini)'}
                  .
                </span>
              </p>
            ) : (
              <p style={{ margin: 0, fontSize: '0.9rem', color: 'var(--text-muted)' }}>
                Anda belum menandai kabar di HP ini.
              </p>
            )}
            {pendingCount > 0 ? (
              <button
                onClick={async () => {
                  const result = await runSync();
                  if (result?.ok) await loadCounts();
                }}
                disabled={syncing || !isOnline}
                className="flat-btn-secondary"
                style={{ minHeight: 44, fontWeight: 800 }}
              >
                {syncing ? 'Mengirim…' : `Kirim ulang ${pendingCount} kabar yang belum terkirim`}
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
              <Share2 size={20} /> Kirim kabar via WhatsApp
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
            WhatsApp hanya membuka teks siap kirim. Periksa dulu, lalu kirim sendiri.
          </p>

          {/* Ke mana: fasilitas terdekat */}
          <section aria-label="Fasilitas terdekat" style={{ display: 'grid', gap: '0.5rem' }}>
            <h3 style={{ margin: 0, fontSize: '1rem' }}>Tempat bantuan terdekat</h3>
            {facilitiesLoading && nearestFacilities.length === 0 ? (
              <p style={{ margin: 0, color: 'var(--text-muted)' }}>Mencari tempat bantuan terdekat…</p>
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
                  {facilities.fetchedAt ? ` • diambil ${formatWaktu(facilities.fetchedAt)}` : ''}
                  {facilities.fresh === false ? ' • data tersimpan, mungkin sudah berubah' : ''}
                  {facilities.localFallback ? ' • data lokal wilayah uji' : ''}. Peta ini dibuat sukarelawan,
                  bisa belum lengkap. Saat darurat hubungi 112; jangan hanya mengandalkan daftar ini.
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
                    'Daftar tempat bantuan belum ada di HP ini dan belum bisa dimuat. Bukan berarti tidak ada tempat bantuan. Hubungi 112 atau tanya petugas setempat.'}
                </span>
              </p>
            )}
          </section>

          {/* Riwayat singkat */}
          {history.length > 0 ? (
            <section aria-label="Riwayat status" style={{ display: 'grid', gap: '0.4rem' }}>
              <h3 style={{ margin: 0, fontSize: '1rem' }}>Riwayat kabar Anda</h3>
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
                    {entry.locationLabel ? ` • ${entry.locationLabel}` : ''}
                  </span>
                  <span style={{ color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                    {formatWaktu(entry.createdAt)} • {entry.syncedAt ? 'terkirim' : 'belum terkirim'}
                  </span>
                </div>
              ))}
            </section>
          ) : null}
        </div>
      </div>
    </div>
  );
}
