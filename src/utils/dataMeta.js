import { ageLabel, formatTimeInZone } from './timezone.js';

/**
 * Metadata kepercayaan data yang konsisten untuk semua layanan.
 * Bentuk: { source, fetchedAt, observedAt, stale, error, timezone }
 * - fetchedAt: kapan GeoSiaga berhasil mengambil data dari sumber.
 * - observedAt: waktu pengamatan/penerbitan dari sumber, bila tersedia.
 * - stale: true bila data berasal dari cache lama karena sumber gagal.
 */
export function makeMeta({ source, fetchedAt = null, observedAt = null, stale = false, error = null, timezone = null, sources = null, partial = false, note = null } = {}) {
  return {
    source: source || 'Sumber tidak diketahui',
    fetchedAt: fetchedAt || null,
    observedAt: observedAt || null,
    stale: Boolean(stale),
    error: error || null,
    timezone: timezone || null,
    ...(sources ? { sources } : {}),
    ...(partial ? { partial: true } : {}),
    ...(note ? { note } : {})
  };
}

/** Salin dangkal data lalu tempel metadata, tanpa mengubah objek cache. */
export function withMeta(data, meta) {
  if (Array.isArray(data)) {
    const copy = [...data];
    copy.meta = makeMeta(meta);
    return copy;
  }
  if (data && typeof data === 'object') {
    return { ...data, meta: makeMeta(meta) };
  }
  return data;
}

export function metaOf(data, fallbackSource) {
  if (data?.meta) return makeMeta(data.meta);
  return makeMeta({ source: fallbackSource, error: data ? null : 'Data belum diambil' });
}

/** Gabungkan metadata beberapa sumber: ambil waktu tertua, stale bila ada yang stale. */
export function combineMeta(metas, source) {
  const list = (metas || []).filter(Boolean).map((m) => makeMeta(m));
  const times = list.map((m) => m.fetchedAt).filter(Boolean).sort();
  return makeMeta({
    source: source || list.map((m) => m.source).join(' + '),
    fetchedAt: times[0] || null,
    stale: list.some((m) => m.stale),
    error: list.find((m) => m.error)?.error || null,
    timezone: list.find((m) => m.timezone)?.timezone || null
  });
}

export function describeMeta(meta, now = Date.now()) {
  const m = makeMeta(meta || {});
  const time = formatTimeInZone(m.fetchedAt, m.timezone);
  const age = ageLabel(m.fetchedAt, now);
  if (m.stale) {
    return `Sumber: ${m.source} • data lama${age ? ` (${age})` : ''}${time ? `, terakhir diambil ${time}` : ''}. Sumber sedang bermasalah, angka ini mungkin sudah berubah.`;
  }
  if (m.error && !m.fetchedAt) {
    return `Sumber: ${m.source} • belum diambil`;
  }
  if (time) return `Sumber: ${m.source} • diambil ${time}${age && age !== 'baru saja' ? ` (${age})` : ''}${m.partial ? ' — sebagian sumber bermasalah' : ''}${m.error ? ' — pembaruan terakhir gagal, data ini mungkin lama' : ''}`;
  return `Sumber: ${m.source}`;
}

/** Status ringkas untuk panel status sumber. */
export function sourceStatus(meta) {
  const m = makeMeta(meta || {});
  if (m.stale) return { code: 'stale', label: 'Data lama, sumber bermasalah' };
  if (!m.fetchedAt) return { code: 'error', label: 'Belum diambil' };
  if (m.error) return { code: 'stale', label: 'Pembaruan terakhir gagal' };
  return { code: 'ok', label: 'Termuat' };
}
