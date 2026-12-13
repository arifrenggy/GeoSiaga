import React from 'react';
import { describeMeta, metaOf } from '../../utils/dataMeta.js';

/**
 * Kaki kartu: sumber + waktu pembaruan + tanda data lama.
 * Setiap angka penting harus bisa dijawab "dari mana, jam berapa, seberapa segar".
 */
export function DataSourceBadge({ data, meta, source }) {
  const resolved = meta || metaOf(data, source);
  const isStale = Boolean(resolved.stale || resolved.partial || resolved.error);
  return (
    <p
      role={resolved.stale ? 'status' : undefined}
      style={{
        fontSize: '0.7rem',
        color: isStale ? '#b45309' : 'var(--text-muted)',
        fontWeight: '600',
        margin: '0.85rem 0 0 0',
        paddingTop: '0.6rem',
        borderTop: '1px dashed var(--border-flat, #e5e7eb)',
        lineHeight: 1.45
      }}
    >
      {describeMeta(resolved)}
      {resolved.note ? ` • ${resolved.note}` : ''}
    </p>
  );
}
