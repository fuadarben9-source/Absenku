'use strict';

import { hashPassword, verifyPassword } from './lib.js';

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
  email TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'employee',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS login_otps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_login_otps_email
  ON login_otps (email, created_at DESC);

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

CREATE TABLE IF NOT EXISTS leave_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  type TEXT NOT NULL DEFAULT 'annual',
  start_day TEXT NOT NULL,
  end_day TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  admin_note TEXT NOT NULL DEFAULT '',
  reviewed_by TEXT,
  reviewed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_leave_requests_employee
  ON leave_requests (employee_id, created_at);
CREATE INDEX IF NOT EXISTS idx_leave_requests_status ON leave_requests (status);

CREATE TABLE IF NOT EXISTS overtime_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  admin_note TEXT NOT NULL DEFAULT '',
  reviewed_by TEXT,
  reviewed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_overtime_requests_employee
  ON overtime_requests (employee_id, created_at);
CREATE INDEX IF NOT EXISTS idx_overtime_requests_status ON overtime_requests (status);

CREATE TABLE IF NOT EXISTS payslips (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  period TEXT NOT NULL,
  base_salary INTEGER NOT NULL DEFAULT 0,
  allowances INTEGER NOT NULL DEFAULT 0,
  overtime_pay INTEGER NOT NULL DEFAULT 0,
  deductions INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  published INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (employee_id, period)
);

CREATE INDEX IF NOT EXISTS idx_payslips_period ON payslips (period);
CREATE INDEX IF NOT EXISTS idx_payslips_employee ON payslips (employee_id, period);

CREATE TABLE IF NOT EXISTS chat_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sender_role TEXT NOT NULL CHECK (sender_role IN ('employee', 'admin')),
  employee_id INTEGER REFERENCES employees(id) ON DELETE SET NULL,
  admin_id INTEGER REFERENCES admins(id) ON DELETE SET NULL,
  sender_name TEXT NOT NULL,
  body TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'text',
  attachment TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_chat_messages_created ON chat_messages (created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Lainnya',
  amount INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_expenses_employee_day ON expenses (employee_id, day DESC, id DESC);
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

async function hasColumn(env, table, column) {
  const rows = await all(env, `PRAGMA table_info(${table})`);
  return rows.some((row) => row.name === column);
}

async function ensureColumn(env, table, column, sql) {
  if (await hasColumn(env, table, column)) return;
  try {
    await run(env, sql);
  } catch (error) {
    if (!(await hasColumn(env, table, column))) throw error;
  }
}

async function ensureChatColumns(env) {
  await ensureColumn(env, 'chat_messages', 'kind', "ALTER TABLE chat_messages ADD COLUMN kind TEXT NOT NULL DEFAULT 'text'");
  await ensureColumn(env, 'chat_messages', 'attachment', "ALTER TABLE chat_messages ADD COLUMN attachment TEXT NOT NULL DEFAULT ''");
}

async function ensureEmployeeEmail(env) {
  await ensureColumn(env, 'employees', 'email', "ALTER TABLE employees ADD COLUMN email TEXT NOT NULL DEFAULT ''");
  await run(
    env,
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_employees_email ON employees (lower(email)) WHERE email <> ''"
  );
}

async function setup(env) {
  // D1.exec() memecah query per baris, jadi skema dijalankan sebagai batch
  // berisi satu statement per elemen.
  const statements = SCHEMA.split(';')
    .map((statement) => statement.trim())
    .filter(Boolean)
    .map((statement) => env.DB.prepare(statement));
  await env.DB.batch(statements);
  await ensureChatColumns(env);
  await ensureEmployeeEmail(env);
  await seed(env);
}

async function ensureAdmin(env, username, name, envPassword, builtIn, role) {
  const existing = await first(env, 'SELECT id, password FROM admins WHERE username = ?', username);
  if (!existing) {
    const hash = await hashPassword(envPassword || builtIn);
    await run(
      env,
      'INSERT OR IGNORE INTO admins (username, name, password, role) VALUES (?, ?, ?, ?)',
      username,
      name,
      hash,
      role
    );
    return;
  }
  // Secret dari environment hanya menimpa kata sandi bawaan yang masih aktif.
  if (envPassword && (await verifyPassword(builtIn, existing.password))) {
    await run(
      env,
      'UPDATE admins SET password = ? WHERE id = ?',
      await hashPassword(envPassword),
      existing.id
    );
  }
}

async function seed(env) {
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

  await ensureAdmin(env, 'superadmin', 'Super Admin', env.SUPERADMIN_PASSWORD, 'superadmin123', 'superadmin');
  await ensureAdmin(env, 'admin', 'Admin', env.ADMIN_PASSWORD, 'admin123', 'admin');
}
