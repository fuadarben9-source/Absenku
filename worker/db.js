'use strict';

import { hashPassword, randomHex } from './lib.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS offices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  radius_m INTEGER NOT NULL DEFAULT 150,
  timezone TEXT NOT NULL DEFAULT 'Asia/Jakarta',
  work_start TEXT NOT NULL DEFAULT '08:00',
  work_end TEXT NOT NULL DEFAULT '17:00',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS employees (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nip TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  pin TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'employee',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS admins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'admin' CHECK (role IN ('admin', 'superadmin')),
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS attendance (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  office_id INTEGER NOT NULL REFERENCES offices(id),
  type TEXT NOT NULL CHECK (type IN ('in', 'out')),
  ts TEXT NOT NULL,
  day TEXT NOT NULL,
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  accuracy REAL NOT NULL DEFAULT 0,
  distance_m REAL NOT NULL,
  photo TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_attendance_unique
  ON attendance (employee_id, day, type);
CREATE INDEX IF NOT EXISTS idx_attendance_day ON attendance (day);
CREATE INDEX IF NOT EXISTS idx_attendance_employee ON attendance (employee_id, day);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  role TEXT NOT NULL,
  employee_id INTEGER,
  admin_id INTEGER,
  admin_role TEXT,
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions (expires_at);

CREATE TABLE IF NOT EXISTS login_attempts (
  ip TEXT PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 0,
  reset_at INTEGER NOT NULL
);
`;

/* ---------------------------- Query helper ---------------------------- */

export async function all(env, sql, ...params) {
  const { results } = await env.DB.prepare(sql).bind(...params).all();
  return results || [];
}

export async function first(env, sql, ...params) {
  return env.DB.prepare(sql).bind(...params).first();
}

export async function run(env, sql, ...params) {
  return env.DB.prepare(sql).bind(...params).run();
}

export async function getSetting(env, key, fallback = null) {
  const row = await first(env, 'SELECT value FROM settings WHERE key = ?', key);
  return row ? row.value : fallback;
}

export async function setSetting(env, key, value) {
  await run(
    env,
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    key,
    String(value)
  );
}

export async function getOffice(env) {
  return first(env, 'SELECT * FROM offices ORDER BY id LIMIT 1');
}

/* ------------------------------- Seed -------------------------------- */

let readyPromise = null;

export function ensureReady(env) {
  if (!readyPromise) {
    readyPromise = setup(env).catch((error) => {
      readyPromise = null;
      throw error;
    });
  }
  return readyPromise;
}

async function setup(env) {
  // D1.exec() memecah query per baris, jadi skema dijalankan sebagai batch
  // berisi satu statement per elemen.
  const statements = SCHEMA.split(';')
    .map((statement) => statement.trim())
    .filter(Boolean)
    .map((statement) => env.DB.prepare(statement));
  await env.DB.batch(statements);
  await seed(env);
}

async function ensureAdmin(env, username, name, password, role) {
  const existing = await first(env, 'SELECT id FROM admins WHERE username = ?', username);
  if (existing) return;
  const hash = await hashPassword(password);
  await run(
    env,
    'INSERT OR IGNORE INTO admins (username, name, password, role) VALUES (?, ?, ?, ?)',
    username,
    name,
    hash,
    role
  );
}

async function seed(env) {
  const secret = await getSetting(env, 'qr_secret');
  if (!secret) {
    await run(
      env,
      "INSERT OR IGNORE INTO settings (key, value) VALUES ('qr_secret', ?)",
      randomHex(32)
    );
  }

  const office = await first(env, 'SELECT id FROM offices LIMIT 1');
  if (!office) {
    await run(
      env,
      'INSERT OR IGNORE INTO offices (id, name, lat, lng, radius_m, timezone, work_start, work_end) VALUES (1, ?, ?, ?, ?, ?, ?, ?)',
      'Kantor Pusat',
      -6.175392,
      106.827153,
      200,
      'Asia/Jakarta',
      '08:00',
      '17:00'
    );
  }

  const employees = await first(env, 'SELECT COUNT(*) AS total FROM employees');
  if (!employees || employees.total === 0) {
    const pinHash = await hashPassword('1234');
    const insert = env.DB.prepare(
      'INSERT OR IGNORE INTO employees (nip, name, pin, role) VALUES (?, ?, ?, ?)'
    );
    await env.DB.batch([
      insert.bind('1001', 'Budi Santoso', pinHash, 'employee'),
      insert.bind('1002', 'Siti Aminah', pinHash, 'employee'),
      insert.bind('1003', 'Agus Pratama', pinHash, 'employee'),
    ]);
  }

  await ensureAdmin(
    env,
    'superadmin',
    'Super Admin',
    env.SUPERADMIN_PASSWORD || 'superadmin123',
    'superadmin'
  );
  await ensureAdmin(env, 'admin', 'Admin', env.ADMIN_PASSWORD || 'admin123', 'admin');
}
