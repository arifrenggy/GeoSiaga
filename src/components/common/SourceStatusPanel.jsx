import React, { useState } from 'react';
import { Activity, ChevronDown, ChevronUp } from 'lucide-react';
import { sourceStatus } from '../../utils/dataMeta.js';
import { ageLabel, formatTimeInZone } from '../../utils/timezone.js';

const STATUS_COLOR = {
  ok: '#059669',
  stale: '#d97706',
  error: '#dc2626'
};

/**
 * Panel status sumber data: sumber mana yang terhubung, data lama, atau gagal,
 * beserta waktu terakhir berhasil diambil. Untuk diagnosis saat pengguna melapor.
 * items: [{ name, meta }]
 */
export function SourceStatusPanel({ items = [] }) {
  const [open, setOpen] = useState(false);
  const bermasalah = items.filter((item) => sourceStatus(item.meta).code !== 'ok').length;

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
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem' }}>
          <Activity size={17} color="var(--color-primary)" />
          Status Sumber Data
          <span style={{ fontSize: '0.75rem', fontWeight: '700', color: bermasalah ? '#d97706' : '#059669' }}>
            {bermasalah ? `${bermasalah} sumber terganggu` : 'semua sumber terhubung'}
          </span>
        </span>
        {open ? <ChevronUp size={17} /> : <ChevronDown size={17} />}
      </button>

      {open && (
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
      )}
    </section>
  );
}
