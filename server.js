'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const https = require('node:https');
const os = require('node:os');
const path = require('node:path');
const express = require('express');

const { db, hashPin, verifyPin, getOffice, getSetting, setSetting } = require('./src/db');
const {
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
} = require('./src/util');
const { getFoodPrices } = require('./src/food-prices');

const PORT = Number(process.env.PORT) || 3000;
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const ADMIN_SESSION_TTL_MS = 12 * 60 * 60 * 1000;

const app = express();
app.disable('x-powered-by');
app.set('etag', false);

// Saat berada di balik reverse proxy/tunnel, percayai header X-Forwarded-* agar
// req.ip (pembatasan login) dan skema URL (cookie Secure) sesuai koneksi asli.
const trustProxy = String(process.env.TRUST_PROXY || '').trim();
if (trustProxy) {
  app.set(
    'trust proxy',
    trustProxy === 'true' ? 1 : /^\d+$/.test(trustProxy) ? Number(trustProxy) : trustProxy
  );
}

app.use(express.json({ limit: '6mb' }));

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'"
  );
  next();
});

app.use('/api', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Vary', 'Cookie');
  next();
});

app.get('/api/health', (req, res) => {
  res.json({ ok: true, app: 'AbsenKu', time: new Date().toISOString() });
});

/* ------------------------------------------------------------------ */
/* Sesi & autentikasi                                                  */
/* ------------------------------------------------------------------ */

function createSession(data, ttlMs = SESSION_TTL_MS) {
  const sid = crypto.randomBytes(24).toString('hex');
  const now = Date.now();
  db.prepare(
    'INSERT INTO sessions (id, role, employee_id, admin_id, admin_role, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(
    sid,
    data.role,
    data.employeeId ?? null,
    data.adminId ?? null,
    data.adminRole ?? null,
    now + ttlMs,
    now
  );
  return sid;
}

function sessionRowToObject(row) {
  if (!row) return null;
  return {
    sid: row.id,
    role: row.role,
    employeeId: row.employee_id ?? undefined,
    adminId: row.admin_id ?? undefined,
    adminRole: row.admin_role ?? undefined,
    expiresAt: row.expires_at,
  };
}

/** Cabut semua sesi yang cocok setelah kredensial berubah atau akun dinonaktifkan. */
function invalidateSessions(match) {
  const rows = db.prepare('SELECT * FROM sessions').all();
  const del = db.prepare('DELETE FROM sessions WHERE id = ?');
  for (const row of rows) {
    const session = sessionRowToObject(row);
    if (session && match(session)) del.run(row.id);
  }
}

function parseCookies(header) {
  const cookies = {};
  if (!header) return cookies;
  header.split(';').forEach((part) => {
    const index = part.indexOf('=');
    if (index < 0) return;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (!key) return;
    try {
      cookies[key] = decodeURIComponent(value);
    } catch {
      // Cookie dengan encoding rusak diabaikan, bukan menggagalkan request.
    }
  });
  return cookies;
}

function getSession(req) {
  const sid = req.headers.cookie ? parseCookies(req.headers.cookie).absensiku_sid : null;
  if (!sid) return null;
  const row = db.prepare('SELECT * FROM sessions WHERE id = ?').get(sid);
  if (!row) return null;
  if (Number(row.expires_at) <= Date.now()) {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(sid);
    return null;
  }
  return sessionRowToObject(row);
}

setInterval(() => {
  const now = Date.now();
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now);
  for (const [ip, entry] of loginAttempts) {
    if (entry.resetAt <= now) loginAttempts.delete(ip);
  }
}, 10 * 60 * 1000).unref();

function endSession(req, res) {
  const session = getSession(req);
  if (session) db.prepare('DELETE FROM sessions WHERE id = ?').run(session.sid);
  res.clearCookie('absensiku_sid', sessionCookieOptions(req, 0));
}

/** Opsi cookie sesi yang aman baik di HTTP lokal maupun HTTPS produksi. */
function sessionCookieOptions(req, ttlMs) {
  return {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: ttlMs,
    secure: requestBaseUrl(req).startsWith('https://'),
  };
}

const loginAttempts = new Map();

function throttleLogin(req) {
  const ip = req.ip || 'unknown';
  const now = Date.now();
  let entry = loginAttempts.get(ip);
  if (!entry || entry.resetAt <= now) {
    entry = { count: 0, resetAt: now + 10 * 60 * 1000 };
    loginAttempts.set(ip, entry);
  }
  if (entry.count >= 10) {
    throw httpError(429, 'Terlalu banyak percobaan masuk. Coba lagi dalam beberapa menit.');
  }
}

function noteLoginFailure(req) {
  const ip = req.ip || 'unknown';
  const entry = loginAttempts.get(ip);
  if (entry) entry.count += 1;
}

function clearLoginFailures(req) {
  loginAttempts.delete(req.ip || 'unknown');
}

function publicEmployee(row) {
  return { id: row.id, nip: row.nip, name: row.name, role: row.role, email: row.email || '' };
}

function publicAdmin(row) {
  return {
    id: row.id,
    username: row.username,
    name: row.name,
    role: row.role,
    active: row.active,
    created_at: row.created_at,
  };
}

/** Kata sandi bawaan bawaan aplikasi (bukan nilai dari env), atau null. */
function builtInPasswordFor(admin) {
  if (admin.username === 'superadmin') return 'superadmin123';
  if (admin.username === 'admin') return 'admin123';
  return null;
}

function usesBuiltInPassword(admin) {
  const builtIn = builtInPasswordFor(admin);
  return Boolean(builtIn) && verifyPin(builtIn, admin.password);
}

// Produksi tidak boleh berjalan dengan kata sandi bawaan yang sudah publik.
// Set ALLOW_DEFAULT_PASSWORDS=true hanya untuk demo tertutup.
if (
  process.env.NODE_ENV === 'production' &&
  String(process.env.ALLOW_DEFAULT_PASSWORDS || '').toLowerCase() !== 'true'
) {
  const risky = db
    .prepare("SELECT username FROM admins WHERE active = 1 AND username IN ('superadmin', 'admin')")
    .all()
    .filter(usesBuiltInPassword);
  if (risky.length) {
    throw new Error(
      'Kata sandi admin bawaan masih digunakan. Ganti lewat Panel Admin atau set ' +
        'SUPERADMIN_PASSWORD / ADMIN_PASSWORD sebelum menjalankan produksi.'
    );
  }
}

function publicOffice(row) {
  return {
    id: row.id,
    name: row.name,
    lat: row.lat,
    lng: row.lng,
    radius_m: row.radius_m,
    timezone: row.timezone,
    work_start: row.work_start,
    work_end: row.work_end,
  };
}

/* ------------------------------------------------------------------ */
/* Email & kode OTP                                                    */
/* ------------------------------------------------------------------ */

const OTP_TTL_MS = 10 * 60 * 1000;
const OTP_RESEND_MS = 60 * 1000;
const OTP_HOURLY_LIMIT = 5;
const OTP_MAX_ATTEMPTS = 5;
const OTP_WINDOW_MS = 60 * 60 * 1000;

/** Ubah input menjadi email huruf kecil yang valid, atau string kosong. */
function normalizeEmail(raw) {
  const email = String(raw ?? '').trim().toLowerCase();
  if (!email || email.length > 160) return '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return '';
  return email;
}

function maskEmail(email) {
  const [user, domain] = String(email || '').split('@');
  if (!domain || !user) return email || '';
  return `${user.slice(0, 1)}${'*'.repeat(Math.max(1, user.length - 1))}@${domain}`;
}

function mailConfig() {
  const provider =
    String(process.env.MAIL_PROVIDER || (process.env.RESEND_API_KEY ? 'resend' : 'brevo'))
      .trim()
      .toLowerCase() === 'resend'
      ? 'resend'
      : 'brevo';
  const apiKey = String(
    provider === 'resend' ? process.env.RESEND_API_KEY : process.env.BREVO_API_KEY
  ).trim();
  const from = normalizeEmail(process.env.MAIL_FROM);
  const fromName = String(process.env.MAIL_FROM_NAME || 'AbsenKu').trim().slice(0, 80);
  return { provider, apiKey, from, fromName, configured: Boolean(apiKey && from) };
}

/** Error yang pesannya aman ditampilkan ke pengguna. */
function exposedError(status, message) {
  const error = httpError(status, message);
  error.expose = true;
  return error;
}

/** Kirim email lewat API HTTP (Brevo atau Resend) agar sama untuk Node & Worker. */
async function sendMail({ to, subject, text, html }) {
  const config = mailConfig();
  if (!config.configured) {
    throw exposedError(503, 'Pengiriman email belum diaktifkan. Hubungi admin kantor.');
  }

  let response;
  try {
    if (config.provider === 'resend') {
      response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${config.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: `${config.fromName} <${config.from}>`,
          to: [to],
          subject,
          text,
          html,
        }),
        signal: AbortSignal.timeout(15000),
      });
    } else {
      response = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'api-key': config.apiKey,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          sender: { name: config.fromName, email: config.from },
          to: [{ email: to }],
          subject,
          textContent: text,
          htmlContent: html,
        }),
        signal: AbortSignal.timeout(15000),
      });
    }
  } catch (error) {
    console.error('Gagal menghubungi layanan email:', error.message);
    throw exposedError(502, 'Gagal menghubungi layanan email. Coba lagi nanti.');
  }

  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    console.error('Layanan email menolak permintaan:', response.status, detail.slice(0, 300));
    throw exposedError(502, 'Gagal mengirim email. Coba lagi nanti.');
  }
}

function otpEmailContent(code) {
  const text = [
    `Kode OTP AbsenKu Anda: ${code}`,
    '',
    'Kode berlaku 10 menit dan hanya bisa dipakai sekali.',
    'Jika Anda tidak meminta kode ini, abaikan email ini.',
  ].join('\n');
  const html = `
    <div style="font-family:Arial,Helvetica,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#0f172a">
      <p style="margin:0 0 8px;font-size:13px;color:#64748b">AbsenKu</p>
      <h2 style="margin:0 0 12px;font-size:20px">Kode login Anda</h2>
      <p style="margin:0 0 16px;font-size:14px;line-height:1.6">Masukkan kode berikut di halaman login:</p>
      <p style="margin:0 0 16px;font-size:32px;font-weight:800;letter-spacing:8px;color:#4338ca">${code}</p>
      <p style="margin:0 0 8px;font-size:13px;line-height:1.6;color:#475569">Kode berlaku 10 menit dan hanya bisa dipakai sekali.</p>
      <p style="margin:0;font-size:12px;line-height:1.6;color:#94a3b8">Jika Anda tidak meminta kode ini, abaikan email ini.</p>
    </div>`;
  return { text, html };
}

function generateOtp() {
  return String(crypto.randomInt(0, 1000000)).padStart(6, '0');
}

/* ------------------------------------------------------------------ */
/* Login dengan Google                                                 */
/* ------------------------------------------------------------------ */

const GOOGLE_STATE_COOKIE = 'absensiku_gstate';
const GOOGLE_STATE_TTL_MS = 10 * 60 * 1000;

function googleConfig() {
  const clientId = String(process.env.GOOGLE_CLIENT_ID || '').trim();
  const clientSecret = String(process.env.GOOGLE_CLIENT_SECRET || '').trim();
  const allowedDomain = String(process.env.GOOGLE_ALLOWED_DOMAIN || '')
    .trim()
    .toLowerCase()
    .replace(/^@/, '');
  return { clientId, clientSecret, allowedDomain, enabled: Boolean(clientId && clientSecret) };
}

function requestBaseUrl(req) {
  const forwarded = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  const proto = forwarded || req.protocol || 'http';
  return `${proto}://${req.get('host')}`;
}

function googleRedirectUri(req) {
  const configured = String(process.env.GOOGLE_REDIRECT_URI || '').trim();
  return configured || `${requestBaseUrl(req)}/api/auth/google/callback`;
}

/** Ambil isi (payload) ID token Google tanpa memverifikasi tanda tangan. */
function decodeGooglePayload(idToken) {
  const parts = String(idToken || '').split('.');
  if (parts.length !== 3) return null;
  try {
    return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

/**
 * ID token diterima langsung dari endpoint token Google lewat HTTPS,
 * jadi cukup validasi klaim pentingnya (bukan tanda tangan JWT).
 */
function verifyGooglePayload(payload, clientId, expectedNonceHash = null) {
  if (!payload || typeof payload !== 'object') return null;
  const now = Math.floor(Date.now() / 1000);
  const issuer = String(payload.iss || '');
  if (issuer !== 'accounts.google.com' && issuer !== 'https://accounts.google.com') return null;
  if (String(payload.aud || '') !== clientId) return null;
  if (!Number.isFinite(Number(payload.exp)) || Number(payload.exp) <= now) return null;
  const issuedAt = Number(payload.iat);
  if (!Number.isFinite(issuedAt) || issuedAt > now + 60 || now - issuedAt > GOOGLE_STATE_TTL_MS / 1000) {
    return null;
  }
  if (payload.nbf !== undefined && Number(payload.nbf) > now) return null;
  if (payload.email_verified !== true && payload.email_verified !== 'true') return null;
  if (expectedNonceHash) {
    const nonceHash = crypto.createHash('sha256').update(String(payload.nonce || '')).digest('hex');
    if (nonceHash !== expectedNonceHash) return null;
  }
  const email = normalizeEmail(payload.email);
  if (!email) return null;
  const domain = String(payload.hd || email.split('@')[1] || '').toLowerCase();
  return { email, domain };
}

async function exchangeGoogleCode(code, redirectUri) {
  const config = googleConfig();
  try {
    const response = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: config.clientId,
        client_secret: config.clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }),
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      console.error('Google menolak penukaran kode:', response.status, detail.slice(0, 200));
      return null;
    }
    const data = await response.json();
    return typeof data.id_token === 'string' ? data.id_token : null;
  } catch (error) {
    console.error('Gagal menghubungi Google:', error.message);
    return null;
  }
}

function googleCookieOptions(req, ttlMs = GOOGLE_STATE_TTL_MS) {
  return {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: ttlMs,
    secure: requestBaseUrl(req).startsWith('https://'),
  };
}

/** Cookie menyimpan state + hash nonce agar token Google tidak bisa dipakai ulang. */
function googleStateValue(state, nonce) {
  const nonceHash = crypto.createHash('sha256').update(nonce).digest('hex');
  return `${state}.${nonceHash}`;
}

function readGoogleState(req) {
  const raw = parseCookies(req.headers.cookie || '')[GOOGLE_STATE_COOKIE] || '';
  const [state, nonceHash] = raw.split('.');
  if (!/^[a-f0-9]{32}$/.test(state) || !/^[a-f0-9]{64}$/.test(nonceHash)) return null;
  return { state, nonceHash };
}

function googleLoginFail(req, res, message) {
  res.clearCookie(GOOGLE_STATE_COOKIE, { path: '/' });
  res.redirect(`/?google_error=${encodeURIComponent(message)}`);
}

/* ------------------------------------------------------------------ */
/* Sosial media                                                        */
/* ------------------------------------------------------------------ */

const SOCIAL_PLATFORMS = [
  { key: 'instagram', label: 'Instagram', base: 'https://www.instagram.com/' },
  { key: 'tiktok', label: 'TikTok', base: 'https://www.tiktok.com/@' },
  { key: 'facebook', label: 'Facebook', base: 'https://www.facebook.com/' },
  { key: 'threads', label: 'Threads', base: 'https://www.threads.net/@' },
  { key: 'x', label: 'X (Twitter)', base: 'https://x.com/' },
  { key: 'youtube', label: 'YouTube', base: 'https://www.youtube.com/@' },
  { key: 'linkedin', label: 'LinkedIn', base: 'https://www.linkedin.com/company/' },
  { key: 'whatsapp', label: 'WhatsApp', base: 'https://wa.me/' },
  { key: 'telegram', label: 'Telegram', base: 'https://t.me/' },
];

function socialSettingKey(key) {
  return `social_${key}`;
}

/** Terima nama pengguna (@akun), nomor WhatsApp, atau tautan lengkap. */
function normalizeSocialValue(platform, raw) {
  const value = String(raw ?? '').trim();
  if (!value) return '';
  if (value.length > 300) throw httpError(400, `Tautan ${platform.label} terlalu panjang.`);

  if (/^https?:\/\//i.test(value)) {
    let parsed;
    try {
      parsed = new URL(value);
    } catch {
      throw httpError(400, `Tautan ${platform.label} tidak valid.`);
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw httpError(400, `Tautan ${platform.label} harus berupa alamat http/https.`);
    }
    parsed.protocol = 'https:';
    return parsed.toString();
  }

  if (platform.key === 'whatsapp' && /^[+\d][\d\s().-]*$/.test(value)) {
    const digits = value.replace(/\D/g, '');
    const normalized = digits.startsWith('0') ? `62${digits.slice(1)}` : digits;
    if (normalized.length < 8 || normalized.length > 15) {
      throw httpError(400, 'Nomor WhatsApp tidak valid.');
    }
    return `https://wa.me/${normalized}`;
  }

  const username = value.replace(/^@+/, '');
  if (!/^[A-Za-z0-9._-]+$/.test(username)) {
    throw httpError(400, `Isi nama pengguna atau tautan lengkap untuk ${platform.label}.`);
  }
  return platform.base + username;
}

function socialLinks(configuredOnly = false) {
  const stored = new Map(
    db
      .prepare("SELECT key, value FROM settings WHERE key LIKE 'social_%'")
      .all()
      .map((row) => [row.key, row.value])
  );
  const items = SOCIAL_PLATFORMS.map((platform) => ({
    key: platform.key,
    label: platform.label,
    url: stored.get(socialSettingKey(platform.key)) || '',
  }));
  return configuredOnly ? items.filter((item) => item.url) : items;
}

function requireEmployee(req, res, next) {
  const session = getSession(req);
  if (!session || session.role !== 'employee') {
    return res.status(401).json({ error: 'Sesi berakhir. Silakan masuk kembali.' });
  }
  const employee = db
    .prepare('SELECT id, nip, name, role, active, email FROM employees WHERE id = ?')
    .get(session.employeeId);
  if (!employee || !employee.active) {
    sessions.delete(session.sid);
    return res.status(401).json({ error: 'Akun tidak aktif. Hubungi admin.' });
  }
  req.session = session;
  req.employee = employee;
  return next();
}

function requireAdmin(req, res, next) {
  const session = getSession(req);
  if (!session || session.role !== 'admin' || !session.adminId) {
    return res.status(401).json({ error: 'Silakan masuk sebagai admin.' });
  }
  const admin = db.prepare('SELECT * FROM admins WHERE id = ?').get(session.adminId);
  if (!admin || !admin.active) {
    sessions.delete(session.sid);
    return res.status(401).json({ error: 'Akun admin tidak aktif. Hubungi superadmin.' });
  }
  req.session = session;
  req.admin = admin;
  return next();
}

function requireSuperadmin(req, res, next) {
  if (!req.admin || req.admin.role !== 'superadmin') {
    return res.status(403).json({ error: 'Hanya superadmin yang boleh melakukan tindakan ini.' });
  }
  return next();
}

/* ------------------------------------------------------------------ */
/* Helper data                                                         */
/* ------------------------------------------------------------------ */

function mapRecord(row, tz) {
  if (!row) return null;
  return {
    id: row.id,
    type: row.type,
    day: row.day,
    ts: row.ts,
    time: timeHM(row.ts, tz),
    lat: row.lat,
    lng: row.lng,
    accuracy: row.accuracy,
    distance_m: row.distance_m,
    photo: row.photo,
  };
}

function isLate(checkIn, workStart) {
  return Boolean(checkIn) && minutesOfDay(checkIn.time) > minutesOfDay(workStart);
}

function todayRows(employeeId, day) {
  return db
    .prepare('SELECT * FROM attendance WHERE employee_id = ? AND day = ? ORDER BY ts ASC')
    .all(employeeId, day);
}

function summaryForMonth(employeeId, monthPrefix, workStart) {
  const rows = db
    .prepare(
      `SELECT * FROM attendance
       WHERE employee_id = ? AND day LIKE ? AND type = 'in'
       ORDER BY day ASC`
    )
    .all(employeeId, `${monthPrefix}-%`);
  const tz = getOffice().timezone;
  const late = rows.filter((row) => minutesOfDay(timeHM(row.ts, tz)) > minutesOfDay(workStart));
  return { present: rows.length, late: late.length };
}

function buildDailyGroups(rows, tz) {
  const map = new Map();
  for (const row of rows) {
    const key = `${row.employee_id}|${row.day}`;
    if (!map.has(key)) {
      map.set(key, {
        day: row.day,
        employee: { id: row.employee_id, nip: row.nip, name: row.name },
        in: null,
        out: null,
      });
    }
    const group = map.get(key);
    group[row.type] = mapRecord(row, tz);
  }
  const groups = [...map.values()];
  groups.sort((a, b) => (a.day === b.day ? a.employee.name.localeCompare(b.employee.name) : b.day.localeCompare(a.day)));
  return groups;
}

function statsForDay(day, tz, workStart) {
  const total = db.prepare('SELECT COUNT(*) AS total FROM employees WHERE active = 1').get().total;
  const checkIns = db
    .prepare(
      `SELECT a.employee_id, a.ts
       FROM attendance a
       JOIN employees e ON e.id = a.employee_id
       WHERE a.day = ? AND a.type = 'in' AND e.active = 1`
    )
    .all(day);
  const present = new Set(checkIns.map((row) => row.employee_id)).size;
  const late = checkIns.filter((row) => minutesOfDay(timeHM(row.ts, tz)) > minutesOfDay(workStart)).length;
  return {
    total_employees: total,
    present,
    late,
    absent: Math.max(0, total - present),
  };
}

function readDateRange(query) {
  const office = getOffice();
  const today = dayKey(new Date(), office.timezone);
  const from = query.from ? String(query.from) : today;
  const to = query.to ? String(query.to) : from;
  if (!isValidDay(from) || !isValidDay(to)) {
    throw httpError(400, 'Format tanggal tidak valid. Gunakan YYYY-MM-DD.');
  }
  if (from > to) throw httpError(400, 'Tanggal awal tidak boleh melewati tanggal akhir.');
  const diff = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000;
  if (diff > 92) throw httpError(400, 'Rentang tanggal maksimal 92 hari.');
  return { from, to, office };
}

function attendanceRowsBetween(from, to) {
  return db
    .prepare(
      `SELECT a.*, e.nip, e.name
       FROM attendance a
       JOIN employees e ON e.id = a.employee_id
       WHERE a.day BETWEEN ? AND ?
       ORDER BY a.day DESC, a.ts ASC`
    )
    .all(from, to);
}

/* --------------------------- Google Sheets --------------------------- */

const SHEETS_URL_KEY = 'sheets_webhook_url';
const SHEETS_TOKEN_KEY = 'sheets_webhook_token';

function sheetsConfig() {
  const savedUrl = getSetting(SHEETS_URL_KEY, '') || '';
  const savedToken = getSetting(SHEETS_TOKEN_KEY, '') || '';
  const envUrl = String(process.env.SHEETS_WEBHOOK_URL || '').trim();
  const envToken = String(process.env.SHEETS_WEBHOOK_TOKEN || '');
  const fromPanel = Boolean(savedUrl);
  // URL dan token harus berasal dari sumber yang sama agar secret tidak
  // terkirim ke webhook yang belum disetujui admin di panel.
  const token = fromPanel ? savedToken : envToken;
  const source = savedUrl ? 'panel' : envUrl ? 'secret' : 'none';
  const tokenSource = fromPanel
    ? savedToken
      ? 'panel'
      : 'none'
    : envToken
      ? 'secret'
      : 'none';
  return {
    url: String(savedUrl || envUrl || '').trim(),
    token,
    source,
    tokenSource,
    savedUrl: String(savedUrl || ''),
    hasSavedToken: Boolean(savedToken),
  };
}

function buildSheetsPayload(from, to, origin) {
  const office = getOffice();
  const rows = attendanceRowsBetween(from, to);
  const groups = buildDailyGroups(rows, office.timezone);
  return {
    source: 'AbsenKu',
    office: office.name,
    from,
    to,
    generatedAt: new Date().toISOString(),
    rows: groups.map((group) => [
      group.day,
      dayLabel(group.day),
      group.employee.nip,
      group.employee.name,
      group.in?.time || '',
      group.out?.time || '',
      group.in?.distance_m ?? '',
      group.out?.distance_m ?? '',
      group.in?.accuracy ?? '',
      group.out?.accuracy ?? '',
      group.in?.lat ?? '',
      group.in?.lng ?? '',
      group.out?.lat ?? '',
      group.out?.lng ?? '',
      group.in?.photo ? origin + group.in.photo : '',
      group.out?.photo ? origin + group.out.photo : '',
    ]),
  };
}

async function postToSheets(url, token, payload) {
  let response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, token }),
      // Jangan ikuti redirect: body memuat token dan data absensi.
      redirect: 'manual',
      signal: AbortSignal.timeout(15000),
    });
  } catch (error) {
    throw exposedError(502, `Gagal menghubungi Google Sheets: ${error.message}`);
  }
  if (response.status >= 300 && response.status < 400) {
    throw exposedError(502, 'Google Sheets mengarahkan ulang permintaan. Periksa URL webhook.');
  }
  const text = await response.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    /* respons bukan JSON */
  }
  if (!response.ok) {
    throw exposedError(502, `Google Sheets menolak permintaan (HTTP ${response.status}).`);
  }
  if (data && data.ok === false) {
    throw exposedError(502, `Google Sheets: ${data.error || 'permintaan ditolak.'}`);
  }
  return data || { ok: true };
}

async function syncRangeToSheets(from, to, origin) {
  try {
    const { url, token } = sheetsConfig();
    if (!url) return null;
    const payload = buildSheetsPayload(from, to, origin);
    if (!payload.rows.length) return { ok: true, rows: 0 };
    const result = await postToSheets(url, token, payload);
    return { ok: true, rows: payload.rows.length, result };
  } catch (error) {
    console.error('Sinkronisasi Google Sheets gagal:', error.message);
    return { ok: false, error: error.message };
  }
}

function parseCoordinate(value, label, min, max) {
  const num = Number(value);
  if (!Number.isFinite(num) || num < min || num > max) {
    throw httpError(400, `${label} tidak valid.`);
  }
  return num;
}

function parseTimeSetting(value, label) {
  if (typeof value !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) {
    throw httpError(400, `${label} harus berformat HH:MM.`);
  }
  return value;
}

function parseDayValue(value, label) {
  if (!isValidDay(value)) throw httpError(400, `${label} tidak valid.`);
  return value;
}

function parsePeriod(value) {
  if (typeof value !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) {
    throw httpError(400, 'Periode gaji harus berformat YYYY-MM.');
  }
  return value;
}

function parseMoney(value, label) {
  if (value === null || value === undefined || Array.isArray(value) || typeof value === 'boolean') {
    throw httpError(400, `${label} tidak valid.`);
  }
  if (String(value).trim() === '') throw httpError(400, `${label} tidak valid.`);
  const num = Math.round(Number(value));
  if (!Number.isFinite(num) || num < 0 || num > 1000000000000) {
    throw httpError(400, `${label} tidak valid.`);
  }
  return num;
}

function parseId(value) {
  if (!/^\d+$/.test(String(value))) throw httpError(400, 'ID tidak valid.');
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw httpError(400, 'ID tidak valid.');
  return id;
}

function parseText(value, label, { required = false, min = 0, max = 500 } = {}) {
  const text = String(value ?? '').trim();
  if (required && text.length < Math.max(1, min)) throw httpError(400, `${label} wajib diisi.`);
  if (text.length > max) throw httpError(400, `${label} maksimal ${max} karakter.`);
  return text;
}

function parseReviewStatus(value) {
  const status = String(value || '').toLowerCase();
  if (status === 'all' || status === '') return null;
  if (!['approved', 'rejected', 'pending'].includes(status)) {
    throw httpError(400, 'Status persetujuan tidak valid.');
  }
  return status;
}

function parseDateOrder(startDay, endDay) {
  if (endDay < startDay) throw httpError(400, 'Tanggal selesai tidak boleh sebelum tanggal mulai.');
  const diff = (Date.parse(`${endDay}T00:00:00Z`) - Date.parse(`${startDay}T00:00:00Z`)) / 86400000;
  if (diff > 366) throw httpError(400, 'Rentang pengajuan maksimal 366 hari.');
}

function withNetSalary(row) {
  if (!row) return row;
  const net =
    Number(row.base_salary || 0) +
    Number(row.allowances || 0) +
    Number(row.overtime_pay || 0) -
    Number(row.deductions || 0);
  return { ...row, net_salary: net };
}

function validatePayslipBody(body) {
  const employeeId = Number(body?.employee_id);
  if (!Number.isInteger(employeeId) || employeeId <= 0) {
    throw httpError(400, 'Karyawan wajib dipilih.');
  }
  return {
    employeeId,
    period: parsePeriod(body?.period),
    baseSalary: parseMoney(body?.base_salary, 'Gaji pokok'),
    allowances: parseMoney(body?.allowances, 'Tunjangan'),
    overtimePay: parseMoney(body?.overtime_pay, 'Upah lembur'),
    deductions: parseMoney(body?.deductions, 'Potongan'),
    note: parseText(body?.note, 'Catatan', { max: 500 }),
    published: body?.published === false || body?.published === 0 ? 0 : 1,
  };
}

/* ------------------------------------------------------------------ */
/* Autentikasi karyawan                                                */
/* ------------------------------------------------------------------ */

app.post('/api/login', (req, res, next) => {
  try {
    throttleLogin(req);
    const nip = String(req.body?.nip || '').trim();
    const pin = String(req.body?.pin || '').trim();
    if (!nip || !pin) throw httpError(400, 'NIP dan PIN wajib diisi.');

    const employee = db.prepare('SELECT * FROM employees WHERE nip = ?').get(nip);
    if (!employee || !employee.active || !verifyPin(pin, employee.pin)) {
      noteLoginFailure(req);
      audit(req, 'employee.login.failed', { nip });
      throw httpError(401, 'NIP atau PIN salah.');
    }
    clearLoginFailures(req);

    endSession(req, res);
    const sid = createSession({ role: 'employee', employeeId: employee.id });
    res.cookie('absensiku_sid', sid, sessionCookieOptions(req, SESSION_TTL_MS));
    audit(req, 'employee.login.success', { employeeId: employee.id, nip: employee.nip });
    res.json({ employee: publicEmployee(employee) });
  } catch (err) {
    next(err);
  }
});

/* Login karyawan dengan kode OTP yang dikirim ke email kantor. */

app.get('/api/auth/otp/status', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ enabled: mailConfig().configured });
});

app.post('/api/auth/otp/request', async (req, res, next) => {
  try {
    throttleLogin(req);
    const email = normalizeEmail(req.body?.email);
    if (!email) throw httpError(400, 'Alamat email tidak valid.');

    const employee = db
      .prepare("SELECT * FROM employees WHERE email = ? AND email <> ''")
      .get(email);
    const genericReply = () =>
      res.json({
        ok: true,
        message: 'Jika email terdaftar, kode OTP telah dikirim.',
        email_hint: maskEmail(email),
        expires_in: Math.round(OTP_TTL_MS / 1000),
      });
    // Jangan beri tahu penyerang apakah email terdaftar atau akun aktif.
    if (!employee || !employee.active) return genericReply();

    const now = Date.now();
    const last = db
      .prepare('SELECT created_at FROM login_otps WHERE email = ? ORDER BY created_at DESC LIMIT 1')
      .get(email);
    if (last && now - Number(last.created_at) < OTP_RESEND_MS) {
      const wait = Math.max(1, Math.ceil((OTP_RESEND_MS - (now - Number(last.created_at))) / 1000));
      throw httpError(429, `Tunggu ${wait} detik sebelum meminta kode lagi.`);
    }
    const hourly = db
      .prepare('SELECT COUNT(*) AS total FROM login_otps WHERE email = ? AND created_at > ?')
      .get(email, now - OTP_WINDOW_MS).total;
    if (Number(hourly) >= OTP_HOURLY_LIMIT) {
      throw httpError(429, 'Terlalu banyak permintaan kode. Coba lagi dalam satu jam.');
    }

    const code = generateOtp();
    const config = mailConfig();
    if (config.configured) {
      const { text, html } = otpEmailContent(code);
      await sendMail({ to: email, subject: 'Kode OTP login AbsenKu', text, html });
    } else if (process.env.NODE_ENV === 'production') {
      // Jangan pernah membocorkan kode login ke log produksi.
      throw exposedError(503, 'Pengiriman email belum diaktifkan. Hubungi admin kantor.');
    } else {
      // Mode pengembangan: tanpa penyedia email, kode tampil di konsol server.
      console.log(`[AbsenKu] Kode OTP untuk ${email}: ${code}`);
    }

    db.prepare('DELETE FROM login_otps WHERE email = ? OR expires_at < ?').run(email, now);
    db.prepare(
      'INSERT INTO login_otps (email, code_hash, attempts, expires_at, created_at) VALUES (?, ?, 0, ?, ?)'
    ).run(email, hashPin(code), now + OTP_TTL_MS, now);

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      message: config.configured
        ? 'Kode OTP dikirim ke email Anda.'
        : 'Mode pengembangan: kode OTP tampil di konsol server.',
      email_hint: maskEmail(email),
      expires_in: Math.round(OTP_TTL_MS / 1000),
    });
  } catch (err) {
    next(err);
  }
});

app.post('/api/auth/otp/verify', async (req, res, next) => {
  try {
    throttleLogin(req);
    const email = normalizeEmail(req.body?.email);
    const code = String(req.body?.code || '').replace(/\D/g, '').slice(0, 8);
    if (!email) throw httpError(400, 'Alamat email tidak valid.');
    if (code.length !== 6) throw httpError(400, 'Kode OTP harus 6 digit.');

    const now = Date.now();
    const row = db
      .prepare(
        'SELECT * FROM login_otps WHERE email = ? AND expires_at > ? ORDER BY created_at DESC LIMIT 1'
      )
      .get(email, now);
    const otpError = () => httpError(401, 'Kode OTP tidak valid atau sudah kedaluwarsa.');
    if (!row) throw otpError();
    if (Number(row.attempts) >= OTP_MAX_ATTEMPTS) {
      db.prepare('DELETE FROM login_otps WHERE id = ?').run(row.id);
      throw otpError();
    }
    if (!verifyPin(code, row.code_hash)) {
      db.prepare('UPDATE login_otps SET attempts = attempts + 1 WHERE id = ?').run(row.id);
      noteLoginFailure(req);
      audit(req, 'employee.otp.failed', { email: maskEmail(email) });
      throw otpError();
    }
    // Konsumsi kode secara atomik: hanya satu request paralel yang boleh lolos.
    const consumed = db
      .prepare('DELETE FROM login_otps WHERE id = ? AND attempts < ?')
      .run(row.id, OTP_MAX_ATTEMPTS);
    if (!consumed.changes) throw otpError();

    const employee = db
      .prepare("SELECT * FROM employees WHERE email = ? AND email <> ''")
      .get(email);
    if (!employee || !employee.active) {
      db.prepare('DELETE FROM login_otps WHERE email = ?').run(email);
      throw otpError();
    }

    db.prepare('DELETE FROM login_otps WHERE email = ?').run(email);
    clearLoginFailures(req);

    endSession(req, res);
    const sid = createSession({ role: 'employee', employeeId: employee.id });
    res.cookie('absensiku_sid', sid, sessionCookieOptions(req, SESSION_TTL_MS));
    audit(req, 'employee.otp.success', { employeeId: employee.id, email: maskEmail(email) });
    res.json({ employee: publicEmployee(employee) });
  } catch (err) {
    next(err);
  }
});

/* Login karyawan dengan akun Google (email harus terdaftar di admin). */

app.get('/api/auth/google/status', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ enabled: googleConfig().enabled });
});

app.get('/api/auth/google/start', (req, res) => {
  const config = googleConfig();
  if (!config.enabled) {
    return googleLoginFail(req, res, 'Login Google belum diaktifkan. Hubungi admin kantor.');
  }

  const state = crypto.randomBytes(16).toString('hex');
  const nonce = crypto.randomBytes(16).toString('hex');
  res.cookie(GOOGLE_STATE_COOKIE, googleStateValue(state, nonce), googleCookieOptions(req));

  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.searchParams.set('client_id', config.clientId);
  url.searchParams.set('redirect_uri', googleRedirectUri(req));
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', 'openid email profile');
  url.searchParams.set('state', state);
  url.searchParams.set('nonce', nonce);
  url.searchParams.set('prompt', 'select_account');
  return res.redirect(url.toString());
});

app.get('/api/auth/google/callback', async (req, res) => {
  try {
    const config = googleConfig();
    if (!config.enabled) {
      return googleLoginFail(req, res, 'Login Google belum diaktifkan. Hubungi admin kantor.');
    }

    const savedState = readGoogleState(req);
    const state = String(req.query.state || '');
    if (!savedState || !state || state !== savedState.state) {
      return googleLoginFail(req, res, 'Sesi login Google kedaluwarsa. Silakan coba lagi.');
    }
    // State sekali pakai: hapus lebih awal agar callback tidak bisa di-replay.
    res.clearCookie(GOOGLE_STATE_COOKIE, googleCookieOptions(req, 0));
    if (req.query.error) {
      return googleLoginFail(req, res, 'Login Google dibatalkan.');
    }

    const code = String(req.query.code || '');
    if (!code) {
      return googleLoginFail(req, res, 'Login Google gagal. Silakan coba lagi.');
    }

    const idToken = await exchangeGoogleCode(code, googleRedirectUri(req));
    const claims = verifyGooglePayload(
      decodeGooglePayload(idToken),
      config.clientId,
      savedState.nonceHash
    );
    if (!claims) {
      return googleLoginFail(req, res, 'Verifikasi akun Google gagal. Silakan coba lagi.');
    }
    if (config.allowedDomain && claims.domain !== config.allowedDomain) {
      return googleLoginFail(
        req,
        res,
        'Akun Google harus memakai domain kantor yang diizinkan.'
      );
    }

    const employee = db
      .prepare("SELECT * FROM employees WHERE email = ? AND email <> ''")
      .get(claims.email);
    if (!employee) {
      return googleLoginFail(req, res, 'Email Google belum terdaftar. Hubungi admin kantor.');
    }
    if (!employee.active) {
      return googleLoginFail(req, res, 'Akun tidak aktif. Hubungi admin kantor.');
    }

    endSession(req, res);
    const sid = createSession({ role: 'employee', employeeId: employee.id });
    res.cookie('absensiku_sid', sid, sessionCookieOptions(req, SESSION_TTL_MS));
    res.clearCookie(GOOGLE_STATE_COOKIE, { path: '/' });
    return res.redirect('/');
  } catch (error) {
    console.error('Login Google gagal:', error.message);
    return googleLoginFail(req, res, 'Login Google gagal. Silakan coba lagi.');
  }
});

app.post('/api/logout', (req, res) => {
  endSession(req, res);
  res.json({ ok: true });
});

app.get('/api/me', requireEmployee, (req, res) => {
  res.json({ employee: publicEmployee(req.employee) });
});

/* ------------------------------------------------------------------ */
/* Data absensi karyawan                                               */
/* ------------------------------------------------------------------ */

app.get('/api/status', requireEmployee, (req, res, next) => {
  try {
    const office = getOffice();
    const tz = office.timezone;
    const day = dayKey(new Date(), tz);
    const rows = todayRows(req.employee.id, day);
    const checkIn = mapRecord(rows.find((row) => row.type === 'in'), tz);
    const checkOut = mapRecord(rows.find((row) => row.type === 'out'), tz);
    const late = isLate(checkIn, office.work_start);

    const lastDays = [];
    for (let i = 0; i < 7; i += 1) {
      lastDays.push(dayKey(new Date(Date.now() - i * 86400000), tz));
    }
    const historyRows = db
      .prepare(
        `SELECT * FROM attendance
         WHERE employee_id = ? AND day >= ?
         ORDER BY day DESC, ts ASC`
      )
      .all(req.employee.id, lastDays[lastDays.length - 1]);
    const grouped = new Map();
    for (const row of historyRows) {
      if (!grouped.has(row.day)) grouped.set(row.day, {});
      grouped.get(row.day)[row.type] = mapRecord(row, tz);
    }
    const history = lastDays.map((historyDay) => {
      const pair = grouped.get(historyDay) || {};
      return {
        day: historyDay,
        label: shortDayLabel(historyDay),
        checkIn: pair.in || null,
        checkOut: pair.out || null,
      };
    });

    const monthPrefix = day.slice(0, 7);
    res.json({
      employee: publicEmployee(req.employee),
      office: publicOffice(office),
      today: {
        day,
        label: dayLabel(day),
        checkIn,
        checkOut,
        complete: Boolean(checkIn && checkOut),
        late,
      },
      history,
      summary: {
        month: monthPrefix,
        ...summaryForMonth(req.employee.id, monthPrefix, office.work_start),
      },
      serverTime: new Date().toISOString(),
    });
  } catch (err) {
    next(err);
  }
});

app.post('/api/attendance', requireEmployee, (req, res, next) => {
  let photoPath = null;
  try {
    const office = getOffice();
    const tz = office.timezone;

    const lat = parseCoordinate(req.body?.lat, 'Latitude', -90, 90);
    const lng = parseCoordinate(req.body?.lng, 'Longitude', -180, 180);
    const accuracy = Math.max(0, Math.min(100000, Number(req.body?.accuracy) || 0));

    const day = dayKey(new Date(), tz);
    const rows = todayRows(req.employee.id, day);
    const hasIn = rows.some((row) => row.type === 'in');
    const hasOut = rows.some((row) => row.type === 'out');
    if (hasIn && hasOut) {
      throw httpError(409, 'Absensi hari ini sudah lengkap (masuk dan keluar).');
    }
    const type = hasIn ? 'out' : 'in';

    const distance = Math.round(haversine(lat, lng, office.lat, office.lng) * 10) / 10;
    const tolerance = Math.min(accuracy, 30);
    if (distance > office.radius_m + tolerance) {
      throw httpError(422, `Anda berada ${Math.round(distance)} m dari kantor. Radius absensi ${office.radius_m} m.`, {
        code: 'OUT_OF_RANGE',
        distance_m: distance,
        radius_m: office.radius_m,
      });
    }

    photoPath = saveSelfie(req.body?.photo, req.employee.id);
    const ts = new Date().toISOString();
    let result;
    try {
      result = db
        .prepare(
          `INSERT INTO attendance
             (employee_id, office_id, type, ts, day, lat, lng, accuracy, distance_m, photo)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(req.employee.id, office.id, type, ts, day, lat, lng, accuracy, distance, photoPath);
    } catch (insertErr) {
      if (String(insertErr.message).includes('UNIQUE')) {
        throw httpError(409, 'Absensi untuk tahap ini sudah tercatat. Muat ulang halaman.');
      }
      throw insertErr;
    }

    const row = db.prepare('SELECT * FROM attendance WHERE id = ?').get(result.lastInsertRowid);
    const updatedRows = todayRows(req.employee.id, day);
    const checkIn = mapRecord(updatedRows.find((item) => item.type === 'in'), tz);
    const checkOut = mapRecord(updatedRows.find((item) => item.type === 'out'), tz);

    const origin = requestBaseUrl(req);
    syncRangeToSheets(day, day, origin);

    res.status(201).json({
      ok: true,
      type,
      message: type === 'in' ? 'Absen masuk berhasil dicatat.' : 'Absen keluar berhasil dicatat.',
      record: mapRecord(row, tz),
      today: {
        day,
        checkIn,
        checkOut,
        complete: Boolean(checkIn && checkOut),
        late: isLate(checkIn, office.work_start),
      },
    });
  } catch (err) {
    if (photoPath) removeUpload(photoPath);
    next(err);
  }
});

/* ------------------------------------------------------------------ */
/* Layanan karyawan: cuti, lembur, slip gaji, sosial media            */
/* ------------------------------------------------------------------ */

app.get('/api/leaves', requireEmployee, (req, res) => {
  const items = db
    .prepare('SELECT * FROM leave_requests WHERE employee_id = ? ORDER BY created_at DESC, id DESC')
    .all(req.employee.id);
  res.json({ items });
});

app.post('/api/leaves', requireEmployee, (req, res, next) => {
  try {
    const type = ['annual', 'sick', 'permission', 'other'].includes(req.body?.type)
      ? req.body.type
      : 'annual';
    const startDay = parseDayValue(req.body?.start_day, 'Tanggal mulai');
    const endDay = parseDayValue(req.body?.end_day, 'Tanggal selesai');
    parseDateOrder(startDay, endDay);
    const reason = parseText(req.body?.reason, 'Alasan', { required: true, min: 3, max: 500 });
    const result = db
      .prepare(
        `INSERT INTO leave_requests (employee_id, type, start_day, end_day, reason)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(req.employee.id, type, startDay, endDay, reason);
    const item = db.prepare('SELECT * FROM leave_requests WHERE id = ?').get(result.lastInsertRowid);
    res.status(201).json({ ok: true, message: 'Pengajuan cuti dikirim.', item });
  } catch (err) {
    next(err);
  }
});

app.get('/api/overtime', requireEmployee, (req, res) => {
  const items = db
    .prepare('SELECT * FROM overtime_requests WHERE employee_id = ? ORDER BY created_at DESC, id DESC')
    .all(req.employee.id);
  res.json({ items });
});

app.post('/api/overtime', requireEmployee, (req, res, next) => {
  try {
    const day = parseDayValue(req.body?.day, 'Tanggal lembur');
    const startTime = parseTimeSetting(req.body?.start_time, 'Jam mulai');
    const endTime = parseTimeSetting(req.body?.end_time, 'Jam selesai');
    if (endTime <= startTime) throw httpError(400, 'Jam selesai harus setelah jam mulai.');
    const reason = parseText(req.body?.reason, 'Alasan', { required: true, min: 3, max: 500 });
    const result = db
      .prepare(
        `INSERT INTO overtime_requests (employee_id, day, start_time, end_time, reason)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(req.employee.id, day, startTime, endTime, reason);
    const item = db.prepare('SELECT * FROM overtime_requests WHERE id = ?').get(result.lastInsertRowid);
    res.status(201).json({ ok: true, message: 'Pengajuan lembur dikirim.', item });
  } catch (err) {
    next(err);
  }
});

app.get('/api/payslips', requireEmployee, (req, res) => {
  const rows = db
    .prepare(
      'SELECT * FROM payslips WHERE employee_id = ? AND published = 1 ORDER BY period DESC'
    )
    .all(req.employee.id);
  res.json({ items: rows.map(withNetSalary) });
});

app.get('/api/social', requireEmployee, (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ items: socialLinks(true) });
});

/* ------------------------------------------------------------------ */
/* Catatan pengeluaran                                                 */
/* ------------------------------------------------------------------ */

function mapExpense(row) {
  return {
    id: row.id,
    day: row.day,
    category: row.category,
    amount: Number(row.amount) || 0,
    note: row.note || '',
    created_at: row.created_at,
  };
}

app.get('/api/expenses', requireEmployee, (req, res, next) => {
  try {
    const month = String(req.query.month || '').trim();
    const where = month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month)
      ? 'AND day LIKE ?'
      : '';
    const params = month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month)
      ? [req.employee.id, `${month}-%`]
      : [req.employee.id];
    const rows = db
      .prepare(
        `SELECT * FROM expenses WHERE employee_id = ? ${where} ORDER BY day DESC, id DESC LIMIT 200`
      )
      .all(...params);
    const total = rows.reduce((sum, row) => sum + (Number(row.amount) || 0), 0);
    res.json({ items: rows.map(mapExpense), total, month: month || null });
  } catch (err) {
    next(err);
  }
});

app.post('/api/expenses', requireEmployee, (req, res, next) => {
  try {
    const day = parseDayValue(req.body?.day, 'Tanggal');
    const category = parseText(req.body?.category, 'Kategori', { required: true, min: 2, max: 40 });
    const amount = parseMoney(req.body?.amount, 'Nominal');
    if (amount <= 0) throw httpError(400, 'Nominal harus lebih dari 0.');
    const note = parseText(req.body?.note, 'Catatan', { max: 300 });

    const info = db
      .prepare(
        'INSERT INTO expenses (employee_id, day, category, amount, note) VALUES (?, ?, ?, ?, ?)'
      )
      .run(req.employee.id, day, category, amount, note);
    const row = db.prepare('SELECT * FROM expenses WHERE id = ?').get(info.lastInsertRowid);
    res.status(201).json({ ok: true, item: mapExpense(row) });
  } catch (err) {
    next(err);
  }
});

app.delete('/api/expenses/:id', requireEmployee, (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw httpError(400, 'ID tidak valid.');
    const row = db.prepare('SELECT * FROM expenses WHERE id = ? AND employee_id = ?').get(id, req.employee.id);
    if (!row) throw httpError(404, 'Catatan tidak ditemukan.');
    db.prepare('DELETE FROM expenses WHERE id = ?').run(id);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

/* ------------------------------------------------------------------ */
/* Berita / info pasar                                                 */
/* ------------------------------------------------------------------ */

async function fetchJsonSafe(url, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'AbsenKu/1.0', Accept: 'application/json' },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function marketSignal(changePercent) {
  const c = Number(changePercent);
  if (!Number.isFinite(c)) return { label: 'Netral', tone: 'neutral', note: 'Data perubahan tidak tersedia.' };
  if (c >= 1.5) return { label: 'Potensi Naik', tone: 'up', note: 'Momentum positif kuat, tapi tetap perhatikan resistance dan volume.' };
  if (c > 0.2) return { label: 'Cenderung Naik', tone: 'up', note: 'Tren positif ringan. Cocok dipantau untuk konfirmasi lanjutan.' };
  if (c <= -1.5) return { label: 'Potensi Turun', tone: 'down', note: 'Tekanan jual cukup kuat, waspadai support berikutnya.' };
  if (c < -0.2) return { label: 'Cenderung Turun', tone: 'down', note: 'Tren negatif ringan. Tunggu sinyal pembalikan sebelum masuk.' };
  return { label: 'Sideways', tone: 'neutral', note: 'Pergerakan relatif datar, pasar menunggu katalis.' };
}

async function getWeather(office) {
  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${encodeURIComponent(office.lat)}&longitude=${encodeURIComponent(office.lng)}&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m&timezone=${encodeURIComponent(office.timezone || 'Asia/Jakarta')}`;
    const data = await fetchJsonSafe(url);
    const c = data.current || {};
    const code = Number(c.weather_code);
    const codeMap = {
      0: 'Cerah', 1: 'Cerah berawan', 2: 'Berawan sebagian', 3: 'Mendung',
      45: 'Berkabut', 48: 'Kabut rime', 51: 'Gerimis ringan', 53: 'Gerimis', 55: 'Gerimis lebat',
      61: 'Hujan ringan', 63: 'Hujan sedang', 65: 'Hujan lebat', 80: 'Hujan lokal', 81: 'Hujan lokal sedang', 82: 'Hujan lokal lebat',
      95: 'Badai petir', 96: 'Badai petir + es', 99: 'Badai petir + es lebat',
    };
    return {
      ok: true,
      location: office.name || 'Lokasi kantor',
      temperature: c.temperature_2m,
      feelsLike: c.apparent_temperature,
      humidity: c.relative_humidity_2m,
      wind: c.wind_speed_10m,
      condition: codeMap[code] || 'Kondisi tidak diketahui',
      time: c.time || null,
      source: 'Open-Meteo',
    };
  } catch (error) {
    return { ok: false, location: office?.name || 'Lokasi kantor', error: 'Cuaca tidak dapat dimuat saat ini.', source: 'Open-Meteo' };
  }
}

async function getYahooQuote(symbol) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=5d`;
  const data = await fetchJsonSafe(url);
  const meta = data?.chart?.result?.[0]?.meta;
  if (!meta) throw new Error('Data kosong');
  const price = Number(meta.regularMarketPrice);
  const prev = Number(meta.chartPreviousClose ?? meta.previousClose);
  const change = Number.isFinite(price) && Number.isFinite(prev) ? price - prev : null;
  const changePercent = Number.isFinite(change) && prev ? (change / prev) * 100 : null;
  return {
    symbol: meta.symbol || symbol,
    name: meta.shortName || meta.longName || symbol,
    currency: meta.currency || '',
    price,
    change,
    changePercent,
    marketTime: meta.regularMarketTime ? new Date(meta.regularMarketTime * 1000).toISOString() : null,
  };
}

async function getMarketGroup(symbols) {
  const items = await Promise.all(symbols.map(async (item) => {
    try {
      const quote = await getYahooQuote(item.symbol);
      return { ...item, ...quote, signal: marketSignal(quote.changePercent), ok: true };
    } catch (error) {
      return { ...item, ok: false, error: 'Data tidak tersedia' };
    }
  }));
  return items;
}

app.get('/api/news', requireEmployee, async (req, res, next) => {
  try {
    const office = getOffice();
    const [weather, indoStocks, usStocks, commodities] = await Promise.all([
      getWeather(office),
      getMarketGroup([
        { symbol: '^JKSE', label: 'IHSG' },
        { symbol: 'BBCA.JK', label: 'BBCA' },
        { symbol: 'BBRI.JK', label: 'BBRI' },
        { symbol: 'TLKM.JK', label: 'TLKM' },
      ]),
      getMarketGroup([
        { symbol: '^GSPC', label: 'S&P 500' },
        { symbol: '^IXIC', label: 'NASDAQ' },
        { symbol: '^DJI', label: 'Dow Jones' },
        { symbol: 'AAPL', label: 'Apple' },
      ]),
      getMarketGroup([
        { symbol: 'GC=F', label: 'Emas (Gold)' },
        { symbol: 'SI=F', label: 'Perak' },
        { symbol: 'USDIDR=X', label: 'USD/IDR' },
      ]),
    ]);

    const watch = [...indoStocks, ...usStocks].filter((item) => item.ok);
    const gainers = watch.filter((i) => (i.changePercent || 0) > 0).sort((a, b) => b.changePercent - a.changePercent).slice(0, 2);
    const losers = watch.filter((i) => (i.changePercent || 0) < 0).sort((a, b) => a.changePercent - b.changePercent).slice(0, 2);
    const analysis = {
      summary: watch.length
        ? `Ringkasan otomatis: ${gainers.length} saham menguat, ${losers.length} melemah dari data yang berhasil dimuat. Gunakan sebagai referensi cepat, bukan saran investasi.`
        : 'Analisa otomatis belum tersedia karena data pasar gagal dimuat.',
      gainers: gainers.map((i) => ({ label: i.label, symbol: i.symbol, changePercent: i.changePercent })),
      losers: losers.map((i) => ({ label: i.label, symbol: i.symbol, changePercent: i.changePercent })),
      disclaimer: 'Analisa ini bersifat informatif berdasarkan perubahan harga terakhir dan bukan rekomendasi beli/jual.',
    };

    res.json({
      generatedAt: new Date().toISOString(),
      weather,
      indoStocks,
      usStocks,
      commodities,
      analysis,
    });
  } catch (err) {
    next(err);
  }
});

app.get('/api/news/food-prices', requireEmployee, async (req, res, next) => {
  try {
    const office = getOffice();
    const rawLat = req.query.lat;
    const rawLng = req.query.lng;
    const lat = Number(rawLat);
    const lng = Number(rawLng);
    const hasGps =
      rawLat !== undefined &&
      rawLng !== undefined &&
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      Math.abs(lat) <= 90 &&
      Math.abs(lng) <= 180;

    let coords = null;
    if (hasGps) {
      coords = { lat, lng, source: 'gps' };
    } else if (office && Number.isFinite(Number(office.lat)) && Number.isFinite(Number(office.lng))) {
      coords = { lat: Number(office.lat), lng: Number(office.lng), source: 'office' };
    }

    res.json(await getFoodPrices(coords));
  } catch (err) {
    next(err);
  }
});


/* ------------------------------------------------------------------ */
/* Chat internal                                                       */
/* ------------------------------------------------------------------ */

function mapChat(row) {
  return {
    id: row.id,
    sender_role: row.sender_role,
    sender_name: row.sender_name,
    body: row.body,
    kind: row.kind || 'text',
    attachment: row.attachment || '',
    created_at: row.created_at,
  };
}

function normalizeChatPayload(bodyIn) {
  const kind = ['text', 'image', 'call_offer', 'call_answer', 'call_ice', 'call_end', 'call_reject'].includes(bodyIn?.kind)
    ? bodyIn.kind : 'text';
  let body = parseText(bodyIn?.body, 'Pesan', { required: kind === 'text', min: kind === 'text' ? 1 : 0, max: 1000 });
  let attachment = typeof bodyIn?.attachment === 'string' ? bodyIn.attachment : '';
  if (kind === 'image') {
    // Batasi pada raster; SVG bisa menjalankan skrip saat dibuka di tab baru.
    if (!/^data:image\/(?:jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=\s]+$/.test(attachment)) {
      throw httpError(400, 'Lampiran gambar harus JPG, PNG, atau WebP.');
    }
    if (attachment.length > 2_000_000) throw httpError(400, 'Ukuran gambar maksimal 1,5 MB.');
    if (!body) body = '[Gambar]';
  } else if (kind.startsWith('call_')) {
    // attachment carries signaling JSON (offer/answer/ice) - keep bounded
    if (attachment && attachment.length > 200_000) throw httpError(400, 'Data panggilan terlalu besar.');
    if (!body) body = '[Panggilan]';
  } else {
    attachment = '';
  }
  return { kind, body, attachment };
}

app.get('/api/chat', requireEmployee, (req, res) => {
  const sinceId = Math.max(0, Number(req.query.since_id) || 0);
  // Karyawan hanya melihat percakapannya sendiri + siaran dari admin.
  const rows = db
    .prepare(
      `SELECT id, sender_role, sender_name, body, kind, attachment, created_at
       FROM chat_messages
       WHERE id > ? AND (employee_id = ? OR sender_role = 'admin')
       ORDER BY id DESC
       LIMIT 100`
    )
    .all(sinceId, req.employee.id);
  res.json({ items: rows.reverse().map(mapChat) });
});

app.post('/api/chat', requireEmployee, (req, res, next) => {
  try {
    const { kind, body, attachment } = normalizeChatPayload(req.body || {});
    const info = db
      .prepare(
        `INSERT INTO chat_messages (sender_role, employee_id, sender_name, body, kind, attachment)
         VALUES ('employee', ?, ?, ?, ?, ?)`
      )
      .run(req.employee.id, req.employee.name, body, kind, attachment);
    const row = db.prepare('SELECT id, sender_role, sender_name, body, kind, attachment, created_at FROM chat_messages WHERE id = ?').get(info.lastInsertRowid);
    res.status(201).json({ ok: true, item: mapChat(row) });
  } catch (err) { next(err); }
});

app.get('/api/admin/chat', requireAdmin, (req, res) => {
  const sinceId = Number(req.query.since_id || 0);
  const rows = db
    .prepare(
      `SELECT id, sender_role, sender_name, body, kind, attachment, created_at
       FROM chat_messages
       WHERE id > ?
       ORDER BY id DESC
       LIMIT 100`
    )
    .all(sinceId);
  res.json({ items: rows.reverse().map(mapChat) });
});

app.post('/api/admin/chat', requireAdmin, (req, res, next) => {
  try {
    const { kind, body, attachment } = normalizeChatPayload(req.body || {});
    const info = db
      .prepare(
        `INSERT INTO chat_messages (sender_role, admin_id, sender_name, body, kind, attachment)
         VALUES ('admin', ?, ?, ?, ?, ?)`
      )
      .run(req.admin.id, req.admin.name || req.admin.username || 'Admin', body, kind, attachment);
    const row = db.prepare('SELECT id, sender_role, sender_name, body, kind, attachment, created_at FROM chat_messages WHERE id = ?').get(info.lastInsertRowid);
    res.status(201).json({ ok: true, item: mapChat(row) });
  } catch (err) { next(err); }
});

app.get('/api/rtc-config', requireEmployee, (req, res) => {
  const urls = String(process.env.TURN_URLS || process.env.TURN_URL || '').split(',').map(s => s.trim()).filter(Boolean);
  const iceServers = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
  if (urls.length &&  (process.env.TURN_USERNAME || process.env.TURN_USER) && (process.env.TURN_CREDENTIAL || process.env.TURN_PASS)) {
    iceServers.push({ urls, username: process.env.TURN_USERNAME || process.env.TURN_USER, credential: process.env.TURN_CREDENTIAL || process.env.TURN_PASS });
  }
  res.json({ iceServers });
});

app.get('/api/admin/rtc-config', requireAdmin, (req, res) => {
  const urls = String(process.env.TURN_URLS || process.env.TURN_URL || '').split(',').map(s => s.trim()).filter(Boolean);
  const iceServers = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
  if (urls.length &&  (process.env.TURN_USERNAME || process.env.TURN_USER) && (process.env.TURN_CREDENTIAL || process.env.TURN_PASS)) {
    iceServers.push({ urls, username: process.env.TURN_USERNAME || process.env.TURN_USER, credential: process.env.TURN_CREDENTIAL || process.env.TURN_PASS });
  }
  res.json({ iceServers });
});
/* ------------------------------------------------------------------ */
/* Admin                                                               */
/* ------------------------------------------------------------------ */

app.post('/api/admin/login', (req, res, next) => {
  try {
    throttleLogin(req);
    const username = String(req.body?.username || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    if (!username || !password) throw httpError(400, 'Nama pengguna dan kata sandi wajib diisi.');

    const admin = db.prepare('SELECT * FROM admins WHERE username = ?').get(username);
    if (!admin || !admin.active || !verifyPin(password, admin.password)) {
      noteLoginFailure(req);
      audit(req, 'admin.login.failed', { username });
      throw httpError(401, 'Nama pengguna atau kata sandi salah.');
    }
    clearLoginFailures(req);

    endSession(req, res);
    const sid = createSession(
      { role: 'admin', adminId: admin.id, username: admin.username, adminRole: admin.role },
      ADMIN_SESSION_TTL_MS
    );
    res.cookie('absensiku_sid', sid, sessionCookieOptions(req, ADMIN_SESSION_TTL_MS));
    audit(req, 'admin.login.success', { adminId: admin.id, username: admin.username, role: admin.role });
    res.json({
      ok: true,
      role: 'admin',
      admin: publicAdmin(admin),
      must_change_password: usesBuiltInPassword(admin),
    });
  } catch (err) {
    next(err);
  }
});

app.get('/api/admin/me', requireAdmin, (req, res) => {
  res.json({
    role: 'admin',
    admin: publicAdmin(req.admin),
    must_change_password: usesBuiltInPassword(req.admin),
  });
});

app.post('/api/admin/change-password', requireAdmin, async (req, res, next) => {
  try {
    const admin = req.admin;
    const current = String(req.body?.current_password || '');
    const next_ = String(req.body?.new_password || '');

    if (!verifyPin(current, admin.password)) {
      throw httpError(401, 'Kata sandi saat ini salah.');
    }
    if (next_.length < 8) {
      throw httpError(400, 'Kata sandi baru minimal 8 karakter.');
    }
    if (next_ === current) {
      throw httpError(400, 'Kata sandi baru harus berbeda dari kata sandi saat ini.');
    }

    db.prepare('UPDATE admins SET password = ? WHERE id = ?').run(hashPin(next_), admin.id);
    audit(req, 'admin.password.changed', { adminId: admin.id, username: admin.username });
    invalidateSessions(
      (session) =>
        session.role === 'admin' &&
        session.adminId === admin.id &&
        session.sid !== req.session.sid
    );
    return res.json({
      ok: true,
      message: 'Kata sandi berhasil diganti.',
      must_change_password: false,
    });
  } catch (err) {
    return next(err);
  }
});

app.get('/api/admin/attendance', requireAdmin, (req, res, next) => {
  try {
    const { from, to, office } = readDateRange(req.query);
    const rows = attendanceRowsBetween(from, to);
    const groups = buildDailyGroups(rows, office.timezone);
    res.json({
      from,
      to,
      office: publicOffice(office),
      stats: statsForDay(to, office.timezone, office.work_start),
      rows: groups,
    });
  } catch (err) {
    next(err);
  }
});

app.get('/api/admin/export', requireAdmin, (req, res, next) => {
  try {
    const { from, to, office } = readDateRange(req.query);
    const rows = attendanceRowsBetween(from, to);
    const groups = buildDailyGroups(rows, office.timezone);
    const origin = requestBaseUrl(req);

    const header = [
      'Tanggal',
      'Hari',
      'NIP',
      'Nama',
      'Jam Masuk',
      'Jam Keluar',
      'Jarak Masuk (m)',
      'Jarak Keluar (m)',
      'Akurasi Masuk (m)',
      'Akurasi Keluar (m)',
      'Latitude Masuk',
      'Longitude Masuk',
      'Latitude Keluar',
      'Longitude Keluar',
      'Foto Masuk',
      'Foto Keluar',
    ];
    const lines = [header.join(',')];
    for (const group of groups) {
      lines.push(
        [
          group.day,
          dayLabel(group.day),
          group.employee.nip,
          group.employee.name,
          group.in?.time || '',
          group.out?.time || '',
          group.in?.distance_m ?? '',
          group.out?.distance_m ?? '',
          group.in?.accuracy ?? '',
          group.out?.accuracy ?? '',
          group.in?.lat ?? '',
          group.in?.lng ?? '',
          group.out?.lat ?? '',
          group.out?.lng ?? '',
          group.in?.photo ? origin + group.in.photo : '',
          group.out?.photo ? origin + group.out.photo : '',
        ]
          .map(escapeCsv)
          .join(',')
      );
    }

    const filename = `absensi-${from}-${to}.csv`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(`\uFEFF${lines.join('\r\n')}`);
  } catch (err) {
    next(err);
  }
});

app.get('/api/admin/sheets/status', requireAdmin, (req, res) => {
  const config = sheetsConfig();
  res.json({
    configured: Boolean(config.url),
    source: config.source,
    token_source: config.tokenSource,
    url: config.savedUrl,
    token_set: config.hasSavedToken,
  });
});

app.get('/api/admin/sheets/settings', requireAdmin, (req, res) => {
  const config = sheetsConfig();
  res.json({
    url: config.savedUrl,
    token_set: config.hasSavedToken,
    configured: Boolean(config.url),
    source: config.source,
    token_source: config.tokenSource,
  });
});

app.put('/api/admin/sheets/settings', requireAdmin, (req, res, next) => {
  try {
    if (req.body?.url !== undefined) {
      const url = String(req.body.url || '').trim();
      if (url && !/^https:\/\/\S+$/i.test(url)) {
        throw httpError(400, 'URL webhook harus diawali https://');
      }
      if (url.length > 2048) throw httpError(400, 'URL webhook terlalu panjang.');
      if (url) setSetting(SHEETS_URL_KEY, url);
      else db.prepare('DELETE FROM settings WHERE key = ?').run(SHEETS_URL_KEY);
    }

    if (req.body?.token !== undefined && String(req.body.token) !== '') {
      const token = String(req.body.token).trim();
      if (token.length > 200) throw httpError(400, 'Token terlalu panjang.');
      setSetting(SHEETS_TOKEN_KEY, token);
    }

    if (req.body?.clear_token === true) {
      db.prepare('DELETE FROM settings WHERE key = ?').run(SHEETS_TOKEN_KEY);
    }

    const config = sheetsConfig();
    audit(req, 'admin.sheets.settings.updated', { adminId: req.admin?.id, configured: Boolean(config.url), source: config.source, tokenSet: config.hasSavedToken });
    res.json({
      ok: true,
      message: 'Pengaturan Google Sheets disimpan.',
      url: config.savedUrl,
      token_set: config.hasSavedToken,
      configured: Boolean(config.url),
      source: config.source,
    token_source: config.tokenSource,
    });
  } catch (err) {
    next(err);
  }
});

app.post('/api/admin/sheets/test', requireAdmin, async (req, res, next) => {
  try {
    const { url, token } = sheetsConfig();
    if (!url) throw httpError(400, 'URL webhook Google Sheets belum diatur.');
    const result = await postToSheets(url, token, {
      source: 'AbsenKu',
      test: true,
      rows: [],
    });
    audit(req, 'admin.sheets.test', { adminId: req.admin?.id, ok: true });
    res.json({ ok: true, message: 'Koneksi ke Google Sheets berhasil.', result });
  } catch (err) {
    next(err);
  }
});

app.post('/api/admin/sync-sheets', requireAdmin, async (req, res, next) => {
  try {
    const { url, token } = sheetsConfig();
    if (!url) {
      throw httpError(
        400,
        'Sinkronisasi Google Sheets belum diatur. Buka tab Spreadsheet dan isi URL webhook.'
      );
    }
    const { from, to } = readDateRange(req.query);
    const origin = requestBaseUrl(req);
    const payload = buildSheetsPayload(from, to, origin);
    if (!payload.rows.length) {
      return res.json({
        ok: true,
        synced: 0,
        message: 'Tidak ada absensi pada rentang tanggal tersebut.',
      });
    }
    const result = await postToSheets(url, token, payload);
    audit(req, 'admin.sheets.sync', { adminId: req.admin?.id, from, to, rows: payload.rows.length });
    return res.json({
      ok: true,
      synced: payload.rows.length,
      message: `${payload.rows.length} baris disinkronkan ke Google Sheets.`,
      result,
    });
  } catch (err) {
    return next(err);
  }
});

app.get('/api/admin/leaves', requireAdmin, (req, res, next) => {
  try {
    const rawStatus = String(req.query.status || '').trim();
    const status = rawStatus ? parseReviewStatus(rawStatus) : null;
    const where = status ? 'WHERE l.status = ?' : '';
    const params = status ? [status] : [];
    const items = db
      .prepare(
        `SELECT l.*, e.nip AS employee_nip, e.name AS employee_name
         FROM leave_requests l
         JOIN employees e ON e.id = l.employee_id
         ${where}
         ORDER BY CASE l.status WHEN 'pending' THEN 0 ELSE 1 END, l.created_at DESC, l.id DESC`
      )
      .all(...params);
    res.json({ items });
  } catch (err) {
    next(err);
  }
});

app.put('/api/admin/leaves/:id', requireAdmin, (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    const row = db.prepare('SELECT * FROM leave_requests WHERE id = ?').get(id);
    if (!row) throw httpError(404, 'Pengajuan cuti tidak ditemukan.');
    const status = parseReviewStatus(req.body?.status);
    const note = parseText(req.body?.admin_note, 'Catatan admin', { max: 500 });
    db.prepare(
      `UPDATE leave_requests
       SET status = ?, admin_note = ?, reviewed_by = ?, reviewed_at = datetime('now')
       WHERE id = ?`
    ).run(status, note, req.admin.username, id);
    audit(req, 'admin.leave.reviewed', { adminId: req.admin?.id, requestId: id, status });
    res.json({ ok: true, message: 'Status cuti diperbarui.' });
  } catch (err) {
    next(err);
  }
});

app.get('/api/admin/overtime', requireAdmin, (req, res, next) => {
  try {
    const rawStatus = String(req.query.status || '').trim();
    const status = rawStatus ? parseReviewStatus(rawStatus) : null;
    const where = status ? 'WHERE o.status = ?' : '';
    const params = status ? [status] : [];
    const items = db
      .prepare(
        `SELECT o.*, e.nip AS employee_nip, e.name AS employee_name
         FROM overtime_requests o
         JOIN employees e ON e.id = o.employee_id
         ${where}
         ORDER BY CASE o.status WHEN 'pending' THEN 0 ELSE 1 END, o.created_at DESC, o.id DESC`
      )
      .all(...params);
    res.json({ items });
  } catch (err) {
    next(err);
  }
});

app.put('/api/admin/overtime/:id', requireAdmin, (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    const row = db.prepare('SELECT * FROM overtime_requests WHERE id = ?').get(id);
    if (!row) throw httpError(404, 'Pengajuan lembur tidak ditemukan.');
    const status = parseReviewStatus(req.body?.status);
    const note = parseText(req.body?.admin_note, 'Catatan admin', { max: 500 });
    db.prepare(
      `UPDATE overtime_requests
       SET status = ?, admin_note = ?, reviewed_by = ?, reviewed_at = datetime('now')
       WHERE id = ?`
    ).run(status, note, req.admin.username, id);
    audit(req, 'admin.overtime.reviewed', { adminId: req.admin?.id, requestId: id, status });
    res.json({ ok: true, message: 'Status lembur diperbarui.' });
  } catch (err) {
    next(err);
  }
});

app.get('/api/admin/social', requireAdmin, (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ items: socialLinks(false) });
});

app.put('/api/admin/social', requireAdmin, (req, res, next) => {
  try {
    for (const platform of SOCIAL_PLATFORMS) {
      if (req.body?.[platform.key] === undefined) continue;
      const value = normalizeSocialValue(platform, req.body[platform.key]);
      if (value) setSetting(socialSettingKey(platform.key), value);
      else db.prepare('DELETE FROM settings WHERE key = ?').run(socialSettingKey(platform.key));
    }
    audit(req, 'admin.social.updated', { adminId: req.admin?.id });
    res.json({ ok: true, message: 'Akun sosial media disimpan.', items: socialLinks(false) });
  } catch (err) {
    next(err);
  }
});

app.get('/api/admin/payslips', requireAdmin, (req, res, next) => {
  try {
    const period = req.query.period ? parsePeriod(req.query.period) : null;
    const employeeId = req.query.employee_id ? Number(req.query.employee_id) : null;
    const clauses = [];
    const params = [];
    if (period) {
      clauses.push('p.period = ?');
      params.push(period);
    }
    if (employeeId) {
      clauses.push('p.employee_id = ?');
      params.push(employeeId);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = db
      .prepare(
        `SELECT p.*, e.nip AS employee_nip, e.name AS employee_name
         FROM payslips p
         JOIN employees e ON e.id = p.employee_id
         ${where}
         ORDER BY p.period DESC, e.name ASC`
      )
      .all(...params);
    res.json({ items: rows.map(withNetSalary) });
  } catch (err) {
    next(err);
  }
});

app.post('/api/admin/payslips', requireAdmin, (req, res, next) => {
  try {
    const data = validatePayslipBody(req.body);
    const employee = db.prepare('SELECT id FROM employees WHERE id = ?').get(data.employeeId);
    if (!employee) throw httpError(404, 'Karyawan tidak ditemukan.');
    const existing = db
      .prepare('SELECT id FROM payslips WHERE employee_id = ? AND period = ?')
      .get(data.employeeId, data.period);
    if (existing) throw httpError(409, 'Slip gaji periode ini sudah ada. Gunakan tombol Edit.');

    const result = db
      .prepare(
        `INSERT INTO payslips
           (employee_id, period, base_salary, allowances, overtime_pay, deductions, note, published)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        data.employeeId,
        data.period,
        data.baseSalary,
        data.allowances,
        data.overtimePay,
        data.deductions,
        data.note,
        data.published
      );
    const item = db.prepare('SELECT * FROM payslips WHERE id = ?').get(result.lastInsertRowid);
    audit(req, 'admin.payslip.created', { adminId: req.admin?.id, payslipId: item.id, employeeId: data.employeeId, period: data.period });
    res.status(201).json({ ok: true, message: 'Slip gaji disimpan.', item: withNetSalary(item) });
  } catch (err) {
    next(err);
  }
});

app.put('/api/admin/payslips/:id', requireAdmin, (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    const row = db.prepare('SELECT * FROM payslips WHERE id = ?').get(id);
    if (!row) throw httpError(404, 'Slip gaji tidak ditemukan.');
    const data = validatePayslipBody(req.body);
    const employee = db.prepare('SELECT id FROM employees WHERE id = ?').get(data.employeeId);
    if (!employee) throw httpError(404, 'Karyawan tidak ditemukan.');
    const duplicate = db
      .prepare('SELECT id FROM payslips WHERE employee_id = ? AND period = ? AND id != ?')
      .get(data.employeeId, data.period, id);
    if (duplicate) throw httpError(409, 'Slip gaji periode ini sudah ada untuk karyawan tersebut.');

    db.prepare(
      `UPDATE payslips
       SET employee_id = ?, period = ?, base_salary = ?, allowances = ?, overtime_pay = ?,
           deductions = ?, note = ?, published = ?
       WHERE id = ?`
    ).run(
      data.employeeId,
      data.period,
      data.baseSalary,
      data.allowances,
      data.overtimePay,
      data.deductions,
      data.note,
      data.published,
      id
    );
    const item = db.prepare('SELECT * FROM payslips WHERE id = ?').get(id);
    audit(req, 'admin.payslip.updated', { adminId: req.admin?.id, payslipId: id, employeeId: data.employeeId, period: data.period });
    res.json({ ok: true, message: 'Slip gaji diperbarui.', item: withNetSalary(item) });
  } catch (err) {
    next(err);
  }
});

app.delete('/api/admin/payslips/:id', requireAdmin, (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    const row = db.prepare('SELECT * FROM payslips WHERE id = ?').get(id);
    if (!row) throw httpError(404, 'Slip gaji tidak ditemukan.');
    db.prepare('DELETE FROM payslips WHERE id = ?').run(id);
    audit(req, 'admin.payslip.deleted', { adminId: req.admin?.id, payslipId: id });
    res.json({ ok: true, message: 'Slip gaji dihapus.' });
  } catch (err) {
    next(err);
  }
});

app.get('/api/admin/employees', requireAdmin, (req, res) => {
  const rows = db
    .prepare(
      `SELECT e.id, e.nip, e.name, e.email, e.active, e.created_at,
              (SELECT COUNT(*) FROM attendance a WHERE a.employee_id = e.id) AS attendance_count
       FROM employees e
       ORDER BY e.active DESC, e.name ASC`
    )
    .all();
  res.json({ employees: rows });
});

app.post('/api/admin/employees', requireAdmin, (req, res, next) => {
  try {
    const nip = String(req.body?.nip || '').trim();
    const name = String(req.body?.name || '').trim();
    const pin = String(req.body?.pin || '').trim();
    const email = normalizeEmail(req.body?.email);
    if (!/^[A-Za-z0-9._-]{3,24}$/.test(nip)) {
      throw httpError(400, 'NIP harus 3-24 karakter (huruf, angka, titik, garis bawah, strip).');
    }
    if (name.length < 2 || name.length > 80) {
      throw httpError(400, 'Nama harus 2-80 karakter.');
    }
    if (!/^.{4,32}$/.test(pin)) {
      throw httpError(400, 'PIN harus 4-32 karakter.');
    }
    if (String(req.body?.email || '').trim() && !email) {
      throw httpError(400, 'Format email tidak valid.');
    }
    if (email && db.prepare('SELECT id FROM employees WHERE email = ?').get(email)) {
      throw httpError(409, 'Email sudah dipakai karyawan lain.');
    }
    const exists = db.prepare('SELECT id FROM employees WHERE nip = ?').get(nip);
    if (exists) throw httpError(409, 'NIP sudah digunakan.');

    const result = db
      .prepare('INSERT INTO employees (nip, name, pin, email, role) VALUES (?, ?, ?, ?, ?)')
      .run(nip, name, hashPin(pin), email, 'employee');
    const employee = db
      .prepare('SELECT id, nip, name, email, active FROM employees WHERE id = ?')
      .get(result.lastInsertRowid);
    audit(req, 'admin.employee.created', { adminId: req.admin?.id, employeeId: employee.id, nip, email });
    res.status(201).json({ employee });
  } catch (err) {
    next(err);
  }
});

app.put('/api/admin/employees/:id', requireAdmin, (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    const employee = db.prepare('SELECT * FROM employees WHERE id = ?').get(id);
    if (!employee) throw httpError(404, 'Karyawan tidak ditemukan.');

    const name = req.body?.name !== undefined ? String(req.body.name).trim() : employee.name;
    if (name.length < 2 || name.length > 80) throw httpError(400, 'Nama harus 2-80 karakter.');

    let email = employee.email || '';
    if (req.body?.email !== undefined) {
      const rawEmail = String(req.body.email || '').trim();
      email = normalizeEmail(rawEmail);
      if (rawEmail && !email) throw httpError(400, 'Format email tidak valid.');
      if (email) {
        const duplicate = db
          .prepare('SELECT id FROM employees WHERE email = ? AND id != ?')
          .get(email, id);
        if (duplicate) throw httpError(409, 'Email sudah dipakai karyawan lain.');
      }
    }

    const active =
      req.body?.active === undefined ? employee.active : req.body.active === true || req.body.active === 1 ? 1 : 0;

    let pinHash = employee.pin;
    if (req.body?.pin !== undefined && String(req.body.pin).trim() !== '') {
      const pin = String(req.body.pin).trim();
      if (!/^.{4,32}$/.test(pin)) throw httpError(400, 'PIN harus 4-32 karakter.');
      pinHash = hashPin(pin);
    }

    db.prepare('UPDATE employees SET name = ?, active = ?, pin = ?, email = ? WHERE id = ?').run(
      name,
      active,
      pinHash,
      email,
      id
    );
    if (!active || pinHash !== employee.pin) {
      invalidateSessions((session) => session.role === 'employee' && session.employeeId === id);
    }
    const updated = db
      .prepare('SELECT id, nip, name, email, active, created_at FROM employees WHERE id = ?')
      .get(id);
    audit(req, 'admin.employee.updated', { adminId: req.admin?.id, employeeId: id, active, pinReset: pinHash !== employee.pin, email });
    res.json({ employee: updated });
  } catch (err) {
    next(err);
  }
});

app.delete('/api/admin/employees/:id', requireAdmin, (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    const employee = db.prepare('SELECT * FROM employees WHERE id = ?').get(id);
    if (!employee) throw httpError(404, 'Karyawan tidak ditemukan.');

    const total = db.prepare('SELECT COUNT(*) AS total FROM attendance WHERE employee_id = ?').get(id).total;
    invalidateSessions((session) => session.role === 'employee' && session.employeeId === id);
    if (total > 0) {
      db.prepare('UPDATE employees SET active = 0 WHERE id = ?').run(id);
      audit(req, 'admin.employee.deactivated', { adminId: req.admin?.id, employeeId: id, nip: employee.nip });
      return res.json({
        ok: true,
        deactivated: true,
        message: 'Karyawan dinonaktifkan karena memiliki riwayat absensi (data tetap tersimpan).',
      });
    }
    db.prepare('DELETE FROM employees WHERE id = ?').run(id);
    audit(req, 'admin.employee.deleted', { adminId: req.admin?.id, employeeId: id, nip: employee.nip });
    return res.json({ ok: true, deleted: true, message: 'Karyawan dihapus.' });
  } catch (err) {
    return next(err);
  }
});

/* Kelola akun admin (khusus superadmin) */

function activeSuperadminCount(excludeId = 0) {
  return db
    .prepare("SELECT COUNT(*) AS total FROM admins WHERE role = 'superadmin' AND active = 1 AND id != ?")
    .get(excludeId).total;
}

app.get('/api/admin/users', requireAdmin, requireSuperadmin, (req, res) => {
  const rows = db.prepare('SELECT * FROM admins ORDER BY role DESC, username ASC').all();
  res.json({ users: rows.map(publicAdmin), currentId: req.admin.id });
});

app.post('/api/admin/users', requireAdmin, requireSuperadmin, (req, res, next) => {
  try {
    const username = String(req.body?.username || '').trim().toLowerCase();
    const name = String(req.body?.name || '').trim();
    const password = String(req.body?.password || '');
    const role = String(req.body?.role || 'admin').toLowerCase();

    if (!/^[a-z0-9._-]{3,24}$/.test(username)) {
      throw httpError(400, 'Nama pengguna harus 3-24 karakter (huruf kecil, angka, titik, garis bawah, strip).');
    }
    if (name.length < 2 || name.length > 80) throw httpError(400, 'Nama harus 2-80 karakter.');
    if (password.length < 8 || password.length > 72) {
      throw httpError(400, 'Kata sandi harus 8-72 karakter.');
    }
    if (!['admin', 'superadmin'].includes(role)) throw httpError(400, 'Peran tidak valid.');
    if (db.prepare('SELECT id FROM admins WHERE username = ?').get(username)) {
      throw httpError(409, 'Nama pengguna sudah digunakan.');
    }

    const result = db
      .prepare('INSERT INTO admins (username, name, password, role) VALUES (?, ?, ?, ?)')
      .run(username, name, hashPin(password), role);
    const admin = db.prepare('SELECT * FROM admins WHERE id = ?').get(result.lastInsertRowid);
    audit(req, 'admin.user.created', { adminId: req.admin?.id, targetAdminId: admin.id, username, role });
    res.status(201).json({ user: publicAdmin(admin) });
  } catch (err) {
    next(err);
  }
});

app.put('/api/admin/users/:id', requireAdmin, requireSuperadmin, (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    const target = db.prepare('SELECT * FROM admins WHERE id = ?').get(id);
    if (!target) throw httpError(404, 'Akun admin tidak ditemukan.');

    const name = req.body?.name !== undefined ? String(req.body.name).trim() : target.name;
    if (name.length < 2 || name.length > 80) throw httpError(400, 'Nama harus 2-80 karakter.');

    const role = req.body?.role !== undefined ? String(req.body.role).toLowerCase() : target.role;
    if (!['admin', 'superadmin'].includes(role)) throw httpError(400, 'Peran tidak valid.');

    const active =
      req.body?.active === undefined ? target.active : req.body.active === true || req.body.active === 1 ? 1 : 0;

    if (target.id === req.admin.id && role !== 'superadmin') {
      throw httpError(400, 'Anda tidak dapat menurunkan peran akun sendiri.');
    }
    if (target.id === req.admin.id && !active) {
      throw httpError(400, 'Anda tidak dapat menonaktifkan akun sendiri.');
    }
    if (target.role === 'superadmin' && (role !== 'superadmin' || !active) && activeSuperadminCount(target.id) === 0) {
      throw httpError(400, 'Minimal harus ada satu akun superadmin yang aktif.');
    }

    let passwordHash = target.password;
    if (req.body?.password !== undefined && String(req.body.password) !== '') {
      const password = String(req.body.password);
      if (password.length < 8 || password.length > 72) {
        throw httpError(400, 'Kata sandi harus 8-72 karakter.');
      }
      passwordHash = hashPin(password);
    }

    db.prepare('UPDATE admins SET name = ?, password = ?, role = ?, active = ? WHERE id = ?').run(
      name,
      passwordHash,
      role,
      active,
      id
    );
    if (passwordHash !== target.password || !active || role !== target.role) {
      invalidateSessions(
        (session) =>
          session.role === 'admin' &&
          session.adminId === id &&
          session.sid !== req.session.sid
      );
    }
    const updated = db.prepare('SELECT * FROM admins WHERE id = ?').get(id);
    audit(req, 'admin.user.updated', { adminId: req.admin?.id, targetAdminId: id, role: updated.role, active: Boolean(updated.active), passwordChanged: passwordHash !== target.password });
    res.json({ user: publicAdmin(updated) });
  } catch (err) {
    next(err);
  }
});

app.delete('/api/admin/users/:id', requireAdmin, requireSuperadmin, (req, res, next) => {
  try {
    const id = parseId(req.params.id);
    const target = db.prepare('SELECT * FROM admins WHERE id = ?').get(id);
    if (!target) throw httpError(404, 'Akun admin tidak ditemukan.');
    if (target.id === req.admin.id) throw httpError(400, 'Anda tidak dapat menghapus akun sendiri.');
    if (target.role === 'superadmin' && activeSuperadminCount(target.id) === 0) {
      throw httpError(400, 'Minimal harus ada satu akun superadmin yang aktif.');
    }
    db.prepare('DELETE FROM admins WHERE id = ?').run(id);
    invalidateSessions((session) => session.role === 'admin' && session.adminId === id);
    audit(req, 'admin.user.deleted', { adminId: req.admin?.id, targetAdminId: id, username: target.username });
    res.json({ ok: true, message: 'Akun admin dihapus.' });
  } catch (err) {
    next(err);
  }
});

app.get('/api/admin/office', requireAdmin, (req, res) => {
  const office = getOffice();
  res.json({ office: publicOffice(office), employees: db.prepare('SELECT COUNT(*) AS total FROM employees WHERE active = 1').get().total });
});

app.put('/api/admin/office', requireAdmin, (req, res, next) => {
  try {
    const office = getOffice();
    const name = req.body?.name !== undefined ? String(req.body.name).trim() : office.name;
    if (name.length < 2 || name.length > 80) throw httpError(400, 'Nama kantor harus 2-80 karakter.');

    const lat = parseCoordinate(req.body?.lat ?? office.lat, 'Latitude', -90, 90);
    const lng = parseCoordinate(req.body?.lng ?? office.lng, 'Longitude', -180, 180);
    const radius = Math.round(Number(req.body?.radius_m ?? office.radius_m));
    if (!Number.isFinite(radius) || radius < 20 || radius > 5000) {
      throw httpError(400, 'Radius harus antara 20 sampai 5000 meter.');
    }
    const timezone = req.body?.timezone !== undefined ? String(req.body.timezone) : office.timezone;
    if (!isValidTimezone(timezone)) throw httpError(400, 'Zona waktu tidak valid.');
    const workStart = parseTimeSetting(req.body?.work_start ?? office.work_start, 'Jam masuk');
    const workEnd = parseTimeSetting(req.body?.work_end ?? office.work_end, 'Jam pulang');

    db.prepare(
      `UPDATE offices
       SET name = ?, lat = ?, lng = ?, radius_m = ?, timezone = ?, work_start = ?, work_end = ?
       WHERE id = ?`
    ).run(name, lat, lng, radius, timezone, workStart, workEnd, office.id);

    audit(req, 'admin.office.updated', { adminId: req.admin?.id, name, lat, lng, radius_m: radius, timezone, workStart, workEnd });
    res.json({ office: publicOffice(getOffice()) });
  } catch (err) {
    next(err);
  }
});

/* ------------------------------------------------------------------ */
/* Berkas statis                                                       */
/* ------------------------------------------------------------------ */

app.use('/uploads', (req, res, next) => {
  const session = getSession(req);
  if (!session) return res.status(401).end();
  if (session.role === 'employee') {
    const filename = path.basename(req.path);
    if (!filename.startsWith(`selfie-${session.employeeId}-`)) {
      return res.status(403).end();
    }
  }
  return next();
}, express.static(UPLOAD_DIR, {
  fallthrough: false,
  setHeaders(res) {
    // Foto bersifat privat: jangan simpan di cache browser/disk.
    res.setHeader('Cache-Control', 'private, no-store');
  },
}));

const PUBLIC_DIR = path.join(__dirname, 'public');
app.use(express.static(PUBLIC_DIR, {
  etag: true,
  lastModified: true,
  setHeaders(res, filePath) {
    if (filePath.endsWith('.html')) {
      res.setHeader('Cache-Control', 'no-cache');
    } else {
      res.setHeader('Cache-Control', 'public, max-age=300, must-revalidate');
    }
  },
}));
app.get('/admin', (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'admin.html')));

app.use('/api', (req, res) => {
  res.status(404).json({ error: 'Endpoint tidak ditemukan.' });
});

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  let status = Number(err.status) || 500;
  let message = err.message || 'Terjadi kesalahan pada server.';
  if (status >= 500) {
    console.error(err);
    if (!err.expose) {
      message = 'Terjadi kesalahan pada server.';
      status = 500;
    }
  }
  if (err.type === 'entity.too.large') {
    status = 413;
    message = 'Data yang dikirim terlalu besar.';
  }
  const extra = {};
  if (err.code === 'OUT_OF_RANGE') {
    extra.code = err.code;
    extra.distance_m = err.distance_m;
    extra.radius_m = err.radius_m;
  }
  res.status(status).json({ error: message, ...extra });
});

const AUDIT_LOG = path.join(__dirname, 'data', 'audit.log');
function audit(req, event, details = {}) {
  const actorRole = req?.admin ? 'admin' : req?.session?.role || null;
  const actorId = req?.admin?.id ?? req?.session?.employeeId ?? req?.session?.adminId ?? null;
  const entry = {
    ts: new Date().toISOString(),
    event,
    ip: req?.ip || null,
    actorRole,
    actorId,
    ...details,
  };
  try {
    fs.mkdirSync(path.dirname(AUDIT_LOG), { recursive: true });
    fs.appendFileSync(AUDIT_LOG, JSON.stringify(entry) + '\n');
  } catch {
    /* audit log file tidak boleh menggagalkan request */
  }
  try {
    db.prepare(
      'INSERT INTO audit_logs (ts, actor_role, actor_id, event, ip, detail) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(entry.ts, actorRole, actorId, String(event), entry.ip, JSON.stringify(details || {}));
  } catch {
    /* audit log DB tidak boleh menggagalkan request */
  }
  console.info('[audit]', JSON.stringify(entry));
}

const useTls = Boolean(process.env.SSL_KEY && process.env.SSL_CERT);
let server = app;
if (useTls) {
  server = https.createServer(
    {
      key: fs.readFileSync(process.env.SSL_KEY),
      cert: fs.readFileSync(process.env.SSL_CERT),
    },
    app
  );
}
const scheme = useTls ? 'https' : 'http';

server.listen(PORT, () => {
  const office = getOffice();
  const network = Object.values(os.networkInterfaces())
    .flat()
    .filter((iface) => iface && iface.family === 'IPv4' && !iface.internal)
    .map((iface) => iface.address);

  console.log(`\n  AbsenKu berjalan di ${scheme}://localhost:${PORT}`);
  console.log(`  Panel admin    : ${scheme}://localhost:${PORT}/admin`);
  console.log(
    `  Akun default   : superadmin / ${process.env.SUPERADMIN_PASSWORD ? '(dari SUPERADMIN_PASSWORD)' : 'superadmin123'} (superadmin)`
  );
  console.log(
    `                   admin / ${process.env.ADMIN_PASSWORD ? '(dari ADMIN_PASSWORD)' : 'admin123'} (admin)`
  );
  console.log(`  Kantor         : ${office.name} (${office.lat}, ${office.lng}) radius ${office.radius_m} m`);
  console.log(`  Zona waktu     : ${office.timezone}`);
  if (network.length) {
    console.log(`  Akses jaringan : ${network.map((ip) => `${scheme}://${ip}:${PORT}`).join(', ')}`);
  }
  if (!useTls && network.length) {
    console.log(
      '\n  Catatan: kamera dan GPS browser hanya aktif di localhost atau HTTPS.\n' +
        '  Untuk membuka dari HP, gunakan HTTPS (set SSL_KEY & SSL_CERT atau reverse proxy).\n'
    );
  } else {
    console.log('');
  }
});

