import React, { useState } from 'react';
import { ShieldAlert, PhoneCall, Wind, Waves, X, Activity, AlertTriangle } from 'lucide-react';
import { useModalA11y } from '../../hooks/useModalA11y.js';

const EMERGENCY_CONTACTS = [
  {
    number: '112',
    name: 'Panggilan Darurat Nasional',
    desc: 'Gratis: polisi, ambulans, damkar, bencana',
    color: '#ef4444',
    bg: '#fef2f2'
  },
  {
    number: '115',
    name: 'BASARNAS',
    desc: 'Pencarian, pertolongan, dan evakuasi',
    color: '#f97316',
    bg: '#fff7ed'
  },
  {
    number: '119',
    name: 'Ambulans & Kemenkes (PSC 119)',
    desc: 'Darurat medis dan ambulans',
    color: '#10b981',
    bg: '#ecfdf5'
  },
  {
    number: '113',
    name: 'Pemadam Kebakaran (Damkar)',
    desc: 'Kebakaran dan penyelamatan',
    color: '#dc2626',
    bg: '#fef2f2'
  },
  {
    number: '110',
    name: 'Kepolisian RI',
    desc: 'Keamanan dan ketertiban',
    color: '#3b82f6',
    bg: '#eff6ff'
  },
  {
    number: '123',
    name: 'PLN Gangguan Listrik',
    desc: 'Kabel putus, korsleting, listrik padam',
    color: '#f59e0b',
    bg: '#fffbeb'
  }
];

export function EmergencyGuideModal({ isOpen, onClose }) {
  const [activeTab, setActiveTab] = useState('kontak');
  const modalRef = useModalA11y({ isOpen, onClose });

  if (!isOpen) return null;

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
        ref={modalRef}
        role="dialog"
        aria-modal="true"
        aria-label="Tanggap Bencana dan Kontak Darurat"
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
        {/* Modal Header */}
        <div style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          padding: '1rem 1.15rem',
          borderBottom: 'var(--border-thick)',
          backgroundColor: 'var(--bg-card)',
          gap: '0.75rem'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', minWidth: 0 }}>
            <div style={{
              width: '38px',
              height: '38px',
              minWidth: '38px',
              borderRadius: 'var(--radius-sm)',
              backgroundColor: 'var(--color-danger)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#ffffff',
              boxShadow: '0 2px 8px rgba(239, 68, 68, 0.3)',
              flexShrink: 0
            }}>
              <ShieldAlert size={20} strokeWidth={2.5} />
            </div>
            <div style={{ minWidth: 0 }}>
              <h3 style={{ fontSize: '1.05rem', fontWeight: '800', margin: 0, color: 'var(--text-main)', lineHeight: 1.25 }}>
                Tanggap Bencana & Kontak Darurat
              </h3>
              <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', margin: '2px 0 0 0', fontWeight: '500', lineHeight: 1.3 }}>
                Nomor darurat resmi Indonesia
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            aria-label="Tutup"
            className="flat-btn-secondary"
            style={{ minHeight: '44px', minWidth: '44px', padding: '4px', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}
          >
            <X size={18} strokeWidth={2.5} />
          </button>
        </div>

        {/* Tab Navigation with Clean Responsive Touch Bar */}
        <div className="no-scrollbar" style={{
          display: 'flex',
          gap: '0.45rem',
          padding: '0.75rem 0.85rem',
          borderBottom: 'var(--border-thick)',
          backgroundColor: 'var(--bg-muted)',
          overflowX: 'auto',
          overflowY: 'hidden',
          flexShrink: 0,
          alignItems: 'center',
          WebkitOverflowScrolling: 'touch',
          scrollbarWidth: 'none',
          msOverflowStyle: 'none'
        }}>
          
          <button
            onClick={() => setActiveTab('kontak')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.35rem',
              padding: '0.45rem 0.85rem', minHeight: '38px', height: '38px', boxSizing: 'border-box',
              borderRadius: 'var(--radius-sm)',
              fontSize: '0.775rem',
              fontWeight: '800',
              cursor: 'pointer',
              flexShrink: 0,
              border: activeTab === 'kontak' ? '2px solid var(--color-danger)' : 'var(--border-thick)',
              backgroundColor: activeTab === 'kontak' ? 'var(--color-danger)' : 'var(--bg-card)',
              color: activeTab === 'kontak' ? '#ffffff' : 'var(--text-main)',
              whiteSpace: 'nowrap',
              transition: 'all 0.15s ease'
            }}
          >
            <PhoneCall size={14} strokeWidth={2.5} />
            <span>Kontak Darurat</span>
          </button>

          <button
            onClick={() => setActiveTab('gempa')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.35rem',
              padding: '0.45rem 0.85rem', minHeight: '38px', height: '38px', boxSizing: 'border-box',
              borderRadius: 'var(--radius-sm)',
              fontSize: '0.775rem',
              fontWeight: '800',
              cursor: 'pointer',
              flexShrink: 0,
              border: activeTab === 'gempa' ? '2px solid var(--color-accent)' : 'var(--border-thick)',
              backgroundColor: activeTab === 'gempa' ? 'var(--color-accent)' : 'var(--bg-card)',
              color: activeTab === 'gempa' ? '#ffffff' : 'var(--text-main)',
              whiteSpace: 'nowrap',
              transition: 'all 0.15s ease'
            }}
          >
            <Activity size={14} strokeWidth={2.5} />
            <span>Gempa</span>
          </button>

          <button
            onClick={() => setActiveTab('polusi')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.35rem',
              padding: '0.45rem 0.85rem', minHeight: '38px', height: '38px', boxSizing: 'border-box',
              borderRadius: 'var(--radius-sm)',
              fontSize: '0.775rem',
              fontWeight: '800',
              cursor: 'pointer',
              flexShrink: 0,
              border: activeTab === 'polusi' ? '2px solid var(--color-secondary)' : 'var(--border-thick)',
              backgroundColor: activeTab === 'polusi' ? 'var(--color-secondary)' : 'var(--bg-card)',
              color: activeTab === 'polusi' ? '#ffffff' : 'var(--text-main)',
              whiteSpace: 'nowrap',
              transition: 'all 0.15s ease'
            }}
          >
            <Wind size={14} strokeWidth={2.5} />
            <span>Polusi Udara</span>
          </button>

          <button
            onClick={() => setActiveTab('tsunami')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.35rem',
              padding: '0.45rem 0.85rem', minHeight: '38px', height: '38px', boxSizing: 'border-box',
              borderRadius: 'var(--radius-sm)',
              fontSize: '0.775rem',
              fontWeight: '800',
              cursor: 'pointer',
              flexShrink: 0,
              border: activeTab === 'tsunami' ? '2px solid var(--color-primary)' : 'var(--border-thick)',
              backgroundColor: activeTab === 'tsunami' ? 'var(--color-primary)' : 'var(--bg-card)',
              color: activeTab === 'tsunami' ? '#ffffff' : 'var(--text-main)',
              whiteSpace: 'nowrap',
              transition: 'all 0.15s ease'
            }}
          >
            <Waves size={14} strokeWidth={2.5} />
            <span>Tsunami & UV</span>
          </button>

        </div>

        {/* Content Body */}
        <div style={{ flex: 1, overflowY: 'auto', padding: '1rem 1.15rem', backgroundColor: 'var(--bg-card)' }}>
          
          {/* TAB 1: KONTAK DARURAT */}
          {activeTab === 'kontak' && (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: '0.65rem' }}>
              
              {/* Notice Banner */}
              <div style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: '0.5rem',
                padding: '0.75rem 0.85rem',
                borderRadius: 'var(--radius-sm)',
                backgroundColor: 'var(--color-danger-bg)',
                border: '1px solid var(--color-danger)',
                fontSize: '0.775rem',
                color: 'var(--color-danger)',
                fontWeight: '700',
                lineHeight: 1.4
              }}>
                <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: '2px' }} />
                <span>112 gratis dari semua operator, juga saat HP terkunci.</span>
              </div>

              {/* Emergency Contact List */}
              {EMERGENCY_CONTACTS.map((c) => (
                <div
                  key={c.number}
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '0.65rem',
                    padding: '0.75rem 0.9rem',
                    borderRadius: 'var(--radius-md)',
                    backgroundColor: 'var(--bg-muted)',
                    border: 'var(--border-thick)'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flex: '1 1 180px', minWidth: 0 }}>
                    <div style={{
                      width: '42px',
                      height: '42px',
                      minWidth: '42px',
                      borderRadius: 'var(--radius-sm)',
                      backgroundColor: c.color,
                      color: '#ffffff',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: '1.1rem',
                      fontWeight: '800',
                      flexShrink: 0
                    }}>
                      {c.number}
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <strong style={{ fontSize: '0.875rem', color: 'var(--text-main)', display: 'block', lineHeight: 1.25 }}>
                        {c.name}
                      </strong>
                      <span style={{ fontSize: '0.725rem', color: 'var(--text-muted)', fontWeight: '500', display: 'block', marginTop: '2px', lineHeight: 1.3 }}>
                        {c.desc}
                      </span>
                    </div>
                  </div>

                  <a
                    href={'tel:' + c.number}
                    className="flat-btn-primary"
                    style={{
                      minHeight: '34px',
                      padding: '0 0.85rem',
                      fontSize: '0.775rem',
                      fontWeight: '800',
                      textDecoration: 'none',
                      backgroundColor: c.color,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '0.35rem',
                      borderRadius: 'var(--radius-sm)',
                      flexShrink: 0
                    }}
                  >
                    <PhoneCall size={13} strokeWidth={2.5} /> Hubungi
                  </a>
                </div>
              ))}
            </div>
          )}

          {/* TAB 2: MITIGASI GEMPA */}
          {activeTab === 'gempa' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
              <div style={{ padding: '0.85rem 1rem', borderRadius: 'var(--radius-md)', backgroundColor: 'var(--bg-muted)', border: 'var(--border-thick)' }}>
                <h4 style={{ fontSize: '0.925rem', fontWeight: '800', color: 'var(--color-accent)', marginBottom: '0.45rem' }}>
                  1. Saat gempa terasa
                </h4>
                <ul style={{ fontSize: '0.8rem', color: 'var(--text-main)', paddingLeft: '1.15rem', lineHeight: 1.55, fontWeight: '500', margin: 0 }}>
                  <li><strong>Merunduk</strong> ke lantai agar tidak jatuh.</li>
                  <li><strong>Lindungi kepala</strong>: berlindung di bawah meja kokoh, atau tutup kepala dengan tas, bantal, atau lengan.</li>
                  <li><strong>Pegang kaki meja</strong> sampai guncangan berhenti.</li>
                  <li>Jauhi kaca, cermin, lemari tinggi, dan benda yang bisa jatuh.</li>
                </ul>
              </div>

              <div style={{ padding: '0.85rem 1rem', borderRadius: 'var(--radius-md)', backgroundColor: 'var(--bg-muted)', border: 'var(--border-thick)' }}>
                <h4 style={{ fontSize: '0.925rem', fontWeight: '800', color: 'var(--color-danger)', marginBottom: '0.45rem' }}>
                  2. Di gedung bertingkat
                </h4>
                <ul style={{ fontSize: '0.8rem', color: 'var(--text-main)', paddingLeft: '1.15rem', lineHeight: 1.55, fontWeight: '500', margin: 0 }}>
                  <li><strong>Jangan pakai lift.</strong> Pakai tangga darurat.</li>
                  <li>Keluar bergantian, jangan berebut di pintu.</li>
                </ul>
              </div>

              <div style={{ padding: '0.85rem 1rem', borderRadius: 'var(--radius-md)', backgroundColor: 'var(--bg-muted)', border: 'var(--border-thick)' }}>
                <h4 style={{ fontSize: '0.925rem', fontWeight: '800', color: 'var(--color-secondary)', marginBottom: '0.45rem' }}>
                  3. Setelah guncangan berhenti
                </h4>
                <ul style={{ fontSize: '0.8rem', color: 'var(--text-main)', paddingLeft: '1.15rem', lineHeight: 1.55, fontWeight: '500', margin: 0 }}>
                  <li>Matikan kompor gas dan listrik utama agar tidak kebakaran.</li>
                  <li>Ke tempat terbuka, jauh dari tiang listrik, baliho, dan tembok retak.</li>
                  <li>Pantau info gempa susulan resmi dari BMKG.</li>
                </ul>
              </div>
            </div>
          )}

          {/* TAB 3: POLUSI UDARA */}
          {activeTab === 'polusi' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
              <div style={{ padding: '0.85rem 1rem', borderRadius: 'var(--radius-md)', backgroundColor: 'var(--bg-muted)', border: 'var(--border-thick)' }}>
                <h4 style={{ fontSize: '0.925rem', fontWeight: '800', color: 'var(--color-danger)', marginBottom: '0.45rem' }}>
                  Saat udara tidak sehat (AQI di atas 150)
                </h4>
                <ul style={{ fontSize: '0.8rem', color: 'var(--text-main)', paddingLeft: '1.15rem', lineHeight: 1.55, fontWeight: '500', margin: 0 }}>
                  <li><strong>Pakai masker N95, KN95, atau KF94</strong> saat keluar. Masker kain tipis tidak menyaring debu halus PM2.5.</li>
                  <li><strong>Tutup jendela</strong> agar udara kotor tidak masuk rumah.</li>
                  <li><strong>Nyalakan pembersih udara HEPA</strong> bila ada.</li>
                  <li><strong>Kurangi olahraga berat</strong> di dekat jalan ramai, terutama jam sibuk.</li>
                  <li><strong>Anak, lansia, dan penderita asma</strong> sebaiknya tetap di dalam rumah.</li>
                </ul>
              </div>
            </div>
          )}

          {/* TAB 4: TSUNAMI & UV */}
          {activeTab === 'tsunami' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
              <div style={{ padding: '0.85rem 1rem', borderRadius: 'var(--radius-md)', backgroundColor: 'var(--bg-muted)', border: 'var(--border-thick)' }}>
                <h4 style={{ fontSize: '0.925rem', fontWeight: '800', color: 'var(--color-primary)', marginBottom: '0.45rem' }}>
                  Tsunami (pedoman BMKG)
                </h4>
                <ul style={{ fontSize: '0.8rem', color: 'var(--text-main)', paddingLeft: '1.15rem', lineHeight: 1.55, fontWeight: '500', margin: 0 }}>
                  <li><strong>Aturan 20-20-20</strong>: bila gempa terasa lebih dari <strong>20 detik</strong> di pantai, Anda punya waktu sekitar <strong>20 menit</strong> untuk naik ke tempat setinggi minimal <strong>20 meter</strong>.</li>
                  <li>Bila air laut tiba-tiba surut setelah gempa, <strong>SEGERA lari menjauhi pantai</strong> ke bukit atau gedung evakuasi.</li>
                </ul>
              </div>

              <div style={{ padding: '0.85rem 1rem', borderRadius: 'var(--radius-md)', backgroundColor: 'var(--bg-muted)', border: 'var(--border-thick)' }}>
                <h4 style={{ fontSize: '0.925rem', fontWeight: '800', color: 'var(--color-accent)', marginBottom: '0.45rem' }}>
                  Sinar UV sangat kuat (UV 8+)
                </h4>
                <ul style={{ fontSize: '0.8rem', color: 'var(--text-main)', paddingLeft: '1.15rem', lineHeight: 1.55, fontWeight: '500', margin: 0 }}>
                  <li>Pakai tabir surya SPF 30+ tiap 2 jam di luar ruangan.</li>
                  <li>Pakai topi lebar, lengan panjang, dan kacamata anti-UV.</li>
                  <li>Hindari matahari langsung pukul 10.00–15.00 WIB.</li>
                </ul>
              </div>
            </div>
          )}

        </div>

        {/* Responsive Footer */}
        <div style={{
          padding: '0.75rem 1.15rem',
          borderTop: 'var(--border-thick)',
          backgroundColor: 'var(--bg-muted)',
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '0.4rem',
          fontSize: '0.725rem',
          fontWeight: '600',
          color: 'var(--text-muted)'
        }}>
          <span>Sumber pedoman: BNPB, BMKG, Kemenkes RI</span>
          <span style={{ fontWeight: '800', color: 'var(--color-danger)' }}>Bebas Pulsa 112</span>
        </div>
      </div>
    </div>
  );
}

export default EmergencyGuideModal;
