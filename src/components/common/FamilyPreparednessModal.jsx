import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Backpack,
  ExternalLink,
  Hospital,
  Loader2,
  MapPin,
  MessageCircle,
  Phone,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Shield,
  ShieldCheck,
  Siren,
  Trash2,
  Users,
  X
} from 'lucide-react';
import { useModalA11y } from '../../hooks/useModalA11y.js';
import { formatDateTime } from '../../utils/format.js';
import {
  addGoBagItem,
  goBagProgress,
  loadGoBagItems,
  mergeDefaultGoBagItems,
  removeGoBagItem,
  resetGoBagChecks,
  saveGoBagItems,
  toggleGoBagItem
} from '../../utils/goBag.js';
import {
  addFamilyContact,
  buildLocationShareText,
  buildWhatsAppShareUrl,
  formatPhoneDisplay,
  gpsAgeMinutes,
  loadFamilyContacts,
  removeFamilyContact,
  saveFamilyContacts
} from '../../utils/familyContacts.js';
import {
  FACILITIES_COMPLETENESS_NOTE,
  FACILITIES_RADIUS_M,
  fetchNearbyFacilities,
  formatDistanceKm,
  groupFacilitiesByCategory,
  isFacilitiesCenterInIndonesia,
  loadFacilitiesCache,
  saveFacilitiesCache
} from '../../utils/facilities.js';

/**
 * Kesiapsiagaan keluarga (batch 5): checklist tas siaga, kontak keluarga
 * + bagikan lokasi via WhatsApp, dan fasilitas terdekat OpenStreetMap.
 *
 * Komponen ini lazy-load seperti panduan darurat dan ikut precache
 * service worker, jadi checklist + kontak tetap bisa dibuka offline.
 * Data checklist/kontak hanya di localStorage perangkat ini. Fasilitas
 * hanya dicari saat pengguna menekan tombol (koordinat dibulatkan ±100 m
 * dikirim ke server GeoSiaga lalu diteruskan ke Overpass/OpenStreetMap).
 */

const TABS = [
  { id: 'tas', label: 'Tas Siaga', icon: Backpack },
  { id: 'kontak', label: 'Kontak & WhatsApp', icon: Users },
  { id: 'fasilitas', label: 'Fasilitas Terdekat', icon: Hospital }
];

const CATEGORY_ICONS = {
  hospital: Hospital,
  fire_station: Siren,
  police: Shield,
  emergency: MapPin
};

const inputStyle = {
  flex: '1 1 160px',
  minWidth: 0,
  minHeight: '44px',
  padding: '0.55rem 0.75rem',
  borderRadius: 'var(--radius-sm)',
  border: 'var(--border-thick)',
  backgroundColor: 'var(--bg-card)',
  color: 'var(--text-main)',
  fontSize: '1rem',
  fontWeight: '500'
};

const noteBoxStyle = {
  padding: '0.75rem 0.9rem',
  borderRadius: 'var(--radius-md)',
  backgroundColor: 'var(--bg-muted)',
  border: 'var(--border-thick)',
  fontSize: '0.8rem',
  fontWeight: '600',
  color: 'var(--text-main)',
  lineHeight: 1.55
};

export function FamilyPreparednessModal({ isOpen, onClose, location, gpsLocation }) {
  const modalRef = useModalA11y({ isOpen, onClose });
  const [activeTab, setActiveTab] = useState('tas');

  // --- Checklist tas siaga (lokal, offline) ---
  const [items, setItems] = useState(() => loadGoBagItems());
  const [newItemLabel, setNewItemLabel] = useState('');
  const [itemError, setItemError] = useState('');
  const [itemMessage, setItemMessage] = useState('');
  const progress = goBagProgress(items);

  const updateItems = (nextItems, message = '') => {
    setItems(saveGoBagItems(nextItems));
    setItemMessage(message);
  };

  const handleAddItem = (event) => {
    event.preventDefault();
    const result = addGoBagItem(items, newItemLabel);
    if (!result.ok) {
      setItemError(result.message);
      return;
    }
    setItemError('');
    setNewItemLabel('');
    updateItems(result.items, `Item "${result.item.label}" ditambahkan.`);
  };

  // --- Kontak keluarga (lokal) + WhatsApp ---
  const [contacts, setContacts] = useState(() => loadFamilyContacts());
  const [contactName, setContactName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [contactError, setContactError] = useState('');
  const [contactMessage, setContactMessage] = useState('');

  const effectiveGps = gpsLocation || (location?.isGps ? location : null);
  const shareText = useMemo(
    () => buildLocationShareText({ gpsLocation: effectiveGps, city: location }),
    [effectiveGps, location]
  );
  const gpsAge = gpsAgeMinutes(effectiveGps);

  const handleAddContact = (event) => {
    event.preventDefault();
    const result = addFamilyContact(contacts, { name: contactName, phone: contactPhone });
    if (!result.ok) {
      setContactError(result.message);
      setContactMessage('');
      return;
    }
    setContactError('');
    setContactName('');
    setContactPhone('');
    setContacts(saveFamilyContacts(result.contacts));
    setContactMessage(
      result.likelyMobile
        ? `Kontak "${result.contact.name}" tersimpan di perangkat ini.`
        : `Kontak "${result.contact.name}" tersimpan. Catatan: nomor ini tampak bukan nomor seluler, jadi mungkin tidak terdaftar di WhatsApp — GeoSiaga tidak bisa memeriksanya.`
    );
  };

  const handleRemoveContact = (contact) => {
    setContacts(saveFamilyContacts(removeFamilyContact(contacts, contact.id)));
    setContactMessage(`Kontak "${contact.name}" dihapus dari perangkat ini.`);
  };

  // --- Fasilitas terdekat (fetch hanya atas tindakan pengguna) ---
  const [facilityState, setFacilityState] = useState({ status: 'idle', entry: null, error: '' });
  const [expandedGroups, setExpandedGroups] = useState({});
  const locationInIndonesia = isFacilitiesCenterInIndonesia(location?.lat, location?.lon);

  // Saat modal dibuka, tampilkan cache perangkat bila ada (tanpa fetch).
  // Pencarian jaringan hanya terjadi saat tombol ditekan.
  useEffect(() => {
    if (!isOpen) return;
    const cached = loadFacilitiesCache(location?.lat, location?.lon);
    if (cached) {
      setFacilityState({
        status: 'ready',
        entry: { ...cached.entry, fromCache: true, fresh: cached.fresh },
        error: ''
      });
    } else {
      setFacilityState({ status: 'idle', entry: null, error: '' });
    }
    // Hanya saat modal dibuka / lokasi tampilan berganti.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, location?.lat, location?.lon]);

  const handleSearchFacilities = async () => {
    setFacilityState((prev) => ({ ...prev, status: 'loading', error: '' }));
    try {
      const result = await fetchNearbyFacilities(location?.lat, location?.lon);
      saveFacilitiesCache(result);
      setFacilityState({
        status: 'ready',
        entry: { ...result, fromCache: false, fresh: !result.stale },
        error: ''
      });
    } catch (error) {
      setFacilityState((prev) => ({
        status: prev.entry ? 'ready' : 'error',
        entry: prev.entry,
        error: error?.message || 'Pencarian fasilitas gagal. Coba lagi nanti.'
      }));
    }
  };

  if (!isOpen) return null;

  const facilityGroups = facilityState.entry
    ? groupFacilitiesByCategory(facilityState.entry.facilities)
    : [];

  return (
    <div className="modal-overlay animate-fade-in" onClick={onClose}>
      <div
        ref={modalRef}
        role="dialog"
        aria-modal="true"
        aria-label="Kesiapsiagaan keluarga"
        tabIndex={-1}
        className="modal-content animate-scale-up"
        onClick={(e) => e.stopPropagation()}
        style={{
          maxWidth: '580px',
          width: '95%',
          padding: 0,
          maxHeight: '92vh',
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
          borderRadius: 'var(--radius-lg)'
        }}
      >
        {/* Header */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            padding: '1rem 1.15rem',
            borderBottom: 'var(--border-thick)',
            gap: '0.75rem',
            flexShrink: 0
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
                color: '#ffffff',
                flexShrink: 0
              }}
            >
              <Backpack size={20} strokeWidth={2.5} />
            </div>
            <div style={{ minWidth: 0 }}>
              <h3 style={{ fontSize: '1.05rem', fontWeight: '800', margin: 0, color: 'var(--text-main)', lineHeight: 1.25 }}>
                Kesiapsiagaan Keluarga
              </h3>
              <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', margin: '2px 0 0 0', fontWeight: '500', lineHeight: 1.3 }}>
                Tas siaga, kontak keluarga, dan fasilitas terdekat
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Tutup kesiapsiagaan keluarga"
            className="flat-btn-secondary"
            style={{ minHeight: '44px', minWidth: '44px', padding: '4px', flexShrink: 0 }}
          >
            <X size={18} strokeWidth={2.5} />
          </button>
        </div>

        {/* Tab */}
        <div
          className="no-scrollbar"
          style={{
            display: 'flex',
            gap: '0.45rem',
            padding: '0.75rem 0.85rem',
            borderBottom: 'var(--border-thick)',
            backgroundColor: 'var(--bg-muted)',
            overflowX: 'auto',
            flexShrink: 0
          }}
        >
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                aria-pressed={active}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.35rem',
                  padding: '0.45rem 0.85rem',
                  minHeight: '38px',
                  borderRadius: 'var(--radius-sm)',
                  fontSize: '0.775rem',
                  fontWeight: '800',
                  cursor: 'pointer',
                  flexShrink: 0,
                  border: active ? '2px solid var(--color-secondary)' : 'var(--border-thick)',
                  backgroundColor: active ? 'var(--color-secondary)' : 'var(--bg-card)',
                  color: active ? '#ffffff' : 'var(--text-main)',
                  whiteSpace: 'nowrap'
                }}
              >
                <Icon size={14} strokeWidth={2.5} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Isi */}
        <div style={{ flex: 1, overflowY: 'auto', padding: '1rem 1.15rem' }}>
          {activeTab === 'tas' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
              <div style={noteBoxStyle}>
                <span style={{ display: 'flex', alignItems: 'flex-start', gap: '0.45rem' }}>
                  <ShieldCheck size={16} color="var(--color-secondary)" strokeWidth={2.5} style={{ flexShrink: 0, marginTop: '2px' }} />
                  <span>
                    Checklist ini tersimpan hanya di perangkat ini dan tetap bisa dibuka saat
                    offline. Daftar bawaan adalah saran umum — sesuaikan dengan kebutuhan
                    keluarga Anda, dan periksa isi tas secara berkala.
                  </span>
                </span>
              </div>

              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <strong style={{ fontSize: '0.9rem', color: 'var(--text-main)' }}>
                    {progress.checked} dari {progress.total} item siap ({progress.percent}%)
                  </strong>
                  <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="flat-btn-secondary"
                      style={{ minHeight: '38px', padding: '0.4rem 0.7rem', fontSize: '0.775rem', fontWeight: '800' }}
                      onClick={() => updateItems(resetGoBagChecks(items), 'Semua centang dilepas. Item tetap ada di checklist.')}
                    >
                      <RotateCcw size={14} strokeWidth={2.5} /> Reset centang
                    </button>
                    <button
                      type="button"
                      className="flat-btn-secondary"
                      style={{ minHeight: '38px', padding: '0.4rem 0.7rem', fontSize: '0.775rem', fontWeight: '800' }}
                      onClick={() => updateItems(mergeDefaultGoBagItems(items), 'Item bawaan yang hilang dipulihkan; item buatan Anda tidak dihapus.')}
                    >
                      Pulihkan bawaan
                    </button>
                  </div>
                </div>
                <div
                  role="progressbar"
                  aria-valuenow={progress.percent}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label="Progres tas siaga"
                  style={{
                    height: '10px',
                    borderRadius: '999px',
                    backgroundColor: 'var(--bg-muted)',
                    border: 'var(--border-thick)',
                    overflow: 'hidden',
                    marginTop: '0.5rem'
                  }}
                >
                  <div
                    style={{
                      width: `${progress.percent}%`,
                      height: '100%',
                      backgroundColor: 'var(--color-secondary)',
                      transition: 'width 0.2s ease'
                    }}
                  />
                </div>
              </div>

              {items.length === 0 ? (
                <p style={{ margin: 0, fontSize: '0.85rem', fontWeight: '600', color: 'var(--text-muted)', lineHeight: 1.55 }}>
                  Checklist kosong karena semua item dihapus. Tambahkan item sendiri di bawah,
                  atau tekan &quot;Pulihkan bawaan&quot; untuk mengembalikan daftar saran.
                </p>
              ) : (
                <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
                  {items.map((item) => (
                    <li
                      key={item.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.6rem',
                        padding: '0.55rem 0.7rem',
                        borderRadius: 'var(--radius-md)',
                        backgroundColor: 'var(--bg-muted)',
                        border: 'var(--border-thick)'
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={item.checked}
                        onChange={() => updateItems(toggleGoBagItem(items, item.id))}
                        aria-label={`Tandai siap: ${item.label}`}
                        style={{ width: '22px', height: '22px', flexShrink: 0, accentColor: 'var(--color-secondary)' }}
                      />
                      <span style={{ flex: 1, minWidth: 0 }}>
                        <span
                          style={{
                            display: 'block',
                            fontSize: '0.85rem',
                            fontWeight: '700',
                            color: 'var(--text-main)',
                            textDecoration: item.checked ? 'line-through' : 'none',
                            lineHeight: 1.35
                          }}
                        >
                          {item.label}
                        </span>
                        {item.note ? (
                          <span style={{ display: 'block', fontSize: '0.725rem', fontWeight: '500', color: 'var(--text-muted)', lineHeight: 1.35 }}>
                            {item.note}
                          </span>
                        ) : null}
                      </span>
                      <button
                        type="button"
                        onClick={() => updateItems(removeGoBagItem(items, item.id), `Item "${item.label}" dihapus.`)}
                        aria-label={`Hapus item ${item.label}`}
                        className="flat-btn-secondary"
                        style={{ minWidth: '40px', minHeight: '40px', padding: '4px', color: 'var(--color-danger)', flexShrink: 0 }}
                      >
                        <Trash2 size={16} strokeWidth={2.2} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              <form onSubmit={handleAddItem} style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                <input
                  type="text"
                  value={newItemLabel}
                  onChange={(e) => setNewItemLabel(e.target.value)}
                  placeholder="Tambah item sendiri, mis. Susu formula"
                  aria-label="Nama item tas siaga baru"
                  style={inputStyle}
                />
                <button type="submit" className="flat-btn-primary" style={{ minHeight: '44px', padding: '0.55rem 0.95rem', fontSize: '0.85rem', fontWeight: '800' }}>
                  <Plus size={16} strokeWidth={2.5} /> Tambah
                </button>
              </form>
              {itemError ? (
                <p role="alert" style={{ margin: 0, fontSize: '0.82rem', fontWeight: '700', color: 'var(--color-danger)', lineHeight: 1.5 }}>
                  {itemError}
                </p>
              ) : null}
              {itemMessage ? (
                <p role="status" style={{ margin: 0, fontSize: '0.82rem', fontWeight: '600', color: 'var(--text-muted)', lineHeight: 1.5 }}>
                  {itemMessage}
                </p>
              ) : null}
            </div>
          )}

          {activeTab === 'kontak' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
              <div style={noteBoxStyle}>
                <span style={{ display: 'flex', alignItems: 'flex-start', gap: '0.45rem' }}>
                  <ShieldCheck size={16} color="var(--color-secondary)" strokeWidth={2.5} style={{ flexShrink: 0, marginTop: '2px' }} />
                  <span>
                    Nama dan nomor kontak hanya tersimpan di perangkat ini, tidak dikirim ke
                    server GeoSiaga. Tombol WhatsApp hanya membuka WhatsApp dengan teks yang
                    sudah terisi — tidak ada pesan terkirim otomatis; Anda meninjau dan menekan
                    kirim sendiri.
                  </span>
                </span>
              </div>

              <div style={noteBoxStyle}>
                <strong style={{ display: 'block', marginBottom: '0.4rem' }}>Teks yang akan terisi di WhatsApp:</strong>
                <pre
                  style={{
                    margin: 0,
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                    fontFamily: 'inherit',
                    fontSize: '0.8rem',
                    fontWeight: '500',
                    lineHeight: 1.55
                  }}
                >
                  {shareText}
                </pre>
                {effectiveGps && gpsAge !== null && gpsAge > 60 ? (
                  <span style={{ display: 'flex', alignItems: 'flex-start', gap: '0.4rem', marginTop: '0.55rem', color: 'var(--color-accent)', fontWeight: '700' }}>
                    <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: '2px' }} />
                    <span>
                      GPS tersimpan sudah berumur sekitar {Math.round(gpsAge / 60)} jam. Bila Anda
                      sudah berpindah, perbarui lokasi GPS dulu lewat tombol GPS di header agar
                      titik yang dibagikan tidak menyesatkan.
                    </span>
                  </span>
                ) : null}
                {!effectiveGps ? (
                  <span style={{ display: 'block', marginTop: '0.55rem', color: 'var(--text-muted)' }}>
                    Belum ada GPS tersimpan, jadi yang dibagikan adalah kota terpilih (bukan titik
                    persis). Aktifkan GPS lewat tombol GPS di header bila ingin membagikan titik
                    koordinat.
                  </span>
                ) : null}
              </div>

              <a
                href={buildWhatsAppShareUrl({ text: shareText })}
                target="_blank"
                rel="noopener noreferrer"
                className="flat-btn-primary"
                style={{ minHeight: '46px', padding: '0.6rem 1rem', fontSize: '0.875rem', fontWeight: '800', textDecoration: 'none' }}
              >
                <MessageCircle size={17} strokeWidth={2.5} />
                Bagikan lokasi via WhatsApp (pilih kontak di WhatsApp)
              </a>

              <form onSubmit={handleAddContact} style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                <input
                  type="text"
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                  placeholder="Nama, mis. Ibu"
                  aria-label="Nama kontak keluarga"
                  style={{ ...inputStyle, flex: '1 1 130px' }}
                />
                <input
                  type="tel"
                  value={contactPhone}
                  onChange={(e) => setContactPhone(e.target.value)}
                  placeholder="Nomor WA, mis. 0812-3456-7890"
                  aria-label="Nomor WhatsApp kontak keluarga"
                  style={{ ...inputStyle, flex: '1 1 170px' }}
                />
                <button type="submit" className="flat-btn-primary" style={{ minHeight: '44px', padding: '0.55rem 0.95rem', fontSize: '0.85rem', fontWeight: '800' }}>
                  <Plus size={16} strokeWidth={2.5} /> Simpan
                </button>
              </form>
              {contactError ? (
                <p role="alert" style={{ margin: 0, fontSize: '0.82rem', fontWeight: '700', color: 'var(--color-danger)', lineHeight: 1.5 }}>
                  {contactError}
                </p>
              ) : null}
              {contactMessage ? (
                <p role="status" style={{ margin: 0, fontSize: '0.82rem', fontWeight: '600', color: 'var(--text-muted)', lineHeight: 1.5 }}>
                  {contactMessage}
                </p>
              ) : null}

              {contacts.length === 0 ? (
                <p style={{ margin: 0, fontSize: '0.85rem', fontWeight: '600', color: 'var(--text-muted)', lineHeight: 1.55 }}>
                  Belum ada kontak keluarga tersimpan. Simpan kontak terdekat agar saat darurat
                  Anda bisa membagikan lokasi ke mereka dalam sekali ketuk. GeoSiaga hanya
                  memeriksa bentuk nomornya masuk akal; pastikan nomor itu benar-benar terdaftar
                  di WhatsApp.
                </p>
              ) : (
                <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
                  {contacts.map((contact) => (
                    <li
                      key={contact.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.6rem',
                        flexWrap: 'wrap',
                        padding: '0.6rem 0.7rem',
                        borderRadius: 'var(--radius-md)',
                        backgroundColor: 'var(--bg-muted)',
                        border: 'var(--border-thick)'
                      }}
                    >
                      <span style={{ flex: '1 1 140px', minWidth: 0 }}>
                        <span style={{ display: 'block', fontSize: '0.875rem', fontWeight: '800', color: 'var(--text-main)', lineHeight: 1.3 }}>
                          {contact.name}
                        </span>
                        <span style={{ display: 'block', fontSize: '0.75rem', fontWeight: '600', color: 'var(--text-muted)' }}>
                          {formatPhoneDisplay(contact.phone)}
                        </span>
                      </span>
                      <a
                        href={buildWhatsAppShareUrl({ phone: contact.phone, text: shareText })}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flat-btn-primary"
                        style={{ minHeight: '40px', padding: '0.45rem 0.8rem', fontSize: '0.8rem', fontWeight: '800', textDecoration: 'none' }}
                        aria-label={`Kirim lokasi via WhatsApp ke ${contact.name}`}
                      >
                        <MessageCircle size={15} strokeWidth={2.5} /> Kirim lokasi
                      </a>
                      <button
                        type="button"
                        onClick={() => handleRemoveContact(contact)}
                        aria-label={`Hapus kontak ${contact.name}`}
                        className="flat-btn-secondary"
                        style={{ minWidth: '40px', minHeight: '40px', padding: '4px', color: 'var(--color-danger)' }}
                      >
                        <Trash2 size={16} strokeWidth={2.2} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {activeTab === 'fasilitas' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
              <div style={noteBoxStyle}>
                <span style={{ display: 'flex', alignItems: 'flex-start', gap: '0.45rem' }}>
                  <ShieldCheck size={16} color="var(--color-secondary)" strokeWidth={2.5} style={{ flexShrink: 0, marginTop: '2px' }} />
                  <span>
                    Rumah sakit, pemadam kebakaran, dan polisi dalam radius{' '}
                    {FACILITIES_RADIUS_M / 1000} km dari lokasi tampilan Anda (
                    {location?.name || 'lokasi terpilih'}
                    {location?.isGps ? ', titik GPS' : ', kota terpilih'}), dari data
                    OpenStreetMap. Titik kumpul evakuasi/pos tanggap bencana hanya ditampilkan
                    bila memang terpetakan di OpenStreetMap.
                    <span style={{ display: 'block', marginTop: '0.4rem' }}>
                      Privasi: pencarian hanya berjalan saat Anda menekan tombol. Koordinat
                      lokasi tampilan yang dibulatkan ke 3 angka desimal (±100 m) dikirim ke
                      server GeoSiaga lalu diteruskan ke Overpass/OpenStreetMap; koordinat
                      presisi penuh tidak dikirim. Hasil disimpan sebagai cache di perangkat
                      ini.
                    </span>
                  </span>
                </span>
              </div>

              {!locationInIndonesia ? (
                <p role="alert" style={{ margin: 0, fontSize: '0.85rem', fontWeight: '700', color: 'var(--color-danger)', lineHeight: 1.55 }}>
                  Lokasi tampilan Anda berada di luar wilayah Indonesia, jadi fasilitas terdekat
                  tidak dicari. Pilih kota di Indonesia atau perbarui GPS Anda.
                </p>
              ) : (
                <button
                  type="button"
                  onClick={handleSearchFacilities}
                  disabled={facilityState.status === 'loading'}
                  className="flat-btn-primary"
                  style={{ minHeight: '46px', padding: '0.6rem 1rem', fontSize: '0.875rem', fontWeight: '800' }}
                >
                  {facilityState.status === 'loading' ? (
                    <Loader2 size={17} className="animate-spin" />
                  ) : facilityState.entry ? (
                    <RefreshCw size={16} strokeWidth={2.5} />
                  ) : (
                    <Search size={16} strokeWidth={2.5} />
                  )}
                  {facilityState.status === 'loading'
                    ? 'Mencari fasilitas…'
                    : facilityState.entry
                      ? 'Perbarui pencarian fasilitas'
                      : 'Cari fasilitas terdekat'}
                </button>
              )}

              {facilityState.error ? (
                <p role="alert" style={{ margin: 0, fontSize: '0.85rem', fontWeight: '700', color: 'var(--color-danger)', lineHeight: 1.55 }}>
                  {facilityState.error}
                  {facilityState.entry
                    ? ' Hasil tersimpan sebelumnya tetap ditampilkan di bawah dengan waktu ambilnya.'
                    : ''}
                </p>
              ) : null}

              {facilityState.status === 'idle' && locationInIndonesia ? (
                <p style={{ margin: 0, fontSize: '0.85rem', fontWeight: '600', color: 'var(--text-muted)', lineHeight: 1.55 }}>
                  Belum ada hasil tersimpan untuk lokasi ini. Tekan tombol di atas untuk mencari.
                  Dalam keadaan darurat, hubungi <strong>112</strong> — jangan menunggu daftar ini.
                </p>
              ) : null}

              {facilityState.entry ? (
                <>
                  <p style={{ margin: 0, fontSize: '0.78rem', fontWeight: '600', color: 'var(--text-muted)', lineHeight: 1.55 }}>
                    Sumber: {facilityState.entry.source || 'OpenStreetMap (via Overpass API)'} • Data{' '}
                    {formatDateTime(facilityState.entry.fetchedAt)}
                    {facilityState.entry.fromCache ? ' • dari cache perangkat ini' : ''}
                    {facilityState.entry.stale || facilityState.entry.fresh === false
                      ? ' • data tersimpan, mungkin sudah berubah — perbarui pencarian bila ada koneksi'
                      : ''}
                    . Jarak adalah perkiraan garis lurus dari titik lokasi tampilan yang
                    dibulatkan, bukan jarak jalan.
                  </p>

                  {facilityState.entry.facilities.length === 0 ? (
                    <p style={{ margin: 0, fontSize: '0.85rem', fontWeight: '700', color: 'var(--text-main)', lineHeight: 1.55 }}>
                      Tidak ada rumah sakit, pemadam kebakaran, atau kantor polisi yang terpetakan
                      di OpenStreetMap dalam radius {FACILITIES_RADIUS_M / 1000} km dari titik
                      ini. Ini bukan berarti fasilitas itu tidak ada sungguhan — data
                      OpenStreetMap bisa belum lengkap di daerah Anda. Dalam keadaan darurat
                      hubungi <strong>112</strong>.
                    </p>
                  ) : (
                    facilityGroups.map((group) => {
                      const Icon = CATEGORY_ICONS[group.category] || MapPin;
                      const expanded = expandedGroups[group.category] === true;
                      const visible = expanded ? group.items : group.items.slice(0, 5);
                      return (
                        <div key={group.category}>
                          <h4
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: '0.4rem',
                              margin: '0 0 0.5rem 0',
                              fontSize: '0.9rem',
                              fontWeight: '800',
                              color: 'var(--text-main)'
                            }}
                          >
                            <Icon size={16} strokeWidth={2.5} color="var(--color-secondary)" />
                            {group.label} ({group.items.length})
                          </h4>
                          <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
                            {visible.map((facility) => (
                              <li
                                key={facility.id}
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  gap: '0.6rem',
                                  flexWrap: 'wrap',
                                  padding: '0.6rem 0.7rem',
                                  borderRadius: 'var(--radius-md)',
                                  backgroundColor: 'var(--bg-muted)',
                                  border: 'var(--border-thick)'
                                }}
                              >
                                <span style={{ flex: '1 1 180px', minWidth: 0 }}>
                                  <span style={{ display: 'block', fontSize: '0.875rem', fontWeight: '800', color: 'var(--text-main)', lineHeight: 1.3 }}>
                                    {facility.name}
                                  </span>
                                  <span style={{ display: 'block', fontSize: '0.75rem', fontWeight: '600', color: 'var(--text-muted)', lineHeight: 1.4 }}>
                                    {facility.categoryLabel} • ±{formatDistanceKm(facility.distanceKm)}
                                    {facility.address ? ` • ${facility.address}` : ''}
                                  </span>
                                </span>
                                {facility.phone ? (
                                  <a
                                    href={`tel:${facility.phone.replace(/[^\d+]/g, '')}`}
                                    className="flat-btn-secondary"
                                    style={{ minHeight: '40px', padding: '0.45rem 0.75rem', fontSize: '0.8rem', fontWeight: '800', textDecoration: 'none' }}
                                    aria-label={`Telepon ${facility.name}`}
                                  >
                                    <Phone size={14} strokeWidth={2.5} /> Telepon
                                  </a>
                                ) : null}
                                <a
                                  href={facility.mapUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="flat-btn-secondary"
                                  style={{ minHeight: '40px', padding: '0.45rem 0.75rem', fontSize: '0.8rem', fontWeight: '800', textDecoration: 'none' }}
                                  aria-label={`Lihat ${facility.name} di peta OpenStreetMap`}
                                >
                                  <ExternalLink size={14} strokeWidth={2.5} /> Peta
                                </a>
                              </li>
                            ))}
                          </ul>
                          {group.items.length > 5 ? (
                            <button
                              type="button"
                              className="flat-btn-secondary"
                              style={{ minHeight: '38px', padding: '0.4rem 0.75rem', fontSize: '0.775rem', fontWeight: '800', marginTop: '0.45rem' }}
                              onClick={() =>
                                setExpandedGroups((prev) => ({ ...prev, [group.category]: !expanded }))
                              }
                            >
                              {expanded
                                ? 'Tampilkan lebih sedikit'
                                : `Tampilkan semua ${group.items.length} ${group.label.toLowerCase()}`}
                            </button>
                          ) : null}
                        </div>
                      );
                    })
                  )}

                  <p style={{ margin: 0, fontSize: '0.78rem', fontWeight: '600', color: 'var(--text-muted)', lineHeight: 1.55 }}>
                    {facilityState.entry.note || FACILITIES_COMPLETENESS_NOTE} Dalam keadaan
                    darurat hubungi <strong>112</strong>; jangan hanya mengandalkan daftar ini.
                  </p>
                </>
              ) : null}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default FamilyPreparednessModal;
