/**
 * Umur deteksi hotspot NASA FIRMS.
 *
 * FIRMS memberi waktu akuisisi satelit sebagai `acqDate` (YYYY-MM-DD) dan
 * `acqTime` (HHMM) dalam UTC. Fungsi di sini murni (tanpa Date.now() implisit
 * selain nilai bawaan parameter) supaya mudah diuji dan tidak mengarang umur
 * untuk data yang tidak valid: hasil tidak valid selalu `null`.
 */

/**
 * Ubah acqDate + acqTime (UTC) menjadi epoch milidetik, atau null bila
 * formatnya tidak dikenal / tanggalnya tidak nyata (mis. 30 Februari).
 *
 * acqTime diterima sebagai "HHMM", "HMM", angka HHMM, atau "HH:MM".
 */
export function parseFirmsAcqEpoch(acqDate, acqTime) {
  if (typeof acqDate !== 'string') return null;
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(acqDate.trim());
  if (!dateMatch) return null;

  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;

  let hour;
  let minute;
  if (typeof acqTime === 'number') {
    if (!Number.isInteger(acqTime) || acqTime < 0 || acqTime > 2359) return null;
    hour = Math.floor(acqTime / 100);
    minute = acqTime % 100;
  } else if (typeof acqTime === 'string') {
    const raw = acqTime.trim();
    const colonMatch = /^(\d{1,2}):(\d{2})$/.exec(raw);
    if (colonMatch) {
      hour = Number(colonMatch[1]);
      minute = Number(colonMatch[2]);
    } else if (/^\d{1,4}$/.test(raw)) {
      const padded = raw.padStart(4, '0');
      hour = Number(padded.slice(0, 2));
      minute = Number(padded.slice(2));
    } else {
      return null;
    }
  } else {
    return null;
  }
  if (hour > 23 || minute > 59) return null;

  const epoch = Date.UTC(year, month - 1, day, hour, minute);
  // Date.UTC menormalisasi tanggal mustahil (30 Feb -> 2 Mar); tolak itu.
  const check = new Date(epoch);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day ||
    check.getUTCHours() !== hour ||
    check.getUTCMinutes() !== minute
  ) {
    return null;
  }
  return epoch;
}

/** Umur deteksi dalam milidetik (bisa negatif bila waktunya di masa depan). */
export function firmsAgeMs(acqDate, acqTime, now = Date.now()) {
  const epoch = parseFirmsAcqEpoch(acqDate, acqTime);
  if (epoch === null || !Number.isFinite(now)) return null;
  return now - epoch;
}

/**
 * Label umur Bahasa Indonesia, mis. "terdeteksi 3 jam lalu".
 * Mengembalikan null bila waktu deteksi tidak valid atau berada di masa
 * depan (jam perangkat mungkin tidak akurat) — pemanggil wajib menampilkan
 * keterangan jujur, bukan umur karangan.
 */
export function firmsAgeLabel(acqDate, acqTime, now = Date.now()) {
  const ageMs = firmsAgeMs(acqDate, acqTime, now);
  if (ageMs === null || ageMs < 0) return null;

  const totalMinutes = Math.floor(ageMs / 60_000);
  if (totalMinutes < 1) return 'baru saja terdeteksi';
  if (totalMinutes < 60) return `terdeteksi ${totalMinutes} menit lalu`;

  const totalHours = Math.floor(totalMinutes / 60);
  if (totalHours < 24) {
    const restMinutes = totalMinutes % 60;
    return restMinutes > 0
      ? `terdeteksi ${totalHours} jam ${restMinutes} menit lalu`
      : `terdeteksi ${totalHours} jam lalu`;
  }

  const totalDays = Math.floor(totalHours / 24);
  const restHours = totalHours % 24;
  return restHours > 0
    ? `terdeteksi ${totalDays} hari ${restHours} jam lalu`
    : `terdeteksi ${totalDays} hari lalu`;
}

/**
 * Teks deteksi lengkap yang jujur untuk satu hotspot, mis.
 * "2026-12-13 04:30 UTC · terdeteksi 3 jam lalu".
 * Waktu tidak valid -> "waktu deteksi tidak diketahui" (tanpa umur karangan).
 */
export function firmsDetectionText(hotspot, now = Date.now()) {
  const epoch = parseFirmsAcqEpoch(hotspot?.acqDate, hotspot?.acqTime);
  if (epoch === null) return 'waktu deteksi tidak diketahui';

  const d = new Date(epoch);
  const pad = (n) => String(n).padStart(2, '0');
  const stamp =
    `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ` +
    `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`;

  const label = firmsAgeLabel(hotspot.acqDate, hotspot.acqTime, now);
  return label ? `${stamp} · ${label}` : `${stamp} · umur deteksi tidak dapat dipastikan`;
}
