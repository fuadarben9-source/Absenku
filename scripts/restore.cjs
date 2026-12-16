'use strict';

const fs = require('node:fs');
const path = require('node:path');

function arg(name, fallback = '') {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] ?? fallback : fallback;
}
function has(name) {
  return process.argv.includes(`--${name}`);
}

const root = path.resolve(__dirname, '..');
const from = arg('from');
if (!from) {
  console.error('Usage: node scripts/restore.cjs --from <backup-dir> [--force]');
  process.exit(2);
}
const src = path.resolve(root, from);
const dataDir = path.join(root, 'data');
const uploadsDir = path.join(root, 'uploads');
const dbPath = process.env.DB_PATH || path.join(dataDir, 'absensi.db');
const force = has('force');

if (!fs.existsSync(src)) {
  console.error('Backup folder not found:', src);
  process.exit(2);
}
if (!force && (fs.existsSync(dbPath) || fs.existsSync(uploadsDir))) {
  console.error('Refusing to overwrite existing data. Re-run with --force.');
  console.error('Current DB:', dbPath);
  console.error('Current uploads:', uploadsDir);
  process.exit(2);
}

fs.mkdirSync(dataDir, { recursive: true });

const srcDb = path.join(src, 'absensi.db');
if (fs.existsSync(srcDb)) {
  fs.copyFileSync(srcDb, dbPath);
  for (const suffix of ['-wal', '-shm']) {
    const side = srcDb + suffix;
    const dest = dbPath + suffix;
    if (fs.existsSync(side)) fs.copyFileSync(side, dest);
    else if (fs.existsSync(dest)) fs.rmSync(dest, { force: true });
  }
}

const srcUploads = path.join(src, 'uploads');
if (fs.existsSync(srcUploads)) {
  fs.rmSync(uploadsDir, { recursive: true, force: true });
  fs.cpSync(srcUploads, uploadsDir, { recursive: true });
}

const manifestPath = path.join(src, 'manifest.json');
const manifest = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, 'utf8')) : null;
console.log(JSON.stringify({ ok: true, restoredFrom: src, dbPath, uploadsDir, manifest }, null, 2));
