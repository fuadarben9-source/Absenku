'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const UPLOAD_DIR = path.join(__dirname, '..', 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

function httpError(status, message, extra) {
  const err = new Error(message);
  err.status = status;
  if (extra) Object.assign(err, extra);
  return err;
}

/** Jarak dua koordinat dalam meter (haversine). */
function haversine(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Tanggal lokal (YYYY-MM-DD) pada zona waktu tertentu. */
function dayKey(date = new Date(), tz = 'Asia/Jakarta') {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

function isValidDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

function isValidTimezone(tz) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

/** Jam lokal "HH.MM" dari sebuah timestamp ISO. */
function timeHM(iso, tz) {
  if (!iso) return null;
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: tz,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
    .format(new Date(iso))
    .replace('.', ':');
}

function minutesOfDay(hm) {
  const [h, m] = String(hm || '00:00').split(':').map(Number);
  return h * 60 + m;
}

function dayLabel(day) {
  const date = new Date(`${day}T00:00:00Z`);
  return new Intl.DateTimeFormat('id-ID', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}

function shortDayLabel(day) {
  const date = new Date(`${day}T00:00:00Z`);
  return new Intl.DateTimeFormat('id-ID', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(date);
}

function imageExtension(buffer) {
  if (buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'jpg';
  }
  if (
    buffer.length > 8 &&
    buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return 'png';
  }
  if (
    buffer.length > 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'webp';
  }
  return null;
}

/** Simpan selfie (data URL) ke folder uploads, kembalikan URL publik. */
function saveSelfie(dataUrl, employeeId) {
  if (typeof dataUrl !== 'string') {
    throw httpError(400, 'Foto selfie wajib diambil.');
  }
  const match = /^data:image\/(?:jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=\s]+)$/.exec(dataUrl);
  if (!match) {
    throw httpError(400, 'Format foto tidak valid. Gunakan foto JPG/PNG.');
  }
  const buffer = Buffer.from(match[1].replace(/\s/g, ''), 'base64');
  if (buffer.length < 1024) {
    throw httpError(400, 'Foto terlalu kecil. Silakan ambil ulang.');
  }
  if (buffer.length > 4 * 1024 * 1024) {
    throw httpError(413, 'Ukuran foto maksimal 4 MB.');
  }
  const ext = imageExtension(buffer);
  if (!ext) {
    throw httpError(400, 'Berkas foto tidak dikenali.');
  }
  const filename = `selfie-${employeeId}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${ext}`;
  fs.writeFileSync(path.join(UPLOAD_DIR, filename), buffer);
  return `/uploads/${filename}`;
}

function removeUpload(publicPath) {
  if (!publicPath || !publicPath.startsWith('/uploads/')) return;
  const filename = path.basename(publicPath);
  try {
    fs.unlinkSync(path.join(UPLOAD_DIR, filename));
  } catch {
    /* abaikan */
  }
}

function escapeCsv(value) {
  let str = value === null || value === undefined ? '' : String(value);
  // Cegah formula injection saat CSV dibuka di Excel/Sheets.
  // Tanda minus pada angka (mis. latitude) sengaja tidak di-escape.
  if (/^[=+@\t\r]/.test(str) || /^-\s*[^\d.]/.test(str)) str = `'${str}`;
  if (/[",\n\r]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
  return str;
}

module.exports = {
  UPLOAD_DIR,
  httpError,
  haversine,
  dayKey,
  isValidDay,
  isValidTimezone,
  timeHM,
  minutesOfDay,
  dayLabel,
  shortDayLabel,
  saveSelfie,
  removeUpload,
  escapeCsv,
};
