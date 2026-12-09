'use strict';

const crypto = require('node:crypto');
const QRCode = require('qrcode');

// Kode QR berganti setiap 60 detik. Selama satu jendela berjalan, kode tetap.
const WINDOW_MS = 60 * 1000;
const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; // 32 karakter, tanpa 0/O/1/I

function codeForSlot(secret, slot) {
  const digest = crypto
    .createHmac('sha256', secret)
    .update(`absensi-kantor:${slot}`)
    .digest();
  let code = '';
  for (let i = 0; i < 6; i += 1) {
    code += ALPHABET[digest[i] % ALPHABET.length];
  }
  return code;
}

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/** Buat payload QR yang berlaku saat ini untuk sebuah kantor. */
function createQr(secret, officeId) {
  const now = Date.now();
  const slot = Math.floor(now / WINDOW_MS);
  const code = codeForSlot(secret, slot);
  return {
    code,
    payload: `ABS-${officeId}-${code}`,
    secondsLeft: Math.max(1, Math.ceil((WINDOW_MS - (now % WINDOW_MS)) / 1000)),
  };
}

/**
 * Verifikasi kode QR. Menerima payload lengkap (ABS-<office>-<kode>) atau
 * kode 6 karakter saja. Kode jendela sekarang dan sebelumnya dianggap sah
 * agar tidak langsung gagal saat pergantian menit.
 */
function verifyQr(secret, officeId, input) {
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

  const slot = Math.floor(Date.now() / WINDOW_MS);
  return [slot, slot - 1].some((s) => safeEqual(code, codeForSlot(secret, s)));
}

function toDataUrl(payload) {
  return QRCode.toDataURL(payload, {
    errorCorrectionLevel: 'M',
    margin: 1,
    width: 420,
    color: { dark: '#0f172a', light: '#ffffff' },
  });
}

module.exports = { WINDOW_MS, createQr, verifyQr, toDataUrl };
