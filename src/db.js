'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = path.join(__dirname, '..', 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new DatabaseSync(path.join(DATA_DIR, 'absensi.db'));

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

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

  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    role TEXT NOT NULL CHECK (role IN ('employee', 'admin')),
    employee_id INTEGER,
    admin_id INTEGER,
    admin_role TEXT,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions (expires_at);
  CREATE INDEX IF NOT EXISTS idx_sessions_employee ON sessions (employee_id);
  CREATE INDEX IF NOT EXISTS idx_sessions_admin ON sessions (admin_id);

  CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts TEXT NOT NULL DEFAULT (datetime('now')),
    actor_role TEXT,
    actor_id INTEGER,
    event TEXT NOT NULL,
    ip TEXT,
    detail TEXT NOT NULL DEFAULT '{}'
  );
  CREATE INDEX IF NOT EXISTS idx_audit_logs_ts ON audit_logs (ts DESC, id DESC);
`);

  // Migrasi kolom: cek dulu supaya error serius (DB terkunci/corrupt) tidak tertelan.
  function ensureColumn(table, column, ddl) {
    const has = () => db.prepare(`PRAGMA table_info(${table})`).all().some((row) => row.name === column);
    if (has()) return;
    try {
      db.exec(ddl);
    } catch (error) {
      if (!has()) throw error;
    }
  }

  ensureColumn('chat_messages', 'kind', "ALTER TABLE chat_messages ADD COLUMN kind TEXT NOT NULL DEFAULT 'text'");
  ensureColumn('chat_messages', 'attachment', "ALTER TABLE chat_messages ADD COLUMN attachment TEXT NOT NULL DEFAULT ''");
  ensureColumn('employees', 'email', "ALTER TABLE employees ADD COLUMN email TEXT NOT NULL DEFAULT ''");

  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_employees_email
      ON employees (lower(email)) WHERE email <> '';
  `);

const getSettingStmt = db.prepare('SELECT value FROM settings WHERE key = ?');
const setSettingStmt = db.prepare(
  'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
);

function getSetting(key, fallback = null) {
  const row = getSettingStmt.get(key);
  return row ? row.value : fallback;
}

function setSetting(key, value) {
  setSettingStmt.run(key, String(value));
}

function hashPin(pin) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(pin), salt, 32).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

function verifyPin(pin, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hash] = parts;
  const expected = Buffer.from(hash, 'hex');
  const candidate = crypto.scryptSync(String(pin), salt, expected.length || 32);
  return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
}

function seedAdmins() {
  const seeds = [
    {
      username: 'superadmin',
      name: 'Super Admin',
      password: process.env.SUPERADMIN_PASSWORD || 'superadmin123',
      role: 'superadmin',
      syncEnv: 'SUPERADMIN_PASSWORD',
    },
    {
      username: 'admin',
      name: 'Admin',
      password: process.env.ADMIN_PASSWORD || 'admin123',
      role: 'admin',
      syncEnv: 'ADMIN_PASSWORD',
    },
  ];

  const builtInPasswords = { superadmin: 'superadmin123', admin: 'admin123' };
  const forceSync = String(process.env.SYNC_ADMIN_PASSWORD_FROM_ENV || '').toLowerCase() === 'true';

  for (const item of seeds) {
    const existing = db.prepare('SELECT * FROM admins WHERE username = ?').get(item.username);
    if (!existing) {
      db.prepare('INSERT INTO admins (username, name, password, role) VALUES (?, ?, ?, ?)').run(
        item.username,
        item.name,
        hashPin(item.password),
        item.role
      );
      continue;
    }
    // Env hanya menimpa kata sandi bawaan yang masih aktif, sehingga akun yang
    // sudah diganti lewat panel tidak tiba-tiba kembali ke nilai env lama.
    // Set SYNC_ADMIN_PASSWORD_FROM_ENV=true bila memang ingin perilaku lama.
    const envPassword = process.env[item.syncEnv];
    const stillBuiltIn = verifyPin(builtInPasswords[item.username], existing.password);
    if (envPassword && (forceSync || stillBuiltIn)) {
      db.prepare('UPDATE admins SET password = ?, role = ?, active = 1 WHERE id = ?').run(
        hashPin(envPassword),
        item.role,
        existing.id
      );
    }
  }

  // Pastikan selalu ada minimal satu superadmin aktif.
  const activeSuperadmin = db
    .prepare("SELECT COUNT(*) AS total FROM admins WHERE role = 'superadmin' AND active = 1")
    .get().total;
  if (!activeSuperadmin) {
    db.prepare("UPDATE admins SET active = 1, role = 'superadmin' WHERE username = 'superadmin'").run();
  }
}

function seed() {
  const officeCount = db.prepare('SELECT COUNT(*) AS total FROM offices').get().total;
  if (!officeCount) {
    db.prepare(
      `INSERT INTO offices (name, lat, lng, radius_m, timezone, work_start, work_end)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run('Kantor Pusat', -6.175392, 106.827153, 200, 'Asia/Jakarta', '08:00', '17:00');
  }

  const employeeCount = db.prepare('SELECT COUNT(*) AS total FROM employees').get().total;
  const allowDemo =
    process.env.NODE_ENV !== 'production' ||
    String(process.env.ALLOW_DEMO_DATA || '').toLowerCase() === 'true';
  if (!employeeCount && allowDemo) {
    const insert = db.prepare(
      'INSERT INTO employees (nip, name, pin, role) VALUES (?, ?, ?, ?)'
    );
    insert.run('1001', 'Budi Santoso', hashPin('1234'), 'employee');
    insert.run('1002', 'Siti Aminah', hashPin('1234'), 'employee');
    insert.run('1003', 'Agus Pratama', hashPin('1234'), 'employee');
  }

  seedAdmins();
}

seed();

function getOffice() {
  return db.prepare('SELECT * FROM offices ORDER BY id LIMIT 1').get();
}

module.exports = {
  db,
  getSetting,
  setSetting,
  hashPin,
  verifyPin,
  getOffice,
};
