'use strict';

import { Hono } from 'hono';

import {
  httpError,
  dayKey,
  isValidDay,
  isValidTimezone,
  timeHM,
  minutesOfDay,
  dayLabel,
  shortDayLabel,
  haversine,
  escapeCsv,
  randomHex,
  hashPassword,
  verifyPassword,
  getCookie,
  sessionSetCookie,
  sessionClearCookie,
  saveSelfie,
  removeUpload,
  photoContentType,
  sha256Hex,
} from './lib.js';
import {
  all,
  first,
  run,
  getOffice,
  getSetting,
  setSetting,
  ensureReady,
} from './db.js';
import { getFoodPrices } from './food-prices.js';

const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const LOGIN_WINDOW_MS = 10 * 60 * 1000;

const app = new Hono();

/* ------------------------------------------------------------------ */
/* Header keamanan                                                     */
/* ------------------------------------------------------------------ */

app.use('*', async (c, next) => {
  await next();
  const res = c.res;
  const headers = new Headers(res.headers);
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('X-Frame-Options', 'SAMEORIGIN');
  headers.set('Referrer-Policy', 'same-origin');
  headers.set(
    'Content-Security-Policy',
    "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'"
  );
  c.res = new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  });
});

/* ------------------------------------------------------------------ */
/* Helper umum                                                         */
/* ------------------------------------------------------------------ */

function publicEmployee(row) {
  return {
    id: row.id,
    nip: row.nip,
    name: row.name,
    role: row.role,
    email: row.email || '',
  };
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

/** Kata sandi bawaan bawaan aplikasi (bukan secret), atau null. */
function builtInPasswordFor(admin) {
  if (admin.username === 'superadmin') return 'superadmin123';
  if (admin.username === 'admin') return 'admin123';
  return null;
}

async function usesBuiltInPassword(admin) {
  const builtIn = builtInPasswordFor(admin);
  if (!builtIn) return false;
  return verifyPassword(builtIn, admin.password);
}

async function rejectBuiltInAdminInProduction(env, admin) {
  if (
    String(env.NODE_ENV || '') === 'production' &&
    String(env.ALLOW_DEFAULT_PASSWORDS || '').toLowerCase() !== 'true' &&
    (await usesBuiltInPassword(admin))
  ) {
    throw exposedError(
      503,
      'Kata sandi admin bawaan masih digunakan. Ganti lewat Panel Admin atau set secret SUPERADMIN_PASSWORD / ADMIN_PASSWORD.'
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

function mailConfig(env) {
  const provider =
    String(env.MAIL_PROVIDER || (env.RESEND_API_KEY ? 'resend' : 'brevo'))
      .trim()
      .toLowerCase() === 'resend'
      ? 'resend'
      : 'brevo';
  const apiKey = String(
    provider === 'resend' ? env.RESEND_API_KEY : env.BREVO_API_KEY
  ).trim();
  const from = normalizeEmail(env.MAIL_FROM);
  const fromName = String(env.MAIL_FROM_NAME || 'AbsenKu').trim().slice(0, 80);
  return { provider, apiKey, from, fromName, configured: Boolean(apiKey && from) };
}

/** Error yang pesannya aman ditampilkan ke pengguna. */
function exposedError(status, message) {
  const error = httpError(status, message);
  error.expose = true;
  return error;
}

/** Kirim email lewat API HTTP (Brevo atau Resend) agar sama untuk Node & Worker. */
async function sendMail(env, { to, subject, text, html }) {
  const config = mailConfig(env);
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
  const values = crypto.getRandomValues(new Uint32Array(1));
  return String(values[0] % 1000000).padStart(6, '0');
}

/* ------------------------------------------------------------------ */
/* Login dengan Google                                                 */
/* ------------------------------------------------------------------ */

const GOOGLE_STATE_COOKIE = 'absensiku_gstate';
const GOOGLE_STATE_TTL_S = 10 * 60;

function googleConfig(env) {
  const clientId = String(env.GOOGLE_CLIENT_ID || '').trim();
  const clientSecret = String(env.GOOGLE_CLIENT_SECRET || '').trim();
  const allowedDomain = String(env.GOOGLE_ALLOWED_DOMAIN || '')
    .trim()
    .toLowerCase()
    .replace(/^@/, '');
  return { clientId, clientSecret, allowedDomain, enabled: Boolean(clientId && clientSecret) };
}

function googleRedirectUri(env, request) {
  const configured = String(env.GOOGLE_REDIRECT_URI || '').trim();
  return configured || new URL('/api/auth/google/callback', request.url).toString();
}

/** Ambil isi (payload) ID token Google tanpa memverifikasi tanda tangan. */
function decodeGooglePayload(idToken) {
  const parts = String(idToken || '').split('.');
  if (parts.length !== 3) return null;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
    return JSON.parse(atob(padded));
  } catch {
    return null;
  }
}

/**
 * ID token diterima langsung dari endpoint token Google lewat HTTPS,
 * jadi cukup validasi klaim pentingnya (bukan tanda tangan JWT).
 */
async function verifyGooglePayload(payload, clientId, expectedNonceHash = null) {
  if (!payload || typeof payload !== 'object') return null;
  const now = Math.floor(Date.now() / 1000);
  const issuer = String(payload.iss || '');
  if (issuer !== 'accounts.google.com' && issuer !== 'https://accounts.google.com') return null;
  if (String(payload.aud || '') !== clientId) return null;
  if (!Number.isFinite(Number(payload.exp)) || Number(payload.exp) <= now) return null;
  const issuedAt = Number(payload.iat);
  if (!Number.isFinite(issuedAt) || issuedAt > now + 60 || now - issuedAt > GOOGLE_STATE_TTL_S) {
    return null;
  }
  if (payload.nbf !== undefined && Number(payload.nbf) > now) return null;
  if (payload.email_verified !== true && payload.email_verified !== 'true') return null;
  if (expectedNonceHash && (await sha256Hex(payload.nonce || '')) !== expectedNonceHash) {
    return null;
  }
  const email = normalizeEmail(payload.email);
  if (!email) return null;
  const domain = String(payload.hd || email.split('@')[1] || '').toLowerCase();
  return { email, domain };
}

async function exchangeGoogleCode(env, code, redirectUri) {
  const config = googleConfig(env);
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

function googleStateCookie(request, value, maxAgeSeconds) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return `${GOOGLE_STATE_COOKIE}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(
    maxAgeSeconds
  )}${secure}`;
}

/** Cookie menyimpan state + hash nonce agar token Google tidak bisa dipakai ulang. */
async function makeGoogleState(nonce) {
  return `${randomHex(16)}.${await sha256Hex(nonce)}`;
}

function readGoogleState(request) {
  const raw = getCookie(request, GOOGLE_STATE_COOKIE) || '';
  const [state, nonceHash] = raw.split('.');
  if (!/^[a-f0-9]{32}$/.test(state) || !/^[a-f0-9]{64}$/.test(nonceHash)) return null;
  return { state, nonceHash };
}

function googleLoginFail(c, message) {
  c.header('Set-Cookie', googleStateCookie(c.req.raw, '', 0));
  return c.redirect(`/?google_error=${encodeURIComponent(message)}`);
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

const SOCIAL_CACHE_TTL_MS = 30 * 1000;
let socialCache = { at: 0, items: null };

/* Cache singkat di memori isolate: halaman Sosial Media dibuka berkali-kali,
   jadi tidak perlu query D1 pada setiap permintaan. */
async function socialLinks(env, configuredOnly = false) {
  if (!socialCache.items || Date.now() - socialCache.at > SOCIAL_CACHE_TTL_MS) {
    const rows = await all(env, "SELECT key, value FROM settings WHERE key LIKE 'social_%'");
    const stored = new Map(rows.map((row) => [row.key, row.value]));
    socialCache = {
      at: Date.now(),
      items: SOCIAL_PLATFORMS.map((platform) => ({
        key: platform.key,
        label: platform.label,
        url: stored.get(socialSettingKey(platform.key)) || '',
      })),
    };
  }
  return configuredOnly ? socialCache.items.filter((item) => item.url) : socialCache.items;
}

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
  if (!Number.isFinite(num) || num < 0 || num > 1_000_000_000_000) {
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
  if (required && text.length < Math.max(1, min)) {
    throw httpError(400, `${label} wajib diisi.`);
  }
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
  if (endDay < startDay) {
    throw httpError(400, 'Tanggal selesai tidak boleh sebelum tanggal mulai.');
  }
  const diff = (Date.parse(`${endDay}T00:00:00Z`) - Date.parse(`${startDay}T00:00:00Z`)) / 86400000;
  if (diff > 366) throw httpError(400, 'Rentang pengajuan maksimal 366 hari.');
}

/* ------------------------------------------------------------------ */
/* Sesi                                                                */
/* ------------------------------------------------------------------ */

async function createSession(env, data, ttlMs = SESSION_TTL_MS) {
  const sid = randomHex(24);
  await run(
    env,
    'INSERT INTO sessions (id, role, employee_id, admin_id, admin_role, expires_at) VALUES (?, ?, ?, ?, ?, ?)',
    sid,
    data.role,
    data.employeeId ?? null,
    data.adminId ?? null,
    data.adminRole ?? null,
    Date.now() + ttlMs
  );
  return sid;
}

async function getSession(env, request) {
  const sid = getCookie(request, 'absensiku_sid');
  if (!sid) return null;
  const row = await first(env, 'SELECT * FROM sessions WHERE id = ?', sid);
  if (!row) return null;
  if (Number(row.expires_at) <= Date.now()) {
    await run(env, 'DELETE FROM sessions WHERE id = ?', sid);
    return null;
  }
  return {
    sid,
    role: row.role,
    employeeId: row.employee_id,
    adminId: row.admin_id,
    adminRole: row.admin_role,
  };
}

async function endSession(env, request) {
  const session = await getSession(env, request);
  if (session) await run(env, 'DELETE FROM sessions WHERE id = ?', session.sid);
}

/** Cabut sesi setelah kredensial berubah atau akun dinonaktifkan/dihapus. */
async function invalidateSessions(env, { role, employeeId = null, adminId = null, exceptSid = null }) {
  const clauses = ['role = ?'];
  const params = [role];
  if (employeeId !== null) {
    clauses.push('employee_id = ?');
    params.push(employeeId);
  }
  if (adminId !== null) {
    clauses.push('admin_id = ?');
    params.push(adminId);
  }
  if (exceptSid) {
    clauses.push('id != ?');
    params.push(exceptSid);
  }
  await run(env, `DELETE FROM sessions WHERE ${clauses.join(' AND ')}`, ...params);
}

/* ------------------------------------------------------------------ */
/* Pembatasan percobaan login                                          */
/* ------------------------------------------------------------------ */

function clientIp(request) {
  return request.headers.get('cf-connecting-ip') || 'unknown';
}

async function throttleLogin(env, request) {
  const ip = clientIp(request);
  const now = Date.now();
  let entry = await first(env, 'SELECT * FROM login_attempts WHERE ip = ?', ip);
  if (!entry || Number(entry.reset_at) <= now) {
    await run(
      env,
      'INSERT INTO login_attempts (ip, count, reset_at) VALUES (?, 0, ?) ON CONFLICT(ip) DO UPDATE SET count = 0, reset_at = excluded.reset_at',
      ip,
      now + LOGIN_WINDOW_MS
    );
    entry = { count: 0, reset_at: now + LOGIN_WINDOW_MS };
  }
  if (Number(entry.count) >= 10) {
    throw httpError(429, 'Terlalu banyak percobaan masuk. Coba lagi dalam beberapa menit.');
  }
  return ip;
}

async function noteLoginFailure(env, ip) {
  await run(env, 'UPDATE login_attempts SET count = count + 1 WHERE ip = ?', ip);
}

async function clearLoginFailures(env, ip) {
  await run(env, 'DELETE FROM login_attempts WHERE ip = ?', ip);
}

/* ------------------------------------------------------------------ */
/* Middleware otentikasi                                               */
/* ------------------------------------------------------------------ */

const requireEmployee = async (c, next) => {
  const session = await getSession(c.env, c.req.raw);
  if (!session || session.role !== 'employee') {
    return c.json({ error: 'Sesi berakhir. Silakan masuk kembali.' }, 401);
  }
  const employee = await first(
    c.env,
    'SELECT id, nip, name, role, active, email FROM employees WHERE id = ?',
    session.employeeId
  );
  if (!employee || !employee.active) {
    await run(c.env, 'DELETE FROM sessions WHERE id = ?', session.sid);
    return c.json({ error: 'Akun tidak aktif. Hubungi admin.' }, 401);
  }
  c.set('session', session);
  c.set('employee', employee);
  await next();
};

const requireAdmin = async (c, next) => {
  const session = await getSession(c.env, c.req.raw);
  if (!session || session.role !== 'admin' || !session.adminId) {
    return c.json({ error: 'Silakan masuk sebagai admin.' }, 401);
  }
  const admin = await first(c.env, 'SELECT * FROM admins WHERE id = ?', session.adminId);
  if (!admin || !admin.active) {
    await run(c.env, 'DELETE FROM sessions WHERE id = ?', session.sid);
    return c.json({ error: 'Akun admin tidak aktif. Hubungi superadmin.' }, 401);
  }
  c.set('session', session);
  c.set('admin', admin);
  await next();
};

const requireSuperadmin = async (c, next) => {
  const admin = c.get('admin');
  if (!admin || admin.role !== 'superadmin') {
    return c.json({ error: 'Hanya superadmin yang boleh melakukan tindakan ini.' }, 403);
  }
  await next();
};

/* ------------------------------------------------------------------ */
/* Helper data absensi                                                 */
/* ------------------------------------------------------------------ */

async function todayRows(env, employeeId, day) {
  return all(
    env,
    'SELECT * FROM attendance WHERE employee_id = ? AND day = ? ORDER BY ts ASC',
    employeeId,
    day
  );
}

async function summaryForMonth(env, employeeId, monthPrefix, workStart, tz) {
  const rows = await all(
    env,
    "SELECT * FROM attendance WHERE employee_id = ? AND day LIKE ? AND type = 'in' ORDER BY day ASC",
    employeeId,
    `${monthPrefix}-%`
  );
  const late = rows.filter(
    (row) => minutesOfDay(timeHM(row.ts, tz)) > minutesOfDay(workStart)
  );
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
  groups.sort((a, b) =>
    a.day === b.day
      ? a.employee.name.localeCompare(b.employee.name)
      : b.day.localeCompare(a.day)
  );
  return groups;
}

async function statsForDay(env, day, tz, workStart) {
  const totalRow = await first(
    env,
    'SELECT COUNT(*) AS total FROM employees WHERE active = 1'
  );
  const checkIns = await all(
    env,
    `SELECT a.employee_id, a.ts
     FROM attendance a
     JOIN employees e ON e.id = a.employee_id
     WHERE a.day = ? AND a.type = 'in' AND e.active = 1`,
    day
  );
  const present = new Set(checkIns.map((row) => row.employee_id)).size;
  const late = checkIns.filter(
    (row) => minutesOfDay(timeHM(row.ts, tz)) > minutesOfDay(workStart)
  ).length;
  const total = Number(totalRow?.total || 0);
  return {
    total_employees: total,
    present,
    late,
    absent: Math.max(0, total - present),
  };
}

async function readDateRange(env, query) {
  const office = await getOffice(env);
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

async function attendanceRowsBetween(env, from, to) {
  return all(
    env,
    `SELECT a.*, e.nip, e.name
     FROM attendance a
     JOIN employees e ON e.id = a.employee_id
     WHERE a.day BETWEEN ? AND ?
     ORDER BY a.day DESC, a.ts ASC`,
    from,
    to
  );
}

/* --------------------------- Google Sheets --------------------------- */

function sheetsConfigKeys() {
  return {
    urlKey: 'sheets_webhook_url',
    tokenKey: 'sheets_webhook_token',
  };
}

async function sheetsConfig(env) {
  const { urlKey, tokenKey } = sheetsConfigKeys();
  const savedUrl = await getSetting(env, urlKey, '');
  const savedToken = await getSetting(env, tokenKey, '');
  const envUrl = String(env.SHEETS_WEBHOOK_URL || '').trim();
  const envToken = String(env.SHEETS_WEBHOOK_TOKEN || '');
  const fromPanel = Boolean(savedUrl);
  // URL dan token harus berasal dari sumber yang sama agar secret tidak
  // terkirim ke webhook yang belum disetujui admin di panel.
  const url = String(savedUrl || envUrl || '').trim();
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
    url,
    token,
    source,
    tokenSource,
    savedUrl: String(savedUrl || ''),
    hasSavedToken: Boolean(savedToken),
  };
}

async function buildSheetsPayload(env, from, to, origin) {
  const office = await getOffice(env);
  const rows = await attendanceRowsBetween(env, from, to);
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

async function syncRangeToSheets(env, from, to, origin) {
  try {
    const { url, token } = await sheetsConfig(env);
    if (!url) return null;
    const payload = await buildSheetsPayload(env, from, to, origin);
    if (!payload.rows.length) return { ok: true, rows: 0 };
    const result = await postToSheets(url, token, payload);
    return { ok: true, rows: payload.rows.length, result };
  } catch (error) {
    console.error('Sinkronisasi Google Sheets gagal:', error.message);
    return { ok: false, error: error.message };
  }
}

async function activeSuperadminCount(env, excludeId = 0) {
  const row = await first(
    env,
    "SELECT COUNT(*) AS total FROM admins WHERE role = 'superadmin' AND active = 1 AND id != ?",
    excludeId
  );
  return Number(row?.total || 0);
}

/* ------------------------------------------------------------------ */
/* API dasar                                                           */
/* ------------------------------------------------------------------ */

app.use('/api/*', async (c, next) => {
  c.header('Cache-Control', 'no-store');
  c.header('Vary', 'Cookie');
  await next();
});

app.get('/api/health', (c) =>
  c.json({ ok: true, app: 'AbsenKu', time: new Date().toISOString() })
);

app.use('/api/*', async (c, next) => {
  await ensureReady(c.env);
  await next();
});

/* ------------------------------------------------------------------ */
/* Autentikasi karyawan                                                */
/* ------------------------------------------------------------------ */

app.post('/api/login', async (c) => {
  const ip = await throttleLogin(c.env, c.req.raw);
  const body = await c.req.json().catch(() => ({}));
  const nip = String(body?.nip || '').trim();
  const pin = String(body?.pin || '').trim();
  if (!nip || !pin) throw httpError(400, 'NIP dan PIN wajib diisi.');

  const employee = await first(c.env, 'SELECT * FROM employees WHERE nip = ?', nip);
  if (!employee || !employee.active || !(await verifyPassword(pin, employee.pin))) {
    await noteLoginFailure(c.env, ip);
    throw httpError(401, 'NIP atau PIN salah.');
  }
  await clearLoginFailures(c.env, ip);

  await endSession(c.env, c.req.raw);
  const sid = await createSession(c.env, { role: 'employee', employeeId: employee.id });
  c.header('Set-Cookie', sessionSetCookie(c.req.raw, sid, SESSION_TTL_MS / 1000));
  return c.json({ employee: publicEmployee(employee) });
});

/* Login karyawan dengan kode OTP yang dikirim ke email kantor. */

app.get('/api/auth/otp/status', (c) => {
  c.header('Cache-Control', 'no-store');
  return c.json({ enabled: mailConfig(c.env).configured });
});

app.post('/api/auth/otp/request', async (c) => {
  await throttleLogin(c.env, c.req.raw);
  const body = await c.req.json().catch(() => ({}));
  const email = normalizeEmail(body?.email);
  if (!email) throw httpError(400, 'Alamat email tidak valid.');

  const employee = await first(
    c.env,
    "SELECT * FROM employees WHERE email = ? AND email <> ''",
    email
  );
  const genericReply = () =>
    c.json({
      ok: true,
      message: 'Jika email terdaftar, kode OTP telah dikirim.',
      email_hint: maskEmail(email),
      expires_in: Math.round(OTP_TTL_MS / 1000),
    });
  // Jangan beri tahu penyerang apakah email terdaftar atau akun aktif.
  if (!employee || !employee.active) return genericReply();

  const now = Date.now();
  const last = await first(
    c.env,
    'SELECT created_at FROM login_otps WHERE email = ? ORDER BY created_at DESC LIMIT 1',
    email
  );
  if (last && now - Number(last.created_at) < OTP_RESEND_MS) {
    const wait = Math.max(1, Math.ceil((OTP_RESEND_MS - (now - Number(last.created_at))) / 1000));
    throw httpError(429, `Tunggu ${wait} detik sebelum meminta kode lagi.`);
  }
  const hourly = await first(
    c.env,
    'SELECT COUNT(*) AS total FROM login_otps WHERE email = ? AND created_at > ?',
    email,
    now - OTP_WINDOW_MS
  );
  if (Number(hourly?.total || 0) >= OTP_HOURLY_LIMIT) {
    throw httpError(429, 'Terlalu banyak permintaan kode. Coba lagi dalam satu jam.');
  }

  const code = generateOtp();
  const config = mailConfig(c.env);
  if (config.configured) {
    const { text, html } = otpEmailContent(code);
    await sendMail(c.env, { to: email, subject: 'Kode OTP login AbsenKu', text, html });
  } else if (c.env.NODE_ENV === 'production') {
    // Jangan pernah membocorkan kode login ke log produksi.
    throw exposedError(503, 'Pengiriman email belum diaktifkan. Hubungi admin kantor.');
  } else {
    // Mode pengembangan: tanpa penyedia email, kode tampil di log Worker.
    console.log(`[AbsenKu] Kode OTP untuk ${email}: ${code}`);
  }

  const codeHash = await hashPassword(code);
  await run(c.env, 'DELETE FROM login_otps WHERE email = ? OR expires_at < ?', email, now);
  await run(
    c.env,
    'INSERT INTO login_otps (email, code_hash, attempts, expires_at, created_at) VALUES (?, ?, 0, ?, ?)',
    email,
    codeHash,
    now + OTP_TTL_MS,
    now
  );

  c.header('Cache-Control', 'no-store');
  return c.json({
    ok: true,
    message: config.configured
      ? 'Kode OTP dikirim ke email Anda.'
      : 'Mode pengembangan: kode OTP tampil di log Worker.',
    email_hint: maskEmail(email),
    expires_in: Math.round(OTP_TTL_MS / 1000),
  });
});

app.post('/api/auth/otp/verify', async (c) => {
  const ip = await throttleLogin(c.env, c.req.raw);
  const body = await c.req.json().catch(() => ({}));
  const email = normalizeEmail(body?.email);
  const code = String(body?.code || '').replace(/\D/g, '').slice(0, 8);
  if (!email) throw httpError(400, 'Alamat email tidak valid.');
  if (code.length !== 6) throw httpError(400, 'Kode OTP harus 6 digit.');

  const now = Date.now();
  const row = await first(
    c.env,
    'SELECT * FROM login_otps WHERE email = ? AND expires_at > ? ORDER BY created_at DESC LIMIT 1',
    email,
    now
  );
  const otpError = () => httpError(401, 'Kode OTP tidak valid atau sudah kedaluwarsa.');
  if (!row) throw otpError();
  if (Number(row.attempts) >= OTP_MAX_ATTEMPTS) {
    await run(c.env, 'DELETE FROM login_otps WHERE id = ?', row.id);
    throw otpError();
  }
  if (!(await verifyPassword(code, row.code_hash))) {
    await run(c.env, 'UPDATE login_otps SET attempts = attempts + 1 WHERE id = ?', row.id);
    await noteLoginFailure(c.env, ip);
    throw otpError();
  }
  // Konsumsi kode secara atomik: hanya satu request paralel yang boleh lolos.
  const consumed = await run(
    c.env,
    'DELETE FROM login_otps WHERE id = ? AND attempts < ?',
    row.id,
    OTP_MAX_ATTEMPTS
  );
  if (!((consumed.meta?.changes ?? consumed.changes) > 0)) throw otpError();

  const employee = await first(
    c.env,
    "SELECT * FROM employees WHERE email = ? AND email <> ''",
    email
  );
  if (!employee || !employee.active) {
    await run(c.env, 'DELETE FROM login_otps WHERE email = ?', email);
    throw otpError();
  }

  await run(c.env, 'DELETE FROM login_otps WHERE email = ?', email);
  await clearLoginFailures(c.env, ip);

  await endSession(c.env, c.req.raw);
  const sid = await createSession(c.env, { role: 'employee', employeeId: employee.id });
  c.header('Set-Cookie', sessionSetCookie(c.req.raw, sid, SESSION_TTL_MS / 1000));
  return c.json({ employee: publicEmployee(employee) });
});

/* Login karyawan dengan akun Google (email harus terdaftar di admin). */

app.get('/api/auth/google/status', (c) => {
  c.header('Cache-Control', 'no-store');
  return c.json({ enabled: googleConfig(c.env).enabled });
});

app.get('/api/auth/google/start', async (c) => {
  const config = googleConfig(c.env);
  if (!config.enabled) {
    return googleLoginFail(c, 'Login Google belum diaktifkan. Hubungi admin kantor.');
  }

  const nonce = randomHex(16);
  const cookieValue = await makeGoogleState(nonce);
  const state = cookieValue.split('.')[0];
  c.header('Set-Cookie', googleStateCookie(c.req.raw, cookieValue, GOOGLE_STATE_TTL_S));

  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.searchParams.set('client_id', config.clientId);
  url.searchParams.set('redirect_uri', googleRedirectUri(c.env, c.req.raw));
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', 'openid email profile');
  url.searchParams.set('state', state);
  url.searchParams.set('nonce', nonce);
  url.searchParams.set('prompt', 'select_account');
  return c.redirect(url.toString());
});

app.get('/api/auth/google/callback', async (c) => {
  try {
    const config = googleConfig(c.env);
    if (!config.enabled) {
      return googleLoginFail(c, 'Login Google belum diaktifkan. Hubungi admin kantor.');
    }

    const savedState = readGoogleState(c.req.raw);
    const state = String(c.req.query('state') || '');
    if (!savedState || !state || state !== savedState.state) {
      return googleLoginFail(c, 'Sesi login Google kedaluwarsa. Silakan coba lagi.');
    }
    // State sekali pakai: hapus lebih awal agar callback tidak bisa di-replay.
    c.header('Set-Cookie', googleStateCookie(c.req.raw, '', 0));
    if (c.req.query('error')) {
      return googleLoginFail(c, 'Login Google dibatalkan.');
    }

    const code = String(c.req.query('code') || '');
    if (!code) {
      return googleLoginFail(c, 'Login Google gagal. Silakan coba lagi.');
    }

    const idToken = await exchangeGoogleCode(c.env, code, googleRedirectUri(c.env, c.req.raw));
    const claims = await verifyGooglePayload(
      decodeGooglePayload(idToken),
      config.clientId,
      savedState.nonceHash
    );
    if (!claims) {
      return googleLoginFail(c, 'Verifikasi akun Google gagal. Silakan coba lagi.');
    }
    if (config.allowedDomain && claims.domain !== config.allowedDomain) {
      return googleLoginFail(c, 'Akun Google harus memakai domain kantor yang diizinkan.');
    }

    const employee = await first(
      c.env,
      "SELECT * FROM employees WHERE email = ? AND email <> ''",
      claims.email
    );
    if (!employee) {
      return googleLoginFail(c, 'Email Google belum terdaftar. Hubungi admin kantor.');
    }
    if (!employee.active) {
      return googleLoginFail(c, 'Akun tidak aktif. Hubungi admin kantor.');
    }

    await endSession(c.env, c.req.raw);
    const sid = await createSession(c.env, { role: 'employee', employeeId: employee.id });
    c.header('Set-Cookie', sessionSetCookie(c.req.raw, sid, SESSION_TTL_MS / 1000));
    c.header('Set-Cookie', googleStateCookie(c.req.raw, '', 0), { append: true });
    return c.redirect('/');
  } catch (error) {
    console.error('Login Google gagal:', error.message);
    return googleLoginFail(c, 'Login Google gagal. Silakan coba lagi.');
  }
});

app.post('/api/logout', async (c) => {
  await endSession(c.env, c.req.raw);
  c.header('Set-Cookie', sessionClearCookie(c.req.raw));
  return c.json({ ok: true });
});

app.get('/api/me', requireEmployee, (c) =>
  c.json({ employee: publicEmployee(c.get('employee')) })
);

/* ------------------------------------------------------------------ */
/* Data absensi karyawan                                               */
/* ------------------------------------------------------------------ */

app.get('/api/status', requireEmployee, async (c) => {
  const employee = c.get('employee');
  const office = await getOffice(c.env);
  const tz = office.timezone;
  const day = dayKey(new Date(), tz);
  const rows = await todayRows(c.env, employee.id, day);
  const checkIn = mapRecord(rows.find((row) => row.type === 'in'), tz);
  const checkOut = mapRecord(rows.find((row) => row.type === 'out'), tz);
  const late = isLate(checkIn, office.work_start);

  const lastDays = [];
  for (let i = 0; i < 7; i += 1) {
    lastDays.push(dayKey(new Date(Date.now() - i * 86400000), tz));
  }
  const historyRows = await all(
    c.env,
    'SELECT * FROM attendance WHERE employee_id = ? AND day >= ? ORDER BY day DESC, ts ASC',
    employee.id,
    lastDays[lastDays.length - 1]
  );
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
  return c.json({
    employee: publicEmployee(employee),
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
      ...(await summaryForMonth(c.env, employee.id, monthPrefix, office.work_start, tz)),
    },
    serverTime: new Date().toISOString(),
  });
});

app.post('/api/attendance', requireEmployee, async (c) => {
  const employee = c.get('employee');
  let photoPath = null;
  try {
    const office = await getOffice(c.env);
    const tz = office.timezone;
    const body = await c.req.json().catch(() => ({}));

    const lat = parseCoordinate(body?.lat, 'Latitude', -90, 90);
    const lng = parseCoordinate(body?.lng, 'Longitude', -180, 180);
    const accuracy = Math.max(0, Math.min(100000, Number(body?.accuracy) || 0));

    const day = dayKey(new Date(), tz);
    const rows = await todayRows(c.env, employee.id, day);
    const hasIn = rows.some((row) => row.type === 'in');
    const hasOut = rows.some((row) => row.type === 'out');
    if (hasIn && hasOut) {
      throw httpError(409, 'Absensi hari ini sudah lengkap (masuk dan keluar).');
    }
    const type = hasIn ? 'out' : 'in';

    const distance = Math.round(haversine(lat, lng, office.lat, office.lng) * 10) / 10;
    const tolerance = Math.min(accuracy, 30);
    if (distance > office.radius_m + tolerance) {
      throw httpError(
        422,
        `Anda berada ${Math.round(distance)} m dari kantor. Radius absensi ${office.radius_m} m.`,
        { code: 'OUT_OF_RANGE', distance_m: distance, radius_m: office.radius_m }
      );
    }

    photoPath = await saveSelfie(c.env, body?.photo, employee.id);
    const ts = new Date().toISOString();
    try {
      await run(
        c.env,
        `INSERT INTO attendance
           (employee_id, office_id, type, ts, day, lat, lng, accuracy, distance_m, photo)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        employee.id,
        office.id,
        type,
        ts,
        day,
        lat,
        lng,
        accuracy,
        distance,
        photoPath
      );
    } catch (insertErr) {
      if (String(insertErr.message).includes('UNIQUE')) {
        throw httpError(409, 'Absensi untuk tahap ini sudah tercatat. Muat ulang halaman.');
      }
      throw insertErr;
    }

    const updatedRows = await todayRows(c.env, employee.id, day);
    const checkIn = mapRecord(updatedRows.find((item) => item.type === 'in'), tz);
    const checkOut = mapRecord(updatedRows.find((item) => item.type === 'out'), tz);

    try {
      c.executionCtx.waitUntil(
        syncRangeToSheets(c.env, day, day, new URL(c.req.url).origin)
      );
    } catch {
      /* executionCtx tidak tersedia (mis. pengujian lokal) */
    }

    return c.json(
      {
        ok: true,
        type,
        message:
          type === 'in' ? 'Absen masuk berhasil dicatat.' : 'Absen keluar berhasil dicatat.',
        record: mapRecord(
          updatedRows.find((item) => item.type === type),
          tz
        ),
        today: {
          day,
          checkIn,
          checkOut,
          complete: Boolean(checkIn && checkOut),
          late: isLate(checkIn, office.work_start),
        },
      },
      201
    );
  } catch (err) {
    if (photoPath) await removeUpload(c.env, photoPath);
    throw err;
  }
});

/* ------------------------------------------------------------------ */
/* Layanan karyawan: cuti, lembur, slip gaji, sosial media            */
/* ------------------------------------------------------------------ */

function withNetSalary(row) {
  if (!row) return row;
  const net =
    Number(row.base_salary || 0) +
    Number(row.allowances || 0) +
    Number(row.overtime_pay || 0) -
    Number(row.deductions || 0);
  return { ...row, net_salary: net };
}

app.get('/api/leaves', requireEmployee, async (c) => {
  const items = await all(
    c.env,
    'SELECT * FROM leave_requests WHERE employee_id = ? ORDER BY created_at DESC, id DESC',
    c.get('employee').id
  );
  return c.json({ items });
});

app.post('/api/leaves', requireEmployee, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const type = ['annual', 'sick', 'permission', 'other'].includes(body?.type)
    ? body.type
    : 'annual';
  const startDay = parseDayValue(body?.start_day, 'Tanggal mulai');
  const endDay = parseDayValue(body?.end_day, 'Tanggal selesai');
  parseDateOrder(startDay, endDay);
  const reason = parseText(body?.reason, 'Alasan', { required: true, min: 3, max: 500 });

  await run(
    c.env,
    `INSERT INTO leave_requests (employee_id, type, start_day, end_day, reason)
     VALUES (?, ?, ?, ?, ?)`,
    c.get('employee').id,
    type,
    startDay,
    endDay,
    reason
  );
  const item = await first(
    c.env,
    'SELECT * FROM leave_requests WHERE employee_id = ? ORDER BY id DESC LIMIT 1',
    c.get('employee').id
  );
  return c.json({ ok: true, message: 'Pengajuan cuti dikirim.', item }, 201);
});

app.get('/api/overtime', requireEmployee, async (c) => {
  const items = await all(
    c.env,
    'SELECT * FROM overtime_requests WHERE employee_id = ? ORDER BY created_at DESC, id DESC',
    c.get('employee').id
  );
  return c.json({ items });
});

app.post('/api/overtime', requireEmployee, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const day = parseDayValue(body?.day, 'Tanggal lembur');
  const startTime = parseTimeSetting(body?.start_time, 'Jam mulai');
  const endTime = parseTimeSetting(body?.end_time, 'Jam selesai');
  if (endTime <= startTime) throw httpError(400, 'Jam selesai harus setelah jam mulai.');
  const reason = parseText(body?.reason, 'Alasan', { required: true, min: 3, max: 500 });

  await run(
    c.env,
    `INSERT INTO overtime_requests (employee_id, day, start_time, end_time, reason)
     VALUES (?, ?, ?, ?, ?)`,
    c.get('employee').id,
    day,
    startTime,
    endTime,
    reason
  );
  const item = await first(
    c.env,
    'SELECT * FROM overtime_requests WHERE employee_id = ? ORDER BY id DESC LIMIT 1',
    c.get('employee').id
  );
  return c.json({ ok: true, message: 'Pengajuan lembur dikirim.', item }, 201);
});

app.get('/api/payslips', requireEmployee, async (c) => {
  const rows = await all(
    c.env,
    'SELECT * FROM payslips WHERE employee_id = ? AND published = 1 ORDER BY period DESC',
    c.get('employee').id
  );
  return c.json({ items: rows.map(withNetSalary) });
});

app.get('/api/social', requireEmployee, async (c) => {
  c.header('Cache-Control', 'no-store');
  return c.json({ items: await socialLinks(c.env, true) });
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

app.get('/api/expenses', requireEmployee, async (c) => {
  const month = String(c.req.query('month') || '').trim();
  const hasMonth = /^\d{4}-(0[1-9]|1[0-2])$/.test(month);
  const rows = hasMonth
    ? await all(c.env, 'SELECT * FROM expenses WHERE employee_id = ? AND day LIKE ? ORDER BY day DESC, id DESC LIMIT 200', c.get('employee').id, `${month}-%`)
    : await all(c.env, 'SELECT * FROM expenses WHERE employee_id = ? ORDER BY day DESC, id DESC LIMIT 200', c.get('employee').id);
  const total = rows.reduce((sum, row) => sum + (Number(row.amount) || 0), 0);
  return c.json({ items: rows.map(mapExpense), total, month: hasMonth ? month : null });
});

app.post('/api/expenses', requireEmployee, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const day = parseDayValue(body?.day, 'Tanggal');
  const category = parseText(body?.category, 'Kategori', { required: true, min: 2, max: 40 });
  const amount = parseMoney(body?.amount, 'Nominal');
  if (amount <= 0) throw httpError(400, 'Nominal harus lebih dari 0.');
  const note = parseText(body?.note, 'Catatan', { max: 300 });

  await run(
    c.env,
    'INSERT INTO expenses (employee_id, day, category, amount, note) VALUES (?, ?, ?, ?, ?)',
    c.get('employee').id, day, category, amount, note
  );
  const row = await first(c.env, 'SELECT * FROM expenses WHERE employee_id = ? ORDER BY id DESC LIMIT 1', c.get('employee').id);
  return c.json({ ok: true, item: mapExpense(row) }, 201);
});

app.delete('/api/expenses/:id', requireEmployee, async (c) => {
  const id = parseId(c.req.param('id'));
  if (!Number.isInteger(id) || id <= 0) throw httpError(400, 'ID tidak valid.');
  const row = await first(c.env, 'SELECT * FROM expenses WHERE id = ? AND employee_id = ?', id, c.get('employee').id);
  if (!row) throw httpError(404, 'Catatan tidak ditemukan.');
  await run(c.env, 'DELETE FROM expenses WHERE id = ?', id);
  return c.json({ ok: true });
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
    const cur = data.current || {};
    const code = Number(cur.weather_code);
    const codeMap = {
      0: 'Cerah', 1: 'Cerah berawan', 2: 'Berawan sebagian', 3: 'Mendung',
      45: 'Berkabut', 48: 'Kabut rime', 51: 'Gerimis ringan', 53: 'Gerimis', 55: 'Gerimis lebat',
      61: 'Hujan ringan', 63: 'Hujan sedang', 65: 'Hujan lebat', 80: 'Hujan lokal', 81: 'Hujan lokal sedang', 82: 'Hujan lokal lebat',
      95: 'Badai petir', 96: 'Badai petir + es', 99: 'Badai petir + es lebat',
    };
    return {
      ok: true,
      location: office.name || 'Lokasi kantor',
      temperature: cur.temperature_2m,
      feelsLike: cur.apparent_temperature,
      humidity: cur.relative_humidity_2m,
      wind: cur.wind_speed_10m,
      condition: codeMap[code] || 'Kondisi tidak diketahui',
      time: cur.time || null,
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

app.get('/api/news', requireEmployee, async (c) => {
  const office = await getOffice(c.env);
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

  return c.json({
    generatedAt: new Date().toISOString(),
    weather,
    indoStocks,
    usStocks,
    commodities,
    analysis,
  });
});

app.get('/api/news/food-prices', requireEmployee, async (c) => {
  const office = await getOffice(c.env);
  const rawLat = c.req.query('lat');
  const rawLng = c.req.query('lng');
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

  return c.json(await getFoodPrices(coords));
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
    if (attachment && attachment.length > 200_000) throw httpError(400, 'Data panggilan terlalu besar.');
    if (!body) body = '[Panggilan]';
  } else {
    attachment = '';
  }
  return { kind, body, attachment };
}

app.get('/api/chat', requireEmployee, async (c) => {
  const sinceId = Math.max(0, Number(c.req.query('since_id')) || 0);
  // Karyawan hanya melihat percakapannya sendiri + siaran dari admin.
  const rows = await all(
    c.env,
    `SELECT id, sender_role, sender_name, body, kind, attachment, created_at
     FROM chat_messages
     WHERE id > ? AND (employee_id = ? OR sender_role = 'admin')
     ORDER BY id DESC
     LIMIT 100`,
    sinceId,
    c.get('employee').id
  );
  return c.json({ items: rows.reverse().map(mapChat) });
});

app.post('/api/chat', requireEmployee, async (c) => {
  const bodyIn = await c.req.json().catch(() => ({}));
  const { kind, body, attachment } = normalizeChatPayload(bodyIn || {});
  const emp = c.get('employee');
  const result = await run(
    c.env,
    `INSERT INTO chat_messages (sender_role, employee_id, sender_name, body, kind, attachment)
     VALUES ('employee', ?, ?, ?, ?, ?)`,
    emp.id, emp.name, body, kind, attachment
  );
  const row = await first(
    c.env,
    'SELECT id, sender_role, sender_name, body, kind, attachment, created_at FROM chat_messages WHERE id = ?',
    result.meta?.last_row_id
  );
  return c.json({ ok: true, item: mapChat(row) }, 201);
});

app.get('/api/admin/chat', requireAdmin, async (c) => {
  const sinceId = Number(c.req.query('since_id') || 0);
  const rows = await all(
    c.env,
    `SELECT id, sender_role, sender_name, body, kind, attachment, created_at
     FROM chat_messages
     WHERE id > ?
     ORDER BY id DESC
     LIMIT 100`,
    sinceId
  );
  return c.json({ items: rows.reverse().map(mapChat) });
});

app.post('/api/admin/chat', requireAdmin, async (c) => {
  const bodyIn = await c.req.json().catch(() => ({}));
  const { kind, body, attachment } = normalizeChatPayload(bodyIn || {});
  const admin = c.get('admin');
  const result = await run(
    c.env,
    `INSERT INTO chat_messages (sender_role, admin_id, sender_name, body, kind, attachment)
     VALUES ('admin', ?, ?, ?, ?, ?)`,
    admin.id, admin.name || admin.username || 'Admin', body, kind, attachment
  );
  const row = await first(
    c.env,
    'SELECT id, sender_role, sender_name, body, kind, attachment, created_at FROM chat_messages WHERE id = ?',
    result.meta?.last_row_id
  );
  return c.json({ ok: true, item: mapChat(row) }, 201);
});

app.get('/api/rtc-config', requireEmployee, (c) => {
  const urls = String(c.env.TURN_URLS || c.env.TURN_URL || '').split(',').map(s => s.trim()).filter(Boolean);
  const iceServers = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
  if (urls.length &&  (c.env.TURN_USERNAME || c.env.TURN_USER) && (c.env.TURN_CREDENTIAL || c.env.TURN_PASS)) {
    iceServers.push({ urls, username: c.env.TURN_USERNAME || c.env.TURN_USER, credential: c.env.TURN_CREDENTIAL || c.env.TURN_PASS });
  }
  return c.json({ iceServers });
});

app.get('/api/admin/rtc-config', requireAdmin, (c) => {
  const urls = String(c.env.TURN_URLS || c.env.TURN_URL || '').split(',').map(s => s.trim()).filter(Boolean);
  const iceServers = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
  if (urls.length &&  (c.env.TURN_USERNAME || c.env.TURN_USER) && (c.env.TURN_CREDENTIAL || c.env.TURN_PASS)) {
    iceServers.push({ urls, username: c.env.TURN_USERNAME || c.env.TURN_USER, credential: c.env.TURN_CREDENTIAL || c.env.TURN_PASS });
  }
  return c.json({ iceServers });
});
/* ------------------------------------------------------------------ */
/* Admin                                                               */
/* ------------------------------------------------------------------ */

app.post('/api/admin/login', async (c) => {
  const ip = await throttleLogin(c.env, c.req.raw);
  const body = await c.req.json().catch(() => ({}));
  const username = String(body?.username || '').trim().toLowerCase();
  const password = String(body?.password || '');
  if (!username || !password) {
    throw httpError(400, 'Nama pengguna dan kata sandi wajib diisi.');
  }

  const admin = await first(c.env, 'SELECT * FROM admins WHERE username = ?', username);
  if (!admin || !admin.active || !(await verifyPassword(password, admin.password))) {
    await noteLoginFailure(c.env, ip);
    throw httpError(401, 'Nama pengguna atau kata sandi salah.');
  }
  await rejectBuiltInAdminInProduction(c.env, admin);
  await clearLoginFailures(c.env, ip);

  await endSession(c.env, c.req.raw);
  const sid = await createSession(
    c.env,
    { role: 'admin', adminId: admin.id, adminRole: admin.role },
    SESSION_TTL_MS
  );
  c.header('Set-Cookie', sessionSetCookie(c.req.raw, sid, SESSION_TTL_MS / 1000));
  return c.json({
    ok: true,
    role: 'admin',
    admin: publicAdmin(admin),
    must_change_password: await usesBuiltInPassword(admin),
  });
});

app.get('/api/admin/me', requireAdmin, async (c) => {
  const admin = c.get('admin');
  return c.json({
    role: 'admin',
    admin: publicAdmin(admin),
    must_change_password: await usesBuiltInPassword(admin),
  });
});

app.post('/api/admin/change-password', requireAdmin, async (c) => {
  const admin = c.get('admin');
  const body = await c.req.json().catch(() => ({}));
  const current = String(body?.current_password || '');
  const next = String(body?.new_password || '');

  if (!(await verifyPassword(current, admin.password))) {
    throw httpError(401, 'Kata sandi saat ini salah.');
  }
  if (next.length < 8) {
    throw httpError(400, 'Kata sandi baru minimal 8 karakter.');
  }
  if (next === current) {
    throw httpError(400, 'Kata sandi baru harus berbeda dari kata sandi saat ini.');
  }

  await run(
    c.env,
    'UPDATE admins SET password = ? WHERE id = ?',
    await hashPassword(next),
    admin.id
  );
  await invalidateSessions(c.env, {
    role: 'admin',
    adminId: admin.id,
    exceptSid: getCookie(c.req.raw, 'absensiku_sid'),
  });
  return c.json({
    ok: true,
    message: 'Kata sandi berhasil diganti.',
    must_change_password: false,
  });
});

app.get('/api/admin/attendance', requireAdmin, async (c) => {
  const { from, to, office } = await readDateRange(c.env, c.req.query());
  const rows = await attendanceRowsBetween(c.env, from, to);
  const groups = buildDailyGroups(rows, office.timezone);
  return c.json({
    from,
    to,
    office: publicOffice(office),
    stats: await statsForDay(c.env, to, office.timezone, office.work_start),
    rows: groups,
  });
});

app.get('/api/admin/export', requireAdmin, async (c) => {
  const { from, to, office } = await readDateRange(c.env, c.req.query());
  const rows = await attendanceRowsBetween(c.env, from, to);
  const groups = buildDailyGroups(rows, office.timezone);
  const origin = new URL(c.req.url).origin;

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
  return new Response(`\uFEFF${lines.join('\r\n')}`, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
    },
  });
});

app.get('/api/admin/sheets/status', requireAdmin, async (c) => {
  const config = await sheetsConfig(c.env);
  return c.json({
    configured: Boolean(config.url),
    source: config.source,
    token_source: config.tokenSource,
    url: config.savedUrl,
    token_set: config.hasSavedToken,
  });
});

app.get('/api/admin/sheets/settings', requireAdmin, async (c) => {
  const config = await sheetsConfig(c.env);
  return c.json({
    url: config.savedUrl,
    token_set: config.hasSavedToken,
    configured: Boolean(config.url),
    source: config.source,
    token_source: config.tokenSource,
  });
});

app.put('/api/admin/sheets/settings', requireAdmin, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const { urlKey, tokenKey } = sheetsConfigKeys();

  if (body?.url !== undefined) {
    const url = String(body.url || '').trim();
    if (url && !/^https:\/\/\S+$/i.test(url)) {
      throw httpError(400, 'URL webhook harus diawali https://');
    }
    if (url.length > 2048) throw httpError(400, 'URL webhook terlalu panjang.');
    if (url) await setSetting(c.env, urlKey, url);
    else await run(c.env, 'DELETE FROM settings WHERE key = ?', urlKey);
  }

  if (body?.token !== undefined && String(body.token) !== '') {
    const token = String(body.token).trim();
    if (token.length > 200) throw httpError(400, 'Token terlalu panjang.');
    await setSetting(c.env, tokenKey, token);
  }

  if (body?.clear_token === true) {
    await run(c.env, 'DELETE FROM settings WHERE key = ?', tokenKey);
  }

  const config = await sheetsConfig(c.env);
  return c.json({
    ok: true,
    message: 'Pengaturan Google Sheets disimpan.',
    url: config.savedUrl,
    token_set: config.hasSavedToken,
    configured: Boolean(config.url),
    source: config.source,
    token_source: config.tokenSource,
  });
});

app.post('/api/admin/sheets/test', requireAdmin, async (c) => {
  const { url, token } = await sheetsConfig(c.env);
  if (!url) throw httpError(400, 'URL webhook Google Sheets belum diatur.');
  try {
    const result = await postToSheets(url, token, {
      source: 'AbsenKu',
      test: true,
      rows: [],
    });
    return c.json({ ok: true, message: 'Koneksi ke Google Sheets berhasil.', result });
  } catch (error) {
    throw httpError(502, error.message || 'Gagal menghubungi Google Sheets.');
  }
});

app.post('/api/admin/sync-sheets', requireAdmin, async (c) => {
  const { url, token } = await sheetsConfig(c.env);
  if (!url) {
    throw httpError(
      400,
      'Sinkronisasi Google Sheets belum diatur. Buka tab Spreadsheet dan isi URL webhook.'
    );
  }
  const { from, to } = await readDateRange(c.env, c.req.query());
  const origin = new URL(c.req.url).origin;
  const payload = await buildSheetsPayload(c.env, from, to, origin);
  if (!payload.rows.length) {
    return c.json({
      ok: true,
      synced: 0,
      message: 'Tidak ada absensi pada rentang tanggal tersebut.',
    });
  }
  const result = await postToSheets(url, token, payload);
  return c.json({
    ok: true,
    synced: payload.rows.length,
    message: `${payload.rows.length} baris disinkronkan ke Google Sheets.`,
    result,
  });
});

app.get('/api/admin/leaves', requireAdmin, async (c) => {
  const rawStatus = String(c.req.query('status') || '').trim();
  const status = rawStatus ? parseReviewStatus(rawStatus) : null;
  const params = [];
  let where = '';
  if (status) {
    where = 'WHERE l.status = ?';
    params.push(status);
  }
  const items = await all(
    c.env,
    `SELECT l.*, e.nip AS employee_nip, e.name AS employee_name
     FROM leave_requests l
     JOIN employees e ON e.id = l.employee_id
     ${where}
     ORDER BY CASE l.status WHEN 'pending' THEN 0 ELSE 1 END, l.created_at DESC, l.id DESC`,
    ...params
  );
  return c.json({ items });
});

app.put('/api/admin/leaves/:id', requireAdmin, async (c) => {
  const id = parseId(c.req.param('id'));
  const row = await first(c.env, 'SELECT * FROM leave_requests WHERE id = ?', id);
  if (!row) throw httpError(404, 'Pengajuan cuti tidak ditemukan.');
  const body = await c.req.json().catch(() => ({}));
  const status = parseReviewStatus(body?.status);
  const note = parseText(body?.admin_note, 'Catatan admin', { max: 500 });
  await run(
    c.env,
    `UPDATE leave_requests
     SET status = ?, admin_note = ?, reviewed_by = ?, reviewed_at = datetime('now')
     WHERE id = ?`,
    status,
    note,
    c.get('admin').username,
    id
  );
  return c.json({ ok: true, message: 'Status cuti diperbarui.' });
});

app.get('/api/admin/overtime', requireAdmin, async (c) => {
  const rawStatus = String(c.req.query('status') || '').trim();
  const status = rawStatus ? parseReviewStatus(rawStatus) : null;
  const params = [];
  let where = '';
  if (status) {
    where = 'WHERE o.status = ?';
    params.push(status);
  }
  const items = await all(
    c.env,
    `SELECT o.*, e.nip AS employee_nip, e.name AS employee_name
     FROM overtime_requests o
     JOIN employees e ON e.id = o.employee_id
     ${where}
     ORDER BY CASE o.status WHEN 'pending' THEN 0 ELSE 1 END, o.created_at DESC, o.id DESC`,
    ...params
  );
  return c.json({ items });
});

app.put('/api/admin/overtime/:id', requireAdmin, async (c) => {
  const id = parseId(c.req.param('id'));
  const row = await first(c.env, 'SELECT * FROM overtime_requests WHERE id = ?', id);
  if (!row) throw httpError(404, 'Pengajuan lembur tidak ditemukan.');
  const body = await c.req.json().catch(() => ({}));
  const status = parseReviewStatus(body?.status);
  const note = parseText(body?.admin_note, 'Catatan admin', { max: 500 });
  await run(
    c.env,
    `UPDATE overtime_requests
     SET status = ?, admin_note = ?, reviewed_by = ?, reviewed_at = datetime('now')
     WHERE id = ?`,
    status,
    note,
    c.get('admin').username,
    id
  );
  return c.json({ ok: true, message: 'Status lembur diperbarui.' });
});

app.get('/api/admin/social', requireAdmin, async (c) => {
  c.header('Cache-Control', 'no-store');
  return c.json({ items: await socialLinks(c.env, false) });
});

app.put('/api/admin/social', requireAdmin, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const statements = [];
  for (const platform of SOCIAL_PLATFORMS) {
    if (body?.[platform.key] === undefined) continue;
    const value = normalizeSocialValue(platform, body[platform.key]);
    const key = socialSettingKey(platform.key);
    statements.push(
      value
        ? c.env.DB
            .prepare(
              'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
            )
            .bind(key, value)
        : c.env.DB.prepare('DELETE FROM settings WHERE key = ?').bind(key)
    );
  }
  // Satu batch = satu perjalanan ke D1, bukan satu per platform.
  if (statements.length) await c.env.DB.batch(statements);
  socialCache = { at: 0, items: null };
  return c.json({
    ok: true,
    message: 'Akun sosial media disimpan.',
    items: await socialLinks(c.env, false),
  });
});

app.get('/api/admin/payslips', requireAdmin, async (c) => {
  const period = c.req.query('period') ? parsePeriod(c.req.query('period')) : null;
  const employeeId = c.req.query('employee_id') ? Number(c.req.query('employee_id')) : null;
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
  const rows = await all(
    c.env,
    `SELECT p.*, e.nip AS employee_nip, e.name AS employee_name
     FROM payslips p
     JOIN employees e ON e.id = p.employee_id
     ${where}
     ORDER BY p.period DESC, e.name ASC`,
    ...params
  );
  return c.json({ items: rows.map(withNetSalary) });
});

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

app.post('/api/admin/payslips', requireAdmin, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const data = validatePayslipBody(body);
  const employee = await first(c.env, 'SELECT id FROM employees WHERE id = ?', data.employeeId);
  if (!employee) throw httpError(404, 'Karyawan tidak ditemukan.');
  const existing = await first(
    c.env,
    'SELECT id FROM payslips WHERE employee_id = ? AND period = ?',
    data.employeeId,
    data.period
  );
  if (existing) throw httpError(409, 'Slip gaji periode ini sudah ada. Gunakan tombol Edit.');

  const result = await run(
    c.env,
    `INSERT INTO payslips
       (employee_id, period, base_salary, allowances, overtime_pay, deductions, note, published)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    data.employeeId,
    data.period,
    data.baseSalary,
    data.allowances,
    data.overtimePay,
    data.deductions,
    data.note,
    data.published
  );
  const item = await first(c.env, 'SELECT * FROM payslips WHERE id = ?', result.meta.last_row_id);
  return c.json({ ok: true, message: 'Slip gaji disimpan.', item: withNetSalary(item) }, 201);
});

app.put('/api/admin/payslips/:id', requireAdmin, async (c) => {
  const id = parseId(c.req.param('id'));
  const row = await first(c.env, 'SELECT * FROM payslips WHERE id = ?', id);
  if (!row) throw httpError(404, 'Slip gaji tidak ditemukan.');
  const body = await c.req.json().catch(() => ({}));
  const data = validatePayslipBody(body);
  const employee = await first(c.env, 'SELECT id FROM employees WHERE id = ?', data.employeeId);
  if (!employee) throw httpError(404, 'Karyawan tidak ditemukan.');
  const duplicate = await first(
    c.env,
    'SELECT id FROM payslips WHERE employee_id = ? AND period = ? AND id != ?',
    data.employeeId,
    data.period,
    id
  );
  if (duplicate) throw httpError(409, 'Slip gaji periode ini sudah ada untuk karyawan tersebut.');

  await run(
    c.env,
    `UPDATE payslips
     SET employee_id = ?, period = ?, base_salary = ?, allowances = ?, overtime_pay = ?,
         deductions = ?, note = ?, published = ?
     WHERE id = ?`,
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
  const item = await first(c.env, 'SELECT * FROM payslips WHERE id = ?', id);
  return c.json({ ok: true, message: 'Slip gaji diperbarui.', item: withNetSalary(item) });
});

app.delete('/api/admin/payslips/:id', requireAdmin, async (c) => {
  const id = parseId(c.req.param('id'));
  const row = await first(c.env, 'SELECT * FROM payslips WHERE id = ?', id);
  if (!row) throw httpError(404, 'Slip gaji tidak ditemukan.');
  await run(c.env, 'DELETE FROM payslips WHERE id = ?', id);
  return c.json({ ok: true, message: 'Slip gaji dihapus.' });
});

app.get('/api/admin/employees', requireAdmin, async (c) => {
  const rows = await all(
    c.env,
    `SELECT e.id, e.nip, e.name, e.email, e.active, e.created_at,
            (SELECT COUNT(*) FROM attendance a WHERE a.employee_id = e.id) AS attendance_count
     FROM employees e
     ORDER BY e.active DESC, e.name ASC`
  );
  return c.json({ employees: rows });
});

app.post('/api/admin/employees', requireAdmin, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const nip = String(body?.nip || '').trim();
  const name = String(body?.name || '').trim();
  const pin = String(body?.pin || '').trim();
  const email = normalizeEmail(body?.email);
  if (!/^[A-Za-z0-9._-]{3,24}$/.test(nip)) {
    throw httpError(
      400,
      'NIP harus 3-24 karakter (huruf, angka, titik, garis bawah, strip).'
    );
  }
  if (name.length < 2 || name.length > 80) throw httpError(400, 'Nama harus 2-80 karakter.');
  if (!/^.{4,32}$/.test(pin)) throw httpError(400, 'PIN harus 4-32 karakter.');
  if (String(body?.email || '').trim() && !email) {
    throw httpError(400, 'Format email tidak valid.');
  }
  if (email && (await first(c.env, 'SELECT id FROM employees WHERE email = ?', email))) {
    throw httpError(409, 'Email sudah dipakai karyawan lain.');
  }
  if (await first(c.env, 'SELECT id FROM employees WHERE nip = ?', nip)) {
    throw httpError(409, 'NIP sudah digunakan.');
  }

  await run(
    c.env,
    'INSERT INTO employees (nip, name, pin, email, role) VALUES (?, ?, ?, ?, ?)',
    nip,
    name,
    await hashPassword(pin),
    email,
    'employee'
  );
  const employee = await first(
    c.env,
    'SELECT id, nip, name, email, active FROM employees WHERE nip = ?',
    nip
  );
  return c.json({ employee }, 201);
});

app.put('/api/admin/employees/:id', requireAdmin, async (c) => {
  const id = parseId(c.req.param('id'));
  const employee = await first(c.env, 'SELECT * FROM employees WHERE id = ?', id);
  if (!employee) throw httpError(404, 'Karyawan tidak ditemukan.');

  const body = await c.req.json().catch(() => ({}));
  const name = body?.name !== undefined ? String(body.name).trim() : employee.name;
  if (name.length < 2 || name.length > 80) throw httpError(400, 'Nama harus 2-80 karakter.');

  let email = employee.email || '';
  if (body?.email !== undefined) {
    const rawEmail = String(body.email || '').trim();
    email = normalizeEmail(rawEmail);
    if (rawEmail && !email) throw httpError(400, 'Format email tidak valid.');
    if (email) {
      const duplicate = await first(
        c.env,
        'SELECT id FROM employees WHERE email = ? AND id != ?',
        email,
        id
      );
      if (duplicate) throw httpError(409, 'Email sudah dipakai karyawan lain.');
    }
  }

  const active =
    body?.active === undefined
      ? employee.active
      : body.active === true || body.active === 1
        ? 1
        : 0;

  let pinHash = employee.pin;
  if (body?.pin !== undefined && String(body.pin).trim() !== '') {
    const pin = String(body.pin).trim();
    if (!/^.{4,32}$/.test(pin)) throw httpError(400, 'PIN harus 4-32 karakter.');
    pinHash = await hashPassword(pin);
  }

  await run(
    c.env,
    'UPDATE employees SET name = ?, active = ?, pin = ?, email = ? WHERE id = ?',
    name,
    active,
    pinHash,
    email,
    id
  );
  if (!active || pinHash !== employee.pin) {
    await invalidateSessions(c.env, { role: 'employee', employeeId: id });
  }
  const updated = await first(
    c.env,
    'SELECT id, nip, name, email, active, created_at FROM employees WHERE id = ?',
    id
  );
  return c.json({ employee: updated });
});

app.delete('/api/admin/employees/:id', requireAdmin, async (c) => {
  const id = parseId(c.req.param('id'));
  const employee = await first(c.env, 'SELECT * FROM employees WHERE id = ?', id);
  if (!employee) throw httpError(404, 'Karyawan tidak ditemukan.');

  const totalRow = await first(
    c.env,
    'SELECT COUNT(*) AS total FROM attendance WHERE employee_id = ?',
    id
  );
  await invalidateSessions(c.env, { role: 'employee', employeeId: id });
  if (Number(totalRow?.total || 0) > 0) {
    await run(c.env, 'UPDATE employees SET active = 0 WHERE id = ?', id);
    return c.json({
      ok: true,
      deactivated: true,
      message:
        'Karyawan dinonaktifkan karena memiliki riwayat absensi (data tetap tersimpan).',
    });
  }
  await run(c.env, 'DELETE FROM employees WHERE id = ?', id);
  return c.json({ ok: true, deleted: true, message: 'Karyawan dihapus.' });
});

/* Kelola akun admin (khusus superadmin) */

app.get('/api/admin/users', requireAdmin, requireSuperadmin, async (c) => {
  const rows = await all(c.env, 'SELECT * FROM admins ORDER BY role DESC, username ASC');
  return c.json({ users: rows.map(publicAdmin), currentId: c.get('admin').id });
});

app.post('/api/admin/users', requireAdmin, requireSuperadmin, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const username = String(body?.username || '').trim().toLowerCase();
  const name = String(body?.name || '').trim();
  const password = String(body?.password || '');
  const role = String(body?.role || 'admin').toLowerCase();

  if (!/^[a-z0-9._-]{3,24}$/.test(username)) {
    throw httpError(
      400,
      'Nama pengguna harus 3-24 karakter (huruf kecil, angka, titik, garis bawah, strip).'
    );
  }
  if (name.length < 2 || name.length > 80) throw httpError(400, 'Nama harus 2-80 karakter.');
  if (password.length < 8 || password.length > 72) {
    throw httpError(400, 'Kata sandi harus 8-72 karakter.');
  }
  if (!['admin', 'superadmin'].includes(role)) throw httpError(400, 'Peran tidak valid.');
  if (await first(c.env, 'SELECT id FROM admins WHERE username = ?', username)) {
    throw httpError(409, 'Nama pengguna sudah digunakan.');
  }

  await run(
    c.env,
    'INSERT INTO admins (username, name, password, role) VALUES (?, ?, ?, ?)',
    username,
    name,
    await hashPassword(password),
    role
  );
  const admin = await first(c.env, 'SELECT * FROM admins WHERE username = ?', username);
  return c.json({ user: publicAdmin(admin) }, 201);
});

app.put('/api/admin/users/:id', requireAdmin, requireSuperadmin, async (c) => {
  const id = parseId(c.req.param('id'));
  const target = await first(c.env, 'SELECT * FROM admins WHERE id = ?', id);
  if (!target) throw httpError(404, 'Akun admin tidak ditemukan.');

  const body = await c.req.json().catch(() => ({}));
  const name = body?.name !== undefined ? String(body.name).trim() : target.name;
  if (name.length < 2 || name.length > 80) throw httpError(400, 'Nama harus 2-80 karakter.');

  const role = body?.role !== undefined ? String(body.role).toLowerCase() : target.role;
  if (!['admin', 'superadmin'].includes(role)) throw httpError(400, 'Peran tidak valid.');

  const active =
    body?.active === undefined
      ? target.active
      : body.active === true || body.active === 1
        ? 1
        : 0;

  const current = c.get('admin');
  if (target.id === current.id && role !== 'superadmin') {
    throw httpError(400, 'Anda tidak dapat menurunkan peran akun sendiri.');
  }
  if (target.id === current.id && !active) {
    throw httpError(400, 'Anda tidak dapat menonaktifkan akun sendiri.');
  }
  if (
    target.role === 'superadmin' &&
    (role !== 'superadmin' || !active) &&
    (await activeSuperadminCount(c.env, target.id)) === 0
  ) {
    throw httpError(400, 'Minimal harus ada satu akun superadmin yang aktif.');
  }

  let passwordHash = target.password;
  if (body?.password !== undefined && String(body.password) !== '') {
    const password = String(body.password);
    if (password.length < 8 || password.length > 72) {
      throw httpError(400, 'Kata sandi harus 8-72 karakter.');
    }
    passwordHash = await hashPassword(password);
  }

  await run(
    c.env,
    'UPDATE admins SET name = ?, password = ?, role = ?, active = ? WHERE id = ?',
    name,
    passwordHash,
    role,
    active,
    id
  );
  if (passwordHash !== target.password || !active || role !== target.role) {
    await invalidateSessions(c.env, {
      role: 'admin',
      adminId: id,
      exceptSid: getCookie(c.req.raw, 'absensiku_sid'),
    });
  }
  const updated = await first(c.env, 'SELECT * FROM admins WHERE id = ?', id);
  return c.json({ user: publicAdmin(updated) });
});

app.delete('/api/admin/users/:id', requireAdmin, requireSuperadmin, async (c) => {
  const id = parseId(c.req.param('id'));
  const target = await first(c.env, 'SELECT * FROM admins WHERE id = ?', id);
  if (!target) throw httpError(404, 'Akun admin tidak ditemukan.');
  if (target.id === c.get('admin').id) {
    throw httpError(400, 'Anda tidak dapat menghapus akun sendiri.');
  }
  if (
    target.role === 'superadmin' &&
    (await activeSuperadminCount(c.env, target.id)) === 0
  ) {
    throw httpError(400, 'Minimal harus ada satu akun superadmin yang aktif.');
  }
  await run(c.env, 'DELETE FROM admins WHERE id = ?', id);
  await invalidateSessions(c.env, { role: 'admin', adminId: id });
  return c.json({ ok: true, message: 'Akun admin dihapus.' });
});

app.get('/api/admin/office', requireAdmin, async (c) => {
  const office = await getOffice(c.env);
  const totalRow = await first(
    c.env,
    'SELECT COUNT(*) AS total FROM employees WHERE active = 1'
  );
  return c.json({
    office: publicOffice(office),
    employees: Number(totalRow?.total || 0),
  });
});

app.put('/api/admin/office', requireAdmin, async (c) => {
  const office = await getOffice(c.env);
  const body = await c.req.json().catch(() => ({}));
  const name = body?.name !== undefined ? String(body.name).trim() : office.name;
  if (name.length < 2 || name.length > 80) throw httpError(400, 'Nama kantor harus 2-80 karakter.');

  const lat = parseCoordinate(body?.lat ?? office.lat, 'Latitude', -90, 90);
  const lng = parseCoordinate(body?.lng ?? office.lng, 'Longitude', -180, 180);
  const radius = Math.round(Number(body?.radius_m ?? office.radius_m));
  if (!Number.isFinite(radius) || radius < 20 || radius > 5000) {
    throw httpError(400, 'Radius harus antara 20 sampai 5000 meter.');
  }
  const timezone = body?.timezone !== undefined ? String(body.timezone) : office.timezone;
  if (!isValidTimezone(timezone)) throw httpError(400, 'Zona waktu tidak valid.');
  const workStart = parseTimeSetting(body?.work_start ?? office.work_start, 'Jam masuk');
  const workEnd = parseTimeSetting(body?.work_end ?? office.work_end, 'Jam pulang');

  await run(
    c.env,
    `UPDATE offices
     SET name = ?, lat = ?, lng = ?, radius_m = ?, timezone = ?, work_start = ?, work_end = ?
     WHERE id = ?`,
    name,
    lat,
    lng,
    radius,
    timezone,
    workStart,
    workEnd,
    office.id
  );

  return c.json({ office: publicOffice(await getOffice(c.env)) });
});

app.all('/api/*', (c) => c.json({ error: 'Endpoint tidak ditemukan.' }, 404));

/* ------------------------------------------------------------------ */
/* Foto selfie (KV)                                                    */
/* ------------------------------------------------------------------ */

app.get('/uploads/:key', async (c) => {
  const session = await getSession(c.env, c.req.raw);
  if (!session) return c.text('', 401);
  const key = c.req.param('key');
  if (session.role === 'employee' && !key.startsWith(`selfie-${session.employeeId}-`)) {
    return c.text('', 403);
  }
  const object = await c.env.PHOTOS.getWithMetadata(key, 'arrayBuffer');
  if (!object || !object.value) return c.text('', 404);
  return new Response(object.value, {
    headers: {
      'Content-Type': object.metadata?.contentType || photoContentType(key),
      'Cache-Control': 'private, no-store',
    },
  });
});

/* ------------------------------------------------------------------ */
/* Aset statis                                                         */
/* ------------------------------------------------------------------ */

async function serveAsset(c, pathOverride) {
  const url = new URL(c.req.url);
  if (pathOverride) url.pathname = pathOverride;
  const response = await c.env.ASSETS.fetch(
    new Request(url.toString(), { method: 'GET', headers: c.req.raw.headers })
  );
  return response;
}

app.get('/', (c) => serveAsset(c, '/index.html'));
app.get('/admin', (c) => serveAsset(c, '/admin.html'));
app.get('/admin.html', (c) => serveAsset(c));

app.all('*', (c) => {
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
    return c.json({ error: 'Metode tidak didukung.' }, 405);
  }
  return serveAsset(c);
});

/* ------------------------------------------------------------------ */
/* Penanganan error                                                    */
/* ------------------------------------------------------------------ */

app.onError((err, c) => {
  let status = Number(err.status) || 500;
  let message = err.message || 'Terjadi kesalahan pada server.';
  if (status >= 500) {
    console.error(err);
    if (!err.expose) {
      message = 'Terjadi kesalahan pada server.';
      status = 500;
    }
  }
  const extra = {};
  if (err.code === 'OUT_OF_RANGE') {
    extra.code = err.code;
    extra.distance_m = err.distance_m;
    extra.radius_m = err.radius_m;
  }
  return c.json({ error: message, ...extra }, status);
});

export default app;
