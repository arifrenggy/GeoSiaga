/**
 * Cadangan berkala data push GeoSiaga.
 *
 * Setiap hari (tanggal Asia/Jakarta) file langganan + state disalin ke
 * subfolder backups/ di direktori data yang sama (volume Railway yang sama,
 * jadi ikut persisten). Salinan hari yang sama tidak pernah ditimpa
 * (COPYFILE_EXCL) sehingga pemanggilan berulang dalam sehari idempoten.
 * Retensi terbatas per jenis file; file lain di backups/ — termasuk
 * cadangan pra-migrasi v1 (*.v1-backup.json / *.pre-v2-backup.json) —
 * tidak pernah disentuh karena pola namanya berbeda.
 */

import { constants as fsConstants } from 'node:fs';
import { copyFile, mkdir, readdir, unlink } from 'node:fs/promises';
import { basename, join } from 'node:path';

export const DEFAULT_BACKUP_RETENTION = 7;
const BACKUP_PATTERN = /^(push-subscribers|push-state)\.(\d{4}-\d{2}-\d{2})\.json$/;

/** Tanggal Asia/Jakarta (YYYY-MM-DD) untuk epoch tertentu. */
export function backupDateStamp(now = Date.now()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date(now));
  const get = (type) => parts.find((p) => p.type === type)?.value || '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function backupFileName(sourceFile, now = Date.now()) {
  const base = basename(String(sourceFile || '')).replace(/\.json$/i, '');
  return `${base}.${backupDateStamp(now)}.json`;
}

/**
 * Nama file cadangan harian yang harus dipangkas: per awalan file, simpan
 * `retention` tanggal terbaru. Nama di luar pola (termasuk pra-migrasi v1)
 * tidak pernah masuk daftar pangkas.
 */
export function backupsToPrune(fileNames, retention = DEFAULT_BACKUP_RETENTION) {
  const keep = Number.isInteger(retention) && retention > 0 ? retention : DEFAULT_BACKUP_RETENTION;
  const byPrefix = new Map();
  for (const name of Array.isArray(fileNames) ? fileNames : []) {
    const match = String(name).match(BACKUP_PATTERN);
    if (!match) continue;
    if (!byPrefix.has(match[1])) byPrefix.set(match[1], []);
    byPrefix.get(match[1]).push({ name: String(name), date: match[2] });
  }
  const prune = [];
  for (const entries of byPrefix.values()) {
    entries.sort((a, b) => b.date.localeCompare(a.date));
    prune.push(...entries.slice(keep).map((e) => e.name));
  }
  return prune.sort();
}

/**
 * Buat cadangan hari ini untuk file yang ada, lalu pangkas retensi.
 * Tidak pernah melempar: hasil {created, skipped, pruned, errors} berisi
 * nama file saja (tanpa path/isi) agar aman ditampilkan di status publik.
 */
export async function ensureDailyBackup({
  dataDir,
  files = [],
  now = Date.now(),
  retention = DEFAULT_BACKUP_RETENTION,
  fsImpl = { copyFile, mkdir, readdir, unlink }
} = {}) {
  const result = { created: [], skipped: [], pruned: [], errors: [] };
  if (!dataDir) {
    result.errors.push('direktori data tidak diketahui');
    return result;
  }
  const backupsDir = join(dataDir, 'backups');
  try {
    await fsImpl.mkdir(backupsDir, { recursive: true });
  } catch (err) {
    result.errors.push(`gagal membuat folder backups: ${err?.code || err?.message || 'error'}`);
    return result;
  }

  for (const file of files) {
    const name = backupFileName(file, now);
    try {
      await fsImpl.copyFile(file, join(backupsDir, name), fsConstants.COPYFILE_EXCL);
      result.created.push(name);
    } catch (err) {
      if (err?.code === 'EEXIST') {
        result.skipped.push(name); // cadangan hari ini sudah ada: idempoten
      } else if (err?.code === 'ENOENT') {
        result.skipped.push(name); // file sumber belum ada (belum ada langganan/state)
      } else {
        result.errors.push(`gagal menyalin ${basename(String(file))}: ${err?.code || 'error'}`);
      }
    }
  }

  try {
    const existing = await fsImpl.readdir(backupsDir);
    for (const name of backupsToPrune(existing, retention)) {
      try {
        await fsImpl.unlink(join(backupsDir, name));
        result.pruned.push(name);
      } catch (err) {
        result.errors.push(`gagal memangkas ${name}: ${err?.code || 'error'}`);
      }
    }
  } catch (err) {
    result.errors.push(`gagal membaca folder backups: ${err?.code || 'error'}`);
  }

  return result;
}
