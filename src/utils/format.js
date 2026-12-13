import { formatDateTimeInZone } from './timezone.js';

export function formatDateTime(dateStr, timeZone) {
  if (!dateStr) return '-';
  const date = new Date(dateStr);
  if (Number.isNaN(date.getTime())) return String(dateStr);
  try {
    return new Intl.DateTimeFormat('id-ID', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: timeZone || undefined
    }).format(date);
  } catch {
    return String(dateStr);
  }
}

export function formatRelativeTime(dateStr, now = Date.now()) {
  if (!dateStr) return '';
  const date = new Date(dateStr);
  if (Number.isNaN(date.getTime())) return String(dateStr);
  const diffMin = Math.round((now - date.getTime()) / 60000);
  if (diffMin < 1) return 'Baru saja';
  if (diffMin < 60) return `${diffMin} menit yang lalu`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours} jam yang lalu`;
  return formatDateTime(dateStr);
}

/**
 * Tanggal+jam lengkap pada zona lokasi (WIB/WITA/WIT), bukan selalu WIB.
 * Tanpa timeZone, memakai zona perangkat pengguna.
 */
export function formatFullCurrentDate(date = new Date(), timeZone) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return '-';
  return formatDateTimeInZone(d, timeZone) || '-';
}

export function formatShortDate(dateStr, timeZone) {
  if (!dateStr) return '-';
  const date = new Date(dateStr);
  if (Number.isNaN(date.getTime())) return String(dateStr);
  try {
    return new Intl.DateTimeFormat('id-ID', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      timeZone: timeZone || undefined
    }).format(date);
  } catch {
    return String(dateStr);
  }
}
