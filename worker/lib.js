'use strict';

/**
 * Helper murni untuk Cloudflare Workers.
 * Tidak memakai API Node (fs, node:sqlite, Buffer) agar berjalan native di edge.
 */

const enc = new TextEncoder();
const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
export const QR_WINDOW_MS = 60 * 1000;

const IMAGE_TYPES = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

export function httpError(status, message, extra = {}) {
  const error = new Error(message);
  error.status = status;
  Object.assign(error, extra);
  return error;
}

/* ------------------------------- Waktu -------------------------------- */

export function dayKey(date = new Date(), tz = 'Asia/Jakarta') {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

export function isValidDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function isValidTimezone(tz) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

export function timeHM(iso, tz) {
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

export function minutesOfDay(hm) {
  const [hours, minutes] = String(hm || '00:00').split(':').map(Number);
  return hours * 60 + minutes;
}

export function dayLabel(day) {
  return new Intl.DateTimeFormat('id-ID', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${day}T00:00:00Z`));
}

export function shortDayLabel(day) {
  return new Intl.DateTimeFormat('id-ID', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(new Date(`${day}T00:00:00Z`));
}

/* ------------------------------ Geografi ------------------------------ */

export function haversine(lat1, lon1, lat2, lon2) {
  const radius = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * radius * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function escapeCsv(value) {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\n\r]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
  return str;
}

/* -------------------------------- Acak -------------------------------- */

export function randomHex(bytes = 16) {
  const values = crypto.getRandomValues(new Uint8Array(bytes));
  return [...values].map((value) => value.toString(16).padStart(2, '0')).join('');
}

function toHex(bytes) {
  return [...bytes].map((value) => value.toString(16).padStart(2, '0')).join('');
}

function fromHex(hex) {
  const clean = String(hex || '');
  if (clean.length % 2 !== 0) return new Uint8Array();
  const bytes = new Uint8Array(clean.length / 2);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function timingSafeEqualBytes(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i];
  return diff === 0;
}

function safeEqualText(a, b) {
  const left = String(a);
  const right = String(b);
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i += 1) diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return diff === 0;
}

/* --------------------------- Kata sandi ------------------------------- */

const PBKDF2_ITERATIONS = 10000;

async function pbkdf2(password, salt, iterations) {
  const key = await crypto.subtle.importKey('raw', enc.encode(String(password)), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    key,
    256
  );
  return new Uint8Array(bits);
}

export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await pbkdf2(password, salt, PBKDF2_ITERATIONS);
  return `pbkdf2$${PBKDF2_ITERATIONS}$${toHex(salt)}$${toHex(hash)}`;
}

export async function verifyPassword(password, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2') return false;
  const iterations = Number(parts[1]);
  if (!Number.isFinite(iterations) || iterations < 10000) return false;
  const salt = fromHex(parts[2]);
  const expected = fromHex(parts[3]);
  if (!salt.length || !expected.length) return false;
  const candidate = await pbkdf2(password, salt, iterations);
  return timingSafeEqualBytes(candidate, expected);
}

/* --------------------------------- QR --------------------------------- */

const hmacKeys = new Map();

function hmacKey(secret) {
  if (!hmacKeys.has(secret)) {
    hmacKeys.set(
      secret,
      crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
        'sign',
      ])
    );
  }
  return hmacKeys.get(secret);
}

async function codeForSlot(secret, slot) {
  const key = await hmacKey(secret);
  const signature = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, enc.encode(`absensi-kantor:${slot}`))
  );
  let code = '';
  for (let i = 0; i < 6; i += 1) code += ALPHABET[signature[i] % ALPHABET.length];
  return code;
}

export async function createQr(secret, officeId) {
  const now = Date.now();
  const slot = Math.floor(now / QR_WINDOW_MS);
  const code = await codeForSlot(secret, slot);
  return {
    code,
    payload: `ABS-${officeId}-${code}`,
    secondsLeft: Math.max(1, Math.ceil((QR_WINDOW_MS - (now % QR_WINDOW_MS)) / 1000)),
  };
}

export async function verifyQr(secret, officeId, input) {
  if (typeof input !== 'string') return false;
  const raw = input.trim().toUpperCase().replace(/\s+/g, '');
  if (!raw) return false;

  let code = raw;
  const full = /^ABS-(\d+)-([A-Z0-9]{6})$/.exec(raw);
  if (full) {
    if (Number(full[1]) !== Number(officeId)) return false;
    code = full[2];
  }
  if (!/^[A-Z0-9]{6}$/.test(code)) return false;

  const slot = Math.floor(Date.now() / QR_WINDOW_MS);
  const candidates = await Promise.all([codeForSlot(secret, slot), codeForSlot(secret, slot - 1)]);
  return candidates.some((candidate) => safeEqualText(code, candidate));
}

/* ------------------------------- Cookie ------------------------------- */

export function parseCookies(header) {
  const cookies = {};
  if (!header) return cookies;
  header.split(';').forEach((part) => {
    const index = part.indexOf('=');
    if (index < 0) return;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key) cookies[key] = decodeURIComponent(value);
  });
  return cookies;
}

export function getCookie(request, name) {
  return parseCookies(request.headers.get('cookie') || '')[name] || null;
}

function isHttps(url) {
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return true;
  }
}

export function sessionSetCookie(request, sid, maxAgeSeconds) {
  const secure = isHttps(request.url) ? '; Secure' : '';
  return `absensiku_sid=${sid}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(
    maxAgeSeconds
  )}${secure}`;
}

export function sessionClearCookie(request) {
  const secure = isHttps(request.url) ? '; Secure' : '';
  return `absensiku_sid=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
}

/* ------------------------------ Selfie -------------------------------- */

function imageExtension(bytes) {
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg';
  if (
    bytes.length > 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'png';
  }
  if (
    bytes.length > 12 &&
    String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) === 'RIFF' &&
    String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]) === 'WEBP'
  ) {
    return 'webp';
  }
  return null;
}

function base64ToBytes(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function photoContentType(key) {
  const ext = String(key || '').split('.').pop().toLowerCase();
  return IMAGE_TYPES[ext] || 'application/octet-stream';
}

export async function saveSelfie(env, dataUrl, employeeId) {
  if (typeof dataUrl !== 'string') throw httpError(400, 'Foto selfie wajib diambil.');
  const match = /^data:image\/(?:jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=\s]+)$/.exec(dataUrl);
  if (!match) throw httpError(400, 'Format foto tidak valid. Gunakan foto JPG/PNG.');

  let bytes;
  try {
    bytes = base64ToBytes(match[1].replace(/\s/g, ''));
  } catch {
    throw httpError(400, 'Format foto tidak valid. Gunakan foto JPG/PNG.');
  }
  if (bytes.length < 1024) throw httpError(400, 'Foto terlalu kecil. Silakan ambil ulang.');
  if (bytes.length > 4 * 1024 * 1024) throw httpError(413, 'Ukuran foto maksimal 4 MB.');

  const ext = imageExtension(bytes);
  if (!ext) throw httpError(400, 'Berkas foto tidak dikenali.');

  const key = `selfie-${employeeId}-${Date.now()}-${randomHex(4)}.${ext}`;
  // Workers KV: foto disimpan sebagai biner dengan metadata tipe konten.
  await env.PHOTOS.put(key, bytes.buffer, {
    metadata: { contentType: IMAGE_TYPES[ext] },
  });
  return `/uploads/${key}`;
}

export async function removeUpload(env, publicPath) {
  if (!publicPath || !publicPath.startsWith('/uploads/')) return;
  const key = publicPath.slice('/uploads/'.length);
  if (!key || key.includes('/')) return;
  try {
    await env.PHOTOS.delete(key);
  } catch {
    /* abaikan */
  }
}
