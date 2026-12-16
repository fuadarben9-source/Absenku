# AbsenKu — Aplikasi Absensi Selfie & GPS

Aplikasi absensi karyawan berbasis web. Setiap absensi diverifikasi dengan **selfie** dan **lokasi GPS** yang harus berada di dalam radius kantor. Tanpa barcode/QR — cukup selfie dan kirim.

Tersedia dua cara menjalankan:

- **Node.js + Express** (lokal/server kantor) — database SQLite, foto di folder `uploads/`.
- **Cloudflare Workers** (online, tanpa server) — database D1, foto di Workers KV.

![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A524-339933?logo=node.js&logoColor=white)
![Express](https://img.shields.io/badge/Express-4.x-000000?logo=express)
![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-F38020?logo=cloudflare&logoColor=white)

**Demo online:** <https://absenku.absenku-fuad.workers.dev> · Panel admin: <https://absenku.absenku-fuad.workers.dev/admin>

## Fitur

**Karyawan**
- Masuk dengan NIP + PIN, **email kantor + kode OTP**, atau **akun Google** (opsional, tanpa Zimbra).
- Absen masuk & keluar otomatis (satu kali per hari).
- Selfie langsung dari kamera (tersedia fallback unggah foto).
- Deteksi GPS real-time, jarak ke kantor, dan validasi radius di server.
- Ringkasan kehadiran bulan ini, status terlambat, dan riwayat 7 hari.
- Ajukan cuti dan lembur serta pantau status persetujuannya.
- Slip gaji, catatan pengeluaran pribadi, dan chat internal dengan admin.
- **Sosial media:** daftar akun resmi kantor (Instagram, TikTok, Facebook, Threads, X, YouTube, LinkedIn, WhatsApp, Telegram) yang diatur admin.
- **Berita & info pasar:** harga bahan pokok (beras, cabai, dll.) sesuai GPS kota/kabupaten, cuaca, harga emas, dan saham.
- **Asisten AbsenKu:** pusat bantuan yang menjawab pertanyaan seputar absensi, cuti, slip gaji, dan fitur lain langsung di aplikasi.
- **Mode gelap** yang mengikuti tema perangkat dan bisa diganti manual dari bilah atas.
- **PWA/offline:** bisa dipasang ke layar utama; shell aplikasi tersimpan sehingga tetap terbuka saat koneksi terputus.
- Tampilan responsif untuk HP maupun desktop.

**Admin**
- Rekap absensi per rentang tanggal dengan statistik hadir/terlambat/belum absen.
- Unduh rekap CSV (siap dibuka di Excel).
- **Sinkronkan rekap ke Google Sheets** — otomatis setiap ada absensi baru, atau manual per rentang tanggal.
- Peringatan di panel bila akun masih memakai kata sandi bawaan + menu ganti kata sandi sendiri.
- Kelola karyawan (tambah, edit, reset PIN, aktif/nonaktif).
- Semua akun admin memiliki panel yang sama; **superadmin** dapat menambah, mengubah, menonaktifkan, dan menghapus akun admin lain.
- Pengaturan kantor: koordinat, radius GPS, zona waktu, jam masuk/pulang.
- **Sosial media:** atur tautan/nama pengguna akun resmi yang tampil di aplikasi karyawan.

**Teknis**
- **Node:** database SQLite bawaan Node (`node:sqlite`) — tanpa server database terpisah.
- **Cloudflare:** Cloudflare Workers + D1 (SQL) + Workers KV (foto), tanpa server yang perlu dinyalakan.
- PIN/kata sandi disimpan sebagai hash `scrypt` (Node) atau PBKDF2-SHA256 (Cloudflare), masing-masing dengan salt.
- Foto hanya bisa diakses oleh sesi yang login (karyawan hanya foto miliknya).
- Validasi jarak, ukuran/format foto, dan validasi input dilakukan di server.
- CSP, cookie `HttpOnly` + `SameSite=Lax`, pembatasan percobaan login.
- Service worker hanya menyimpan aset statis; respons `/api` dan foto `/uploads` tidak pernah di-cache di perangkat.

## Kebutuhan

- **Node.js 24 atau lebih baru** (disarankan Node 24/26) karena memakai modul bawaan `node:sqlite`.
- Browser modern (Chrome, Edge, Safari, Firefox) dengan kamera & GPS.
- Untuk akses dari HP: **HTTPS** (lihat bagian [Akses dari HP](#akses-dari-hp-https)).

## Menjalankan

```bash
npm install
npm start
```

Buka:

- Aplikasi karyawan: <http://localhost:3000>
- Panel admin: <http://localhost:3000/admin>

**Akun demo**

| NIP  | PIN  | Nama          |
| ---- | ---- | ------------- |
| 1001 | 1234 | Budi Santoso  |
| 1002 | 1234 | Siti Aminah   |
| 1003 | 1234 | Agus Pratama  |

**Akun panel admin**

| Nama pengguna | Kata sandi     | Peran        | Kemampuan |
| ------------- | -------------- | ------------ | --------- |
| `superadmin`  | `superadmin123` | Superadmin  | Semua fitur admin + kelola akun admin |
| `admin`       | `admin123`      | Admin       | Absensi, karyawan, pengaturan |

Ubah kata sandi lewat `SUPERADMIN_PASSWORD` / `ADMIN_PASSWORD` sebelum dipakai sungguhan, atau tambah/ubah akun di **Panel Admin → Akun Admin** (khusus superadmin).

> Saat login dengan kata sandi bawaan, panel admin menampilkan **peringatan keamanan** dan tombol **Ganti kata sandi**. Peringatan hilang setelah sandi diganti.

> Pada versi **Node**, variabel `SUPERADMIN_PASSWORD`/`ADMIN_PASSWORD` menyinkronkan kata sandi akun bawaan setiap server start. Pada versi **Cloudflare**, nilai itu hanya dipakai saat seed pertama; setelah itu gunakan menu **Akun Admin** untuk mengganti kata sandi.

> Data demo (3 karyawan + kantor contoh di Jakarta) dibuat otomatis saat pertama kali dijalankan.

## Deploy ke Cloudflare Workers

Versi Cloudflare memakai **D1** (database) dan **Workers KV** (foto selfie). Tidak ada server yang perlu menyala, dan HTTPS otomatis aktif sehingga kamera/GPS bisa dipakai dari HP.

```bash
npm install

# 1. Login akun Cloudflare (browser akan terbuka)
npx wrangler login

# 2. Buat database & penyimpanan foto
npx wrangler d1 create absenku
npx wrangler kv namespace create ABSENKU_PHOTOS
```

Salin `database_id` dan `id` namespace KV dari output ke `wrangler.toml` (binding harus tetap `DB` dan `PHOTOS`), lalu:

```bash
npx wrangler deploy
```

Skema tabel dan data demo dibuat otomatis pada permintaan API pertama. URL akan berbentuk `https://<nama-worker>.<subdomain>.workers.dev`.

**Mengganti kata sandi awal (disarankan):** set secret **sebelum** deploy/permintaan pertama, atau ubah setelahnya lewat **Panel Admin → Akun Admin**.

```bash
npx wrangler secret put SUPERADMIN_PASSWORD
npx wrangler secret put ADMIN_PASSWORD
```

Perintah berguna:

```bash
npx wrangler dev       # jalankan worker secara lokal
npx wrangler tail      # pantau log produksi
npx wrangler deploy    # deploy ulang setelah perubahan
```

> Foto pada versi Cloudflare disimpan di Workers KV (batas gratis 1 GB). Untuk volume besar, ganti binding `PHOTOS` ke R2 setelah R2 diaktifkan di dashboard Cloudflare.

## Sinkronisasi Google Sheets

Rekap absensi bisa dikirim otomatis ke spreadsheet **Absensi** milik Anda:

<https://docs.google.com/spreadsheets/d/1Ar-oE0quXRihqbBmGofLiRbDrMRM0v9VYZovdc0K6uw/edit>

Alurnya: AbsenKu → webhook Google Apps Script → spreadsheet. Baris dengan **Tanggal + NIP** yang sama akan diperbarui, bukan diduplikasi.

### 1. Pasang Apps Script (sekali saja, ±2 menit)

1. Buka spreadsheet di atas → menu **Ekstensi → Apps Script**.
2. Hapus isi `Code.gs`, tempel seluruh isi [`google-apps-script/Code.gs`](google-apps-script/Code.gs), lalu **Simpan**.
3. *(Disarankan)* **Project Settings → Script Properties → Add script property**:
   - `TOKEN` = teks acak, misalnya hasil `openssl rand -hex 24`.
4. **Deploy → New deployment → Web app**:
   - **Execute as:** `Me`
   - **Who has access:** `Anyone` *(wajib, agar Worker bisa memanggilnya tanpa login Google; akses dilindungi `TOKEN`)*
5. Salin URL deployment yang berakhiran **`/exec`**.

### 2. Hubungkan AbsenKu

```bash
npx wrangler secret put SHEETS_WEBHOOK_URL    # tempel URL /exec
npx wrangler secret put SHEETS_WEBHOOK_TOKEN  # tempel nilai TOKEN (jika dipakai)
```

Untuk versi Node, set `SHEETS_WEBHOOK_URL` dan `SHEETS_WEBHOOK_TOKEN` di `.env`.

Setelah itu:

- Setiap absensi masuk/keluar otomatis mengirim ulang rekap hari tersebut ke Sheets.
- Kirim manual: **Panel Admin → Data Absensi → pilih rentang tanggal → Sinkronkan ke Sheets**.
- Status koneksi tampil di atas tabel absensi.

> Link foto di spreadsheet mengarah ke `/uploads/...` yang hanya bisa dibuka oleh sesi admin yang sedang login (foto bersifat privat). Buka dari browser tempat Anda login ke panel admin.

## Login OTP via Email (opsional)

Karyawan bisa masuk memakai **email kantor + kode OTP**, tanpa perlu Zimbra. NIP + PIN tetap tersedia sebagai cadangan. Selama email belum dikonfigurasi, tab **Email (OTP)** otomatis disembunyikan.

### 1. Siapkan pengirim email gratis

Pilih salah satu — keduanya memakai API HTTP sehingga bisa jalan di Cloudflare Worker maupun Node:

| Penyedia | Kuota gratis | Yang perlu disiapkan |
| --- | --- | --- |
| **Brevo** | ±300 email/hari | API key dari *Settings → SMTP & API → API Keys*, verifikasi alamat pengirim |
| **Resend** | ±100 email/hari | API key, verifikasi domain (atau alamat sendiri) |

Alamat pengirim harus sudah diverifikasi di penyedia. Untuk produksi, gunakan domain kantor (mis. `noreply@kantor.id`) agar tidak mudah masuk spam.

### 2. Set konfigurasi

**Cloudflare Worker**

```bash
npx wrangler secret put BREVO_API_KEY     # atau RESEND_API_KEY
npx wrangler secret put MAIL_FROM         # mis. noreply@kantor.id
npx wrangler secret put MAIL_FROM_NAME    # mis. AbsenKu
# opsional: npx wrangler secret put MAIL_PROVIDER   # brevo (default) atau resend
npx wrangler deploy
```

**Node (`.env`)**

```ini
MAIL_PROVIDER=brevo
BREVO_API_KEY=xkeysib-...
MAIL_FROM=noreply@kantor.id
MAIL_FROM_NAME=AbsenKu
```

Tanpa konfigurasi, kode OTP hanya ditulis ke konsol server / log Worker (khusus pengembangan).

### 3. Isi email karyawan

**Panel Admin → Karyawan → Edit** → isi **Email kantor**. Satu email hanya boleh dipakai satu karyawan.

### Cara kerja & batasan

- Kode 6 digit, berlaku **10 menit**, sekali pakai, maksimal 5 percobaan.
- Permintaan kode dibatasi 1 kali/60 detik dan 5 kali/jam per email.
- Kode disimpan sebagai hash; password email tidak pernah disimpan.
- Jika email gagal terkirim, karyawan tetap bisa masuk dengan NIP + PIN.

## Login dengan Google (opsional)

Karyawan bisa masuk lewat tombol **Masuk dengan Google** memakai akun Gmail/kantor Google mereka. Tidak perlu PIN atau kode OTP. NIP + PIN dan OTP email tetap tersedia sebagai cadangan. Selama Google belum dikonfigurasi, tombolnya otomatis disembunyikan.

Alurnya: tombol → halaman Google → kembali ke AbsenKu → sesi karyawan dibuat. Email akun Google **harus sama** dengan **Email kantor** yang diisi admin.

### 1. Buat OAuth Client (gratis)

1. Buka [Google Cloud Console](https://console.cloud.google.com/) → buat project (atau pilih yang ada).
2. **APIs & Services → OAuth consent screen**: pilih **External**, isi nama aplikasi dan email dukungan. Saat masih uji coba, tambahkan akun Google karyawan di **Test users**, atau klik **Publish app** agar semua akun bisa masuk.
3. **APIs & Services → Credentials → Create credentials → OAuth client ID**:
   - **Application type:** `Web application`
   - **Authorized redirect URIs** — tambahkan persis:
     - `http://localhost:3000/api/auth/google/callback` (uji lokal)
     - `https://absenku.absenku-fuad.workers.dev/api/auth/google/callback` (Worker)
     - `https://domain-kantor-anda.com/api/auth/google/callback` (jika memakai domain sendiri)
4. Salin **Client ID** dan **Client secret**.

### 2. Set konfigurasi

**Cloudflare Worker**

```bash
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET
# opsional
npx wrangler secret put GOOGLE_ALLOWED_DOMAIN   # mis. kantor.id
npx wrangler deploy
```

**Node (`.env`)**

```ini
GOOGLE_CLIENT_ID=xxxx.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=GOCSPX-xxxx
# GOOGLE_REDIRECT_URI=https://domainanda.com/api/auth/google/callback
# GOOGLE_ALLOWED_DOMAIN=kantor.id
```

`GOOGLE_REDIRECT_URI` hanya perlu diisi jika alamat callback tidak terdeteksi otomatis (mis. di balik reverse proxy). Nilainya harus sama persis dengan yang didaftarkan di Google.

### 3. Isi email karyawan

**Panel Admin → Karyawan → Edit** → isi **Email kantor** dengan alamat Google karyawan (mis. `budi@gmail.com`). Satu email hanya boleh dipakai satu karyawan.

### Catatan

- Tidak perlu Google Workspace; akun Gmail biasa bisa dipakai.
- Server hanya memakai ID token Google sekali pakai untuk memverifikasi email; token tidak disimpan.
- Jika `GOOGLE_ALLOWED_DOMAIN` diisi, hanya akun dari domain tersebut yang diterima.
- Email yang belum terdaftar akan ditolak dengan pesan agar menghubungi admin.

## Langkah pertama (penting)

1. Masuk ke **Panel Admin → Pengaturan**.
2. Buka halaman tersebut di lokasi kantor, tekan **“Gunakan lokasi saya”**, atau isi latitude/longitude manual.
3. Sesuaikan **radius** (default 200 m), **jam masuk/pulang**, dan **zona waktu**, lalu simpan.
4. Karyawan membuka aplikasi di HP, login, tekan **Absen Masuk**, ambil selfie, izinkan lokasi, lalu kirim.

Jarak divalidasi ulang di server. Toleransi tambahan mengikuti akurasi GPS maksimal 30 m, sehingga pengukuran yang sedikit meleset masih dapat diterima.

## Akses dari HP (HTTPS)

Browser hanya mengizinkan kamera dan GPS pada **localhost** atau **HTTPS**. Jika aplikasi dibuka lewat `http://192.168.x.x`, kamera/geolokasi akan diblokir.

> Jika memakai **Cloudflare Workers**, HTTPS sudah otomatis — bagian ini hanya diperlukan untuk versi Node yang dijalankan di jaringan kantor.

Pilihan yang didukung:

### 1. Sertifikat lokal dengan mkcert (disarankan untuk jaringan kantor)

```bash
# install mkcert lalu buat sertifikat untuk localhost + IP server
mkcert -install
mkcert localhost 192.168.1.10
```

Buat file `.env`:

```env
SUPERADMIN_PASSWORD=ganti-sandi-superadmin
ADMIN_PASSWORD=ganti-sandi-admin
SSL_KEY=C:\certs\localhost-key.pem
SSL_CERT=C:\certs\localhost.pem
```

Jalankan:

```bash
npm run start:env
```

Buka `https://192.168.1.10:3000` dari HP. (Sertifikat mkcert perlu dipercaya di HP, misalnya dengan menginstal CA mkcert atau memakai sertifikat dari IT.)

### 2. Reverse proxy HTTPS

Letakkan AbsenKu di belakang Caddy/nginx yang menangani TLS, misalnya Caddy:

```
absensi.kantor.local {
    reverse_proxy localhost:3000
}
```

### 3. Tunnel sementara (untuk uji coba)

`cloudflared tunnel --url http://localhost:3000` atau `ngrok http 3000` akan memberi URL HTTPS sementara. Jangan gunakan untuk produksi tanpa mengamankan akses admin.

## Konfigurasi

Semua konfigurasi opsional. Untuk `.env`, jalankan dengan `npm run start:env`; atau set variabel lingkungan sebelum `npm start`.

| Variabel              | Default          | Keterangan |
| --------------------- | ---------------- | ---------- |
| `PORT`                | `3000`           | Port HTTP/HTTPS. |
| `SUPERADMIN_PASSWORD` | `superadmin123`  | Kata sandi akun `superadmin`. **Wajib diganti.** |
| `ADMIN_PASSWORD`      | `admin123`       | Kata sandi akun `admin`. **Wajib diganti.** |
| `SSL_KEY`             | —                | Path private key PEM; aktifkan HTTPS bila diisi bersama `SSL_CERT`. |
| `SSL_CERT`            | —                | Path sertifikat PEM. |
| `SHEETS_WEBHOOK_URL`  | —                | URL Web App Apps Script (`/exec`) untuk sinkronisasi Google Sheets. |
| `SHEETS_WEBHOOK_TOKEN`| —                | Token rahasia yang sama dengan Script Property `TOKEN` di Apps Script. |

> Tabel di atas berlaku untuk versi **Node**. Untuk versi Cloudflare, gunakan `npx wrangler secret put NAMA_SECRET`; binding D1/KV diatur di `wrangler.toml`.

Contoh PowerShell:

```powershell
$env:SUPERADMIN_PASSWORD = "sandi-superadmin-kuat"
$env:ADMIN_PASSWORD = "sandi-admin-kuat"
npm start
```

## Struktur proyek

```
server.js            API Express, sesi, validasi absensi, rute admin
src/db.js            Skema SQLite, seed data, hash & verifikasi PIN
src/util.js          Haversine, tanggal/zona waktu, penyimpanan selfie, CSV
worker/index.js      Versi Cloudflare Workers (router API + aset statis)
worker/db.js         Skema D1, seed data, helper query
worker/lib.js        Hash PBKDF2, cookie, selfie KV (Web Crypto)
wrangler.toml        Konfigurasi deploy Workers, D1, dan KV
google-apps-script/Code.gs  Webhook penerima rekap untuk Google Sheets
public/index.html    Halaman karyawan
public/app.js        Alur login, selfie, GPS, submit
public/admin.html    Panel admin
public/admin.js      Rekap, karyawan, pengaturan
public/style.css     Desain responsif (karyawan & admin), termasuk tema gelap
public/theme.js      Pengelola tema terang/gelap (tersimpan di localStorage)
public/sw.js         Service worker: cache aset & halaman offline
public/register-sw.js  Pendaftaran service worker (ramah CSP)
public/offline.html  Halaman saat perangkat offline
public/icon-*.png    Ikon PWA 192/512 px
data/absensi.db      Database Node (dibuat otomatis)
uploads/             Foto selfie Node (dibuat otomatis)
```

## API singkat

| Method & path | Akses | Fungsi |
| --- | --- | --- |
| `POST /api/login` | publik | Login karyawan (NIP + PIN). |
| `GET /api/auth/otp/status` | publik | Apakah login email OTP aktif. |
| `POST /api/auth/otp/request` | publik | Kirim kode OTP ke email karyawan. |
| `POST /api/auth/otp/verify` | publik | Verifikasi kode OTP & buat sesi karyawan. |
| `GET /api/auth/google/status` | publik | Apakah login Google aktif. |
| `GET /api/auth/google/start` | publik | Mulai login Google (redirect ke Google). |
| `GET /api/auth/google/callback` | publik | Callback Google, verifikasi & buat sesi. |
| `GET /api/status` | karyawan | Status hari ini, kantor, riwayat, ringkasan bulan. |
| `POST /api/attendance` | karyawan | Kirim absensi (selfie + GPS). |
| `GET/POST /api/leaves` | karyawan | Ajukan & lihat pengajuan cuti. |
| `GET/POST /api/overtime` | karyawan | Ajukan & lihat pengajuan lembur. |
| `GET /api/payslips` | karyawan | Slip gaji milik sendiri. |
| `GET /api/social` | karyawan | Daftar akun sosial media resmi. |
| `GET/POST/DELETE /api/expenses` | karyawan | Catatan pengeluaran pribadi. |
| `GET /api/news`, `/api/food-prices` | karyawan | Berita, cuaca, harga pasar & bahan pokok. |
| `GET/POST /api/chat` | karyawan/admin | Chat internal dua arah. |
| `POST /api/admin/login` | publik | Login admin/superadmin (nama pengguna + kata sandi). |
| `GET /api/admin/attendance` | admin | Rekap per rentang tanggal + statistik. |
| `GET /api/admin/export` | admin | Unduh CSV. |
| `POST /api/admin/change-password` | admin | Ganti kata sandi akun sendiri. |
| `GET /api/admin/sheets/status` | admin | Status koneksi Google Sheets. |
| `GET/PUT /api/admin/sheets/settings` | admin | Lihat & atur URL/token webhook Sheets. |
| `POST /api/admin/sheets/test` | admin | Uji koneksi webhook Sheets. |
| `POST /api/admin/sync-sheets` | admin | Kirim rekap rentang tanggal ke Google Sheets. |
| `GET/PUT /api/admin/leaves/:id` | admin | Tinjau pengajuan cuti. |
| `GET/PUT /api/admin/overtime/:id` | admin | Tinjau pengajuan lembur. |
| `GET/PUT /api/admin/social` | admin | Lihat & atur akun sosial media. |
| `GET/POST/PUT/DELETE /api/admin/payslips` | admin | Kelola slip gaji. |
| `GET/POST/PUT/DELETE /api/admin/employees` | admin | Kelola karyawan. |
| `GET/POST/PUT/DELETE /api/admin/users` | superadmin | Kelola akun admin. |
| `GET/PUT /api/admin/office` | admin | Pengaturan kantor. |

## Data & backup

**Versi Node**
- Database: `data/absensi.db` (mode WAL, file `*.db-wal`/`*.db-shm` ikut dibuat).
- Foto: `uploads/`.
- Backup cepat (aman saat DB aktif): `npm run backup` (hasil di `backups/<timestamp>/`, berisi salinan DB + `uploads/` + `manifest.json`).
- Backup manual: hentikan server, lalu salin folder `data/` dan `uploads/`.
- Restore: hentikan server, jalankan `npm run restore -- --from backups/<timestamp> --force`, lalu jalankan server lagi.
- Reset total: hentikan server, hapus `data/` dan `uploads/`, jalankan ulang - data demo akan dibuat kembali.
- Audit log aksi penting (login/OTP gagal-sukses, ganti sandi, perubahan karyawan/admin, pengaturan kantor/sheets/slip gaji/cuti/lembur): `data/audit.log` (JSON lines) dan tabel SQLite `audit_logs`.

Sesi login versi Node disimpan di SQLite (`data/absensi.db`, tabel `sessions`), jadi sesi tetap aktif saat server restart selama belum kedaluwarsa.

**Versi Cloudflare**
- Database: D1 (`wrangler d1 execute absenku --remote --command "..."`).
- Foto: Workers KV (namespace `ABSENKU_PHOTOS`).
- Backup D1: `npx wrangler d1 export absenku --remote --output backup.sql`.
- Reset data: jalankan `DELETE FROM ...` lewat `wrangler d1 execute`, atau buat ulang database.
- Sesi login disimpan di tabel `sessions` pada D1, sehingga tetap aktif meski worker restart.

## Catatan keamanan & batasan

- **Segera ganti kata sandi default** (`superadmin123` / `admin123`) dan PIN karyawan sebelum dipakai sungguhan — apalagi jika URL-nya publik.
- Login OTP: kode berlaku 10 menit, disimpan sebagai hash, dan dibatasi per email. Jangan bagikan kode OTP ke siapa pun; admin tidak perlu memintanya.
- Login Google memakai OAuth resmi Google. Email akun Google harus cocok dengan email karyawan di panel admin.
- Gunakan HTTPS di produksi; jangan mengekspos panel admin ke internet tanpa perlindungan tambahan (VPN/IP allowlist). Cloudflare Workers sudah HTTPS, tetapi panel admin tetap dapat diakses publik.
- Absensi memakai satu kantor (record kantor pertama). Multi-cabang/multi-shift belum termasuk.
- Verifikasi absensi hanya selfie + radius GPS; tidak ada barcode/QR. Foto karyawan tetap perlu diperiksa bila audit ketat.
- GPS dapat dimanipulasi pada perangkat yang di-root/jailbreak. Untuk kebutuhan audit tinggi, tambahkan verifikasi perangkat/attestation.
- Modul cuti, lembur, dan slip gaji sudah tersedia; integrasi penggajian otomatis (payroll) dan penjadwalan shift belum termasuk.
- Login dibatasi per IP (maksimal 10 percobaan per 10 menit); untuk produksi besar gunakan penyimpanan rate-limit terpusat.

## Troubleshooting

| Masalah | Solusi |
| --- | --- |
| Kamera tidak muncul | Buka lewat `localhost` atau HTTPS, izinkan kamera di browser, tutup aplikasi lain yang memakai kamera. |
| “Lokasi tidak tersedia” | Aktifkan GPS, izinkan lokasi, coba di area terbuka, tekan **Perbarui lokasi**. |
| Absensi ditolak “di luar radius” | Periksa koordinat & radius di **Pengaturan**, lalu perbarui lokasi. Akurasi GPS buruk dapat membuat jarak meleset. |
| Kamera selfie tidak bisa diakses | Izinkan kamera di browser; pada versi Node gunakan HTTPS. Alternatif: unggah foto lewat tautan “Unggah foto”. |
| Port 3000 dipakai | Jalankan `PORT=4000 npm start` (PowerShell: `$env:PORT=4000; npm start`). |
| HP membuka tetapi kamera error | Alamat `http://` di LAN tidak dianggap aman oleh browser. Gunakan HTTPS. |
| `wrangler deploy` gagal: subdomain | Daftarkan subdomain `*.workers.dev` di dashboard Cloudflare (Workers & Pages → Change subdomain), lalu deploy ulang. |
| Cloudflare: error `D1_...` / tabel belum ada | Pastikan binding `DB` di `wrangler.toml` menunjuk database yang benar, lalu buka aplikasi sekali agar skema dibuat otomatis. |
| Cloudflare: `R2` tidak bisa dibuat | R2 harus diaktifkan dulu di dashboard. Versi ini memakai Workers KV, jadi R2 tidak wajib. |

---

Dibuat dengan Node.js, Express, `node:sqlite`, dan Cloudflare Workers (D1 + KV).
