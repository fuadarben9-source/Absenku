'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

function arg(name, fallback = '') {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] ?? fallback : fallback;
}
function has(name) {
  return process.argv.includes(`--${name}`);
}

const root = path.resolve(__dirname, '..');
const dataDir = path.join(root, 'data');
const uploadsDir = path.join(root, 'uploads');
const dbPath = process.env.DB_PATH || path.join(dataDir, 'absensi.db');
const backupRoot = process.env.BACKUP_DIR || path.join(root, 'backups');
const keep = Math.max(1, Number(process.env.BACKUP_KEEP || 14));
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const outDir = path.resolve(root, arg('out', path.join(backupRoot, stamp)));

fs.mkdirSync(outDir, { recursive: true });
fs.mkdirSync(dataDir, { recursive: true });

const manifest = {
  app: 'AbsenKu',
  createdAt: new Date().toISOString(),
  dbPath,
  outDir,
  files: [],
};

if (fs.existsSync(dbPath)) {
  const dest = path.join(outDir, 'absensi.db');
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    db.exec(`VACUUM INTO '${dest.replace(/'/g, "''")}'`);
  } finally {
    db.close();
  }
  for (const suffix of ['-wal', '-shm']) {
    const side = dbPath + suffix;
    if (fs.existsSync(side)) {
      const sideDest = path.join(outDir, path.basename(side));
      fs.copyFileSync(side, sideDest);
      manifest.files.push(path.basename(sideDest));
    }
  }
  manifest.files.push('absensi.db');
  manifest.dbBytes = fs.statSync(dest).size;
} else {
  manifest.warning = 'Database file not found; backup contains uploads only.';
}

if (fs.existsSync(uploadsDir)) {
  const destUploads = path.join(outDir, 'uploads');
  fs.cpSync(uploadsDir, destUploads, { recursive: true });
  manifest.files.push('uploads/');
}

fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2));

if (!has('no-prune') && fs.existsSync(backupRoot)) {
  const entries = fs
    .readdirSync(backupRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => path.join(backupRoot, d.name))
    .sort()
    .reverse();
  for (const old of entries.slice(keep)) {
    fs.rmSync(old, { recursive: true, force: true });
  }
}

console.log(JSON.stringify({ ok: true, ...manifest }, null, 2));
