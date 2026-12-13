/**
 * Kontak keluarga lokal + bagikan lokasi via WhatsApp (logika murni, teruji).
 *
 * Prinsip privasi (batch 5):
 * - Nama + nomor kontak hanya tersimpan LOKAL di perangkat ini
 *   (localStorage) dan tidak pernah dikirim ke server GeoSiaga.
 * - Tombol WhatsApp hanya membuka tautan wa.me dengan teks yang sudah
 *   terisi. Tidak ada pesan yang terkirim otomatis: pengguna meninjau
 *   teksnya di WhatsApp dan menekan kirim sendiri.
 * - Validasi nomor bersifat longgar dan jujur: GeoSiaga memeriksa bentuk
 *   nomornya masuk akal, tetapi tidak bisa memeriksa apakah nomor itu
 *   benar-benar terdaftar di WhatsApp.
 */

export const FAMILY_CONTACTS_STORAGE_KEY = 'geosiaga_family_contacts';
export const FAMILY_CONTACTS_MAX = 20;
export const CONTACT_NAME_MAX = 60;

/**
 * Normalisasi nomor telepon ke digit internasional untuk wa.me
 * (tanpa "+", mis. "6281234567890").
 *
 * Yang diterima: 08..., 8..., 62..., +62..., 0062..., dan nomor
 * internasional lain berawalan "+" (keluarga di luar negeri). Spasi,
 * tanda hubung, titik, dan kurung diabaikan.
 */
export function normalizePhoneNumber(raw) {
  if (typeof raw !== 'string' && typeof raw !== 'number') {
    return { ok: false, reason: 'empty', message: 'Nomor telepon tidak boleh kosong.' };
  }
  const text = String(raw).trim();
  if (!text) {
    return { ok: false, reason: 'empty', message: 'Nomor telepon tidak boleh kosong.' };
  }
  if (/[a-zA-Z]/.test(text)) {
    return {
      ok: false,
      reason: 'letters',
      message: 'Nomor telepon hanya boleh berisi angka, spasi, tanda hubung, dan awalan +.'
    };
  }

  const hasPlus = text.startsWith('+');
  let digits = text.replace(/\D/g, '');
  if (!digits) {
    return { ok: false, reason: 'empty', message: 'Nomor telepon tidak boleh kosong.' };
  }
  // Awalan panggilan internasional "00" setara "+".
  if (!hasPlus && digits.startsWith('00')) digits = digits.slice(2);

  if (digits.length < 9) {
    return {
      ok: false,
      reason: 'length',
      message:
        'Nomor terlalu pendek untuk nomor WhatsApp. Periksa lagi digitnya (nomor darurat seperti 112 tidak bisa dipakai).'
    };
  }

  let international;
  if (hasPlus || digits.startsWith('62')) {
    international = digits;
  } else if (digits.startsWith('0')) {
    // Nomor Indonesia format lokal: 08... / 021... -> 628... / 6221...
    international = `62${digits.slice(1)}`;
  } else if (digits.startsWith('8')) {
    // Nomor seluler Indonesia tanpa 0 di depan.
    international = `62${digits}`;
  } else {
    return {
      ok: false,
      reason: 'format',
      message:
        'Format nomor tidak dikenali. Gunakan format Indonesia (08...) atau internasional (+62...).'
    };
  }

  if (international.length < 9 || international.length > 15 || international.startsWith('0')) {
    return {
      ok: false,
      reason: 'length',
      message:
        'Panjang nomor tidak masuk akal untuk nomor WhatsApp. Periksa lagi digitnya (nomor darurat seperti 112 tidak bisa dipakai).'
    };
  }
  if (international.startsWith('62')) {
    const subscriber = international.slice(2);
    if (subscriber.startsWith('8')) {
      // Seluler Indonesia: 8 diikuti 7-12 digit (longgar, operator bervariasi).
      if (!/^8\d{7,12}$/.test(subscriber)) {
        return {
          ok: false,
          reason: 'length',
          message: 'Nomor seluler Indonesia tampaknya kurang/kelebihan digit. Periksa lagi nomornya.'
        };
      }
    } else if (subscriber.length < 8 || subscriber.length > 13) {
      return {
        ok: false,
        reason: 'length',
        message: 'Panjang nomor tidak masuk akal. Periksa lagi digitnya.'
      };
    }
  }

  return {
    ok: true,
    digits: international,
    // Perkiraan saja: WhatsApp umumnya nomor seluler. Nomor rumah/kantor
    // tetap diterima (validasi longgar) tetapi ditandai agar UI jujur.
    likelyMobile: /^628\d+$/.test(international) || (!international.startsWith('62') && international.length >= 9),
    display: formatPhoneDisplay(international)
  };
}

/** Tampilan nomor yang mudah dibaca, mis. +62 812-3456-7890. */
export function formatPhoneDisplay(digits) {
  const clean = String(digits || '').replace(/\D/g, '');
  if (!clean) return '';
  if (clean.startsWith('62') && clean.length > 5) {
    const rest = clean.slice(2);
    const groups = [];
    let remaining = rest;
    // Kelompok pertama 3 digit (812), sisanya per 4 digit dari belakang.
    groups.push(remaining.slice(0, 3));
    remaining = remaining.slice(3);
    const tail = [];
    while (remaining.length > 4) {
      tail.unshift(remaining.slice(-4));
      remaining = remaining.slice(0, -4);
    }
    if (remaining) tail.unshift(remaining);
    return `+62 ${[...groups, ...tail].filter(Boolean).join('-')}`;
  }
  return `+${clean}`;
}

function cleanName(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

/**
 * Normalisasi daftar kontak dari sumber apa pun. Kontak dengan nomor
 * tidak valid atau nomor ganda dibuang; bentuk tak dikenali -> [].
 */
export function normalizeFamilyContacts(input) {
  const rawContacts = Array.isArray(input)
    ? input
    : Array.isArray(input?.contacts)
      ? input.contacts
      : null;
  if (!rawContacts) return [];

  const seenPhones = new Set();
  const seenIds = new Set();
  const contacts = [];
  for (const raw of rawContacts) {
    if (!raw || typeof raw !== 'object') continue;
    const name = cleanName(raw.name).slice(0, CONTACT_NAME_MAX);
    const phone = normalizePhoneNumber(raw.phone);
    if (!name || !phone.ok || seenPhones.has(phone.digits)) continue;
    let id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim().slice(0, 80) : '';
    if (!id || seenIds.has(id)) {
      let suffix = contacts.length + 1;
      id = `kontak-${suffix}`;
      while (seenIds.has(id)) {
        suffix += 1;
        id = `kontak-${suffix}`;
      }
    }
    seenIds.add(id);
    seenPhones.add(phone.digits);
    contacts.push({ id, name, phone: phone.digits });
    if (contacts.length >= FAMILY_CONTACTS_MAX) break;
  }
  return contacts;
}

function generateContactId(contacts) {
  const existing = new Set(contacts.map((contact) => contact.id));
  let id = `kontak-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  let counter = 2;
  while (existing.has(id)) {
    id = `${id}-${counter}`;
    counter += 1;
  }
  return id;
}

/** Tambah kontak keluarga dengan validasi nama + nomor yang jujur. */
export function addFamilyContact(contacts, { name, phone } = {}, { id } = {}) {
  const current = normalizeFamilyContacts(contacts);
  const clean = cleanName(name);
  if (!clean) {
    return { ok: false, reason: 'empty-name', message: 'Nama kontak tidak boleh kosong.', contacts: current };
  }
  if (clean.length > CONTACT_NAME_MAX) {
    return {
      ok: false,
      reason: 'name-too-long',
      message: `Nama kontak maksimal ${CONTACT_NAME_MAX} karakter.`,
      contacts: current
    };
  }
  const normalizedPhone = normalizePhoneNumber(phone);
  if (!normalizedPhone.ok) {
    return { ok: false, reason: normalizedPhone.reason, message: normalizedPhone.message, contacts: current };
  }
  if (current.length >= FAMILY_CONTACTS_MAX) {
    return {
      ok: false,
      reason: 'full',
      message: `Daftar kontak sudah berisi ${FAMILY_CONTACTS_MAX} kontak (batas maksimum). Hapus kontak lain dulu.`,
      contacts: current
    };
  }
  const duplicate = current.find((contact) => contact.phone === normalizedPhone.digits);
  if (duplicate) {
    return {
      ok: false,
      reason: 'duplicate',
      message: `Nomor itu sudah tersimpan sebagai "${duplicate.name}".`,
      contacts: current
    };
  }
  const contactId =
    typeof id === 'string' && id && !current.some((contact) => contact.id === id)
      ? id
      : generateContactId(current);
  const contact = { id: contactId, name: clean, phone: normalizedPhone.digits };
  return {
    ok: true,
    contact,
    likelyMobile: normalizedPhone.likelyMobile,
    contacts: [...current, contact]
  };
}

/** Hapus satu kontak berdasarkan id. */
export function removeFamilyContact(contacts, id) {
  return normalizeFamilyContacts(contacts).filter((contact) => contact.id !== id);
}

// --- Teks & tautan bagikan lokasi via WhatsApp ---

function validCoords(point) {
  if (!point || typeof point !== 'object') return null;
  const lat = Number(point.lat);
  const lon = Number(point.lon);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) return null;
  if (!Number.isFinite(lon) || lon < -180 || lon > 180) return null;
  return { lat, lon };
}

export function openStreetMapPointUrl(lat, lon, zoom = 16) {
  const coords = validCoords({ lat, lon });
  if (!coords) return null;
  const la = coords.lat.toFixed(6);
  const lo = coords.lon.toFixed(6);
  return `https://www.openstreetmap.org/?mlat=${la}&mlon=${lo}#map=${zoom}/${la}/${lo}`;
}

function formatSavedAt(savedAt) {
  if (typeof savedAt !== 'string' || Number.isNaN(Date.parse(savedAt))) return null;
  try {
    return new Intl.DateTimeFormat('id-ID', {
      dateStyle: 'medium',
      timeStyle: 'short'
    }).format(new Date(savedAt));
  } catch {
    return null;
  }
}

/**
 * Umur GPS tersimpan dalam menit, atau null bila waktunya tidak diketahui.
 * Dipakai UI untuk memperingatkan GPS lama sebelum dibagikan.
 */
export function gpsAgeMinutes(gpsLocation, now = Date.now()) {
  if (!gpsLocation?.savedAt || Number.isNaN(Date.parse(gpsLocation.savedAt))) return null;
  return Math.max(0, Math.round((now - Date.parse(gpsLocation.savedAt)) / 60000));
}

/**
 * Teks pesan lokasi yang akan terisi di WhatsApp (pengguna meninjau dan
 * mengirimnya sendiri).
 * - Ada GPS tersimpan: koordinat + tautan peta + waktu GPS disimpan,
 *   agar penerima tahu titik itu dari kapan.
 * - Tidak ada GPS: kota terpilih, ditegaskan bukan titik persis.
 */
export function buildLocationShareText({ gpsLocation, city } = {}) {
  const gpsCoords = validCoords(gpsLocation);
  if (gpsCoords) {
    const lines = [
      'Halo, saya membagikan lokasi saya untuk berjaga-jaga (dari GeoSiaga).',
      `Koordinat GPS saya: ${gpsCoords.lat.toFixed(6)}, ${gpsCoords.lon.toFixed(6)}`
    ];
    const accuracy = Number(gpsLocation.accuracy);
    if (Number.isFinite(accuracy) && accuracy > 0) {
      lines.push(`Perkiraan akurasi GPS: ±${Math.round(accuracy)} meter.`);
    }
    const savedAt = formatSavedAt(gpsLocation.savedAt);
    if (savedAt) lines.push(`Titik GPS ini tersimpan pada ${savedAt}.`);
    lines.push(`Peta: ${openStreetMapPointUrl(gpsCoords.lat, gpsCoords.lon)}`);
    lines.push('Mohon balas pesan ini bila sudah menerima. Terima kasih.');
    return lines.join('\n');
  }

  const cityCoords = validCoords(city);
  const cityName = cleanName(city?.name);
  if (cityName) {
    const province = cleanName(city?.province);
    const where = province && province !== cityName ? `${cityName}, ${province}` : cityName;
    const lines = [
      'Halo, saya membagikan lokasi saya untuk berjaga-jaga (dari GeoSiaga).',
      `Saya berada di sekitar ${where}. Ini kota yang saya pilih di GeoSiaga, bukan titik GPS persis.`
    ];
    if (cityCoords) {
      lines.push(`Peta perkiraan area: ${openStreetMapPointUrl(cityCoords.lat, cityCoords.lon, 12)}`);
    }
    lines.push('Mohon balas pesan ini bila sudah menerima. Terima kasih.');
    return lines.join('\n');
  }

  return [
    'Halo, saya membagikan kabar untuk berjaga-jaga (dari GeoSiaga).',
    'Lokasi persis saya belum tersedia di GeoSiaga.',
    'Mohon balas pesan ini bila sudah menerima. Terima kasih.'
  ].join('\n');
}

/**
 * Tautan wa.me dengan teks terisi. Dengan nomor: langsung ke kontak itu.
 * Tanpa nomor: WhatsApp membuka pilihan kontak/grup. Nomor tidak valid
 * -> null, agar UI tidak membuka tautan ke nomor yang salah.
 */
export function buildWhatsAppShareUrl({ phone, text } = {}) {
  const encodedText = encodeURIComponent(typeof text === 'string' ? text : '');
  if (phone === undefined || phone === null || phone === '') {
    return `https://wa.me/?text=${encodedText}`;
  }
  const normalized = normalizePhoneNumber(phone);
  if (!normalized.ok) return null;
  return `https://wa.me/${normalized.digits}?text=${encodedText}`;
}

// --- Penyimpanan lokal (storage bisa disuntik untuk pengujian) ---

function defaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function loadFamilyContacts(storage) {
  const store = storage || defaultStorage();
  if (!store) return [];
  try {
    const raw = store.getItem(FAMILY_CONTACTS_STORAGE_KEY);
    return raw ? normalizeFamilyContacts(JSON.parse(raw)) : [];
  } catch {
    return [];
  }
}

export function saveFamilyContacts(contacts, storage) {
  const normalized = normalizeFamilyContacts(contacts);
  const store = storage || defaultStorage();
  if (store) {
    try {
      store.setItem(
        FAMILY_CONTACTS_STORAGE_KEY,
        JSON.stringify({ version: 1, contacts: normalized })
      );
    } catch {
      // Penyimpanan penuh/diblokir: kontak sesi ini tetap dipakai.
    }
  }
  return normalized;
}
