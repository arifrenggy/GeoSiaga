import React, { useEffect, useState } from 'react';
import { Activity, ChevronDown, ChevronUp } from 'lucide-react';
import { sourceStatus } from '../../utils/dataMeta.js';
import { normalizeServerHealth, serverHealthSummary } from '../../utils/serverHealth.js';
import { ageLabel, formatDateTimeInZone, formatTimeInZone } from '../../utils/timezone.js';

const STATUS_COLOR = {
  ok: '#059669',
  stale: '#d97706',
  error: '#dc2626'
};

const SERVER_STATUS_COLOR = {
  ok: '#059669',
  gagal: '#dc2626',
  'gagal-berulang': '#dc2626',
  basi: '#d97706',
  'belum-dicek': '#d97706',
  'tidak-dikonfigurasi': '#d97706'
};

function waktuLengkap(iso) {
  if (!iso) return '';
  const formatted = formatDateTimeInZone(iso);
  const age = ageLabel(iso);
  return `${formatted}${age ? ` (${age})` : ''}`;
}

/**
 * Panel status sumber data: sumber mana yang terhubung, data lama, atau gagal,
 * beserta waktu terakhir berhasil diambil. Untuk diagnosis saat pengguna melapor.
 * Saat dibuka, panel juga memuat kesehatan pemantau server (heartbeat watcher
 * + keberhasilan/kegagalan terakhir per sumber + riwayat singkat) dari
 * /api/push/status — dimuat malas hanya saat panel dibuka.
 * items: [{ name, meta }]
 */
export function SourceStatusPanel({ items = [] }) {
  const [open, setOpen] = useState(false);
  const [serverHealth, setServerHealth] = useState({ status: 'idle', health: null });
  const bermasalah = items.filter((item) => sourceStatus(item.meta).code !== 'ok').length;

  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    setServerHealth({ status: 'loading', health: null });
    fetch('/api/push/status', {
      signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout
        ? AbortSignal.timeout(10000)
        : undefined
    })
      .then(async (res) => {
        if (!res.ok) throw new Error(`status ${res.status}`);
        return normalizeServerHealth(await res.json());
      })
      .then((health) => {
        if (!cancelled) {
          setServerHealth(health ? { status: 'ok', health } : { status: 'error', health: null });
        }
      })
      .catch(() => {
        if (!cancelled) setServerHealth({ status: 'error', health: null });
      });
    return () => { cancelled = true; };
  }, [open]);

  const summary = serverHealth.status === 'ok' ? serverHealthSummary(serverHealth.health) : null;

  return (
    <section
      className="flat-card"
      style={{ padding: '1rem 1.25rem', marginBottom: '1.5rem' }}
      aria-label="Status sumber data"
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          width: '100%',
          background: 'none',
          border: 'none',
          cursor: 'pointer',
          padding: 0,
          color: 'var(--text-main)',
          fontWeight: '800',
          fontSize: '0.9rem'
        }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
          <Activity size={17} color="var(--color-primary)" />
          Status Sumber Data
          <span style={{ fontSize: '0.75rem', fontWeight: '700', color: bermasalah ? '#d97706' : '#059669' }}>
            {bermasalah ? `${bermasalah} sumber terganggu` : 'semua sumber terhubung'}
          </span>
          {summary ? (
            <span style={{ fontSize: '0.75rem', fontWeight: '700', color: 'var(--text-muted)' }}>
              • {summary}
            </span>
          ) : null}
        </span>
        {open ? <ChevronUp size={17} /> : <ChevronDown size={17} />}
      </button>

      {open && (
        <>
          <ul style={{ listStyle: 'none', margin: '0.85rem 0 0 0', padding: 0, display: 'grid', gap: '0.5rem' }}>
            {items.map((item) => {
              const status = sourceStatus(item.meta);
              const fetched = item.meta?.fetchedAt;
              const time = formatTimeInZone(fetched, item.meta?.timezone);
              const age = ageLabel(fetched);
              return (
                <li
                  key={item.name}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    gap: '0.75rem',
                    flexWrap: 'wrap',
                    fontSize: '0.8rem',
                    padding: '0.55rem 0.7rem',
                    borderRadius: 'var(--radius-sm)',
                    backgroundColor: 'var(--bg-muted)',
                    border: 'var(--border-thick)'
                  }}
                >
                  <span style={{ fontWeight: '700', color: 'var(--text-main)' }}>{item.name}</span>
                  <span style={{ fontWeight: '600', color: STATUS_COLOR[status.code] }}>
                    {status.label}
                    {time ? ` • terakhir berhasil ${time}${age ? ` (${age})` : ''}` : ''}
                  </span>
                </li>
              );
            })}
          </ul>

          {/* Kesehatan pemantau server (watcher push) */}
          <h4 style={{ fontSize: '0.82rem', fontWeight: '800', margin: '1rem 0 0.4rem 0', color: 'var(--text-main)' }}>
            Pemantau Server (Peringatan Push)
          </h4>
          {serverHealth.status === 'loading' || serverHealth.status === 'idle' ? (
            <p style={{ fontSize: '0.78rem', color: 'var(--text-muted)', margin: 0, fontWeight: '500' }}>
              Memuat status pemantau server…
            </p>
          ) : serverHealth.status === 'error' ? (
            <p style={{ fontSize: '0.78rem', color: '#dc2626', margin: 0, fontWeight: '600' }}>
              Status pemantau server tidak dapat dimuat. Ini tidak membuktikan pemantau
              mati — periksa koneksi lalu buka panel ini lagi.
            </p>
          ) : (
            <>
              <p style={{ fontSize: '0.78rem', color: 'var(--text-main)', margin: '0 0 0.5rem 0', fontWeight: '600', lineHeight: 1.45 }}>
                {serverHealth.health.watcher.label}
                {serverHealth.health.watcher.siklusTerakhirSelesai
                  ? ` • siklus terakhir selesai ${waktuLengkap(serverHealth.health.watcher.siklusTerakhirSelesai)}`
                  : ''}
                {serverHealth.health.watcher.intervalMenit
                  ? ` • cek tiap ${serverHealth.health.watcher.intervalMenit} menit`
                  : ''}
                {serverHealth.health.cadangan.terakhir
                  ? ` • cadangan data push terakhir ${waktuLengkap(serverHealth.health.cadangan.terakhir)}`
                  : ' • cadangan data push belum tercatat'}
                {serverHealth.health.cadangan.kesalahan.length
                  ? ` • kesalahan cadangan: ${serverHealth.health.cadangan.kesalahan.join('; ')}`
                  : ''}
              </p>
              <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: '0.5rem' }}>
                {serverHealth.health.sumber.map((sumber) => (
                  <li
                    key={sumber.id || sumber.nama}
                    style={{
                      fontSize: '0.8rem',
                      padding: '0.55rem 0.7rem',
                      borderRadius: 'var(--radius-sm)',
                      backgroundColor: 'var(--bg-muted)',
                      border: 'var(--border-thick)'
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.75rem', flexWrap: 'wrap' }}>
                      <span style={{ fontWeight: '700', color: 'var(--text-main)' }}>{sumber.nama}</span>
                      <span style={{ fontWeight: '700', color: SERVER_STATUS_COLOR[sumber.status] }}>
                        {sumber.label}
                      </span>
                    </div>
                    <p style={{ fontSize: '0.72rem', color: 'var(--text-muted)', margin: '0.3rem 0 0 0', fontWeight: '500', lineHeight: 1.45 }}>
                      {[
                        sumber.terakhirBerhasil
                          ? `Terakhir berhasil ${waktuLengkap(sumber.terakhirBerhasil)}`
                          : 'Belum pernah berhasil tercatat',
                        sumber.terakhirGagal
                          ? `terakhir gagal ${waktuLengkap(sumber.terakhirGagal)}`
                          : '',
                        sumber.kesalahanTerakhir ? `kesalahan: ${sumber.kesalahanTerakhir}` : ''
                      ].filter(Boolean).join(' • ')}
                    </p>
                    {sumber.riwayat.length > 0 ? (
                      <p
                        aria-label={`Riwayat pemeriksaan ${sumber.nama}`}
                        style={{ fontSize: '0.72rem', color: 'var(--text-muted)', margin: '0.25rem 0 0 0', fontWeight: '600' }}
                      >
                        Riwayat terakhir:{' '}
                        {sumber.riwayat.slice(0, 5).map((h, index) => (
                          <span key={`${h.at}-${index}`} style={{ color: h.ok ? '#059669' : '#dc2626' }}>
                            {h.ok ? 'berhasil' : 'gagal'} {ageLabel(h.at) || ''}
                            {index < Math.min(4, sumber.riwayat.length - 1) ? ' • ' : ''}
                          </span>
                        ))}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ul>
              <p style={{ fontSize: '0.72rem', color: 'var(--text-muted)', margin: '0.5rem 0 0 0', fontWeight: '500', lineHeight: 1.45 }}>
                Sumber per lokasi hanya dicek server bila ada perangkat terdaftar untuk
                lokasi itu, jadi "belum dicek" atau keberhasilan lama tidak otomatis
                berarti sumbernya rusak.
              </p>
            </>
          )}
        </>
      )}
    </section>
  );
}
