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
    // Kata sandi disinkronkan dari env hanya jika variabelnya diisi eksplisit.
    if (process.env[item.syncEnv]) {
      db.prepare('UPDATE admins SET password = ?, role = ?, active = 1 WHERE id = ?').run(
        hashPin(item.password),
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
  if (!getSetting('qr_secret')) {
    setSetting('qr_secret', crypto.randomBytes(32).toString('hex'));
  }

  const officeCount = db.prepare('SELECT COUNT(*) AS total FROM offices').get().total;
  if (!officeCount) {
    db.prepare(
      `INSERT INTO offices (name, lat, lng, radius_m, timezone, work_start, work_end)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run('Kantor Pusat', -6.175392, 106.827153, 200, 'Asia/Jakarta', '08:00', '17:00');
  }

  const employeeCount = db.prepare('SELECT COUNT(*) AS total FROM employees').get().total;
  if (!employeeCount) {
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
