# AbsenKu — Aplikasi Absensi Selfie, GPS & QR

Aplikasi absensi karyawan berbasis web. Setiap absensi diverifikasi dengan **QR kantor yang berganti otomatis**, **selfie**, dan **lokasi GPS** yang harus berada di dalam radius kantor.

![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A524-339933?logo=node.js&logoColor=white)
![Express](https://img.shields.io/badge/Express-4.x-000000?logo=express)

## Fitur

**Karyawan**
- Masuk dengan NIP + PIN.
- Absen masuk & keluar otomatis (satu kali per hari).
- Pindai QR kantor lewat kamera atau masukkan kode manual.
- Selfie langsung dari kamera (tersedia fallback unggah foto).
- Deteksi GPS real-time, jarak ke kantor, dan validasi radius di server.
- Ringkasan kehadiran bulan ini, status terlambat, dan riwayat 7 hari.
- Tampilan responsif untuk HP maupun desktop.

**Admin**
- Kiosk QR: QR besar yang berganti tiap 60 detik + kode manual.
- Rekap absensi per rentang tanggal dengan statistik hadir/terlambat/belum absen.
- Unduh rekap CSV (siap dibuka di Excel).
- Kelola karyawan (tambah, edit, reset PIN, aktif/nonaktif).
- Semua akun admin memiliki panel yang sama; **superadmin** dapat menambah, mengubah, menonaktifkan, dan menghapus akun admin lain.
- Pengaturan kantor: koordinat, radius GPS, zona waktu, jam masuk/pulang.
- Reset kunci QR (membatalkan semua QR lama).

**Teknis**
- Database SQLite bawaan Node (`node:sqlite`) — tanpa server database terpisah.
- QR ditandatangani HMAC-SHA256, berganti tiap menit; kode kedaluwarsa tidak bisa dipakai ulang.
- PIN disimpan sebagai hash `scrypt` + salt.
- Foto disimpan di `uploads/` dan hanya bisa diakses oleh sesi yang login.
- Validasi jarak, ukuran/format foto, dan validasi input dilakukan di server.
- CSP, cookie `HttpOnly` + `SameSite=Lax`, pembatasan percobaan login.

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

Kata sandi admin default: **`admin123`** (ubah lewat `ADMIN_PASSWORD`).

**Akun panel admin**

| Nama pengguna | Kata sandi     | Peran        | Kemampuan |
| ------------- | -------------- | ------------ | --------- |
| `superadmin`  | `superadmin123` | Superadmin  | Semua fitur admin + kelola akun admin |
| `admin`       | `admin123`      | Admin       | Absensi, karyawan, QR, pengaturan |

Ubah kata sandi lewat `SUPERADMIN_PASSWORD` / `ADMIN_PASSWORD` sebelum dipakai sungguhan, atau tambah/ubah akun di **Panel Admin → Akun Admin** (khusus superadmin).

> Data demo (3 karyawan + kantor contoh di Jakarta) dibuat otomatis saat pertama kali dijalankan.

## Langkah pertama (penting)

1. Masuk ke **Panel Admin → Pengaturan**.
2. Buka halaman tersebut di lokasi kantor, tekan **“Gunakan lokasi saya”**, atau isi latitude/longitude manual.
3. Sesuaikan **radius** (default 200 m), **jam masuk/pulang**, dan **zona waktu**, lalu simpan.
4. Buka **QR Kiosk** — tampilkan halaman ini di layar/tablet kantor.
5. Karyawan membuka aplikasi di HP, login, tekan **Absen Masuk**, pindai QR, ambil selfie, izinkan lokasi, lalu kirim.

Jarak divalidasi ulang di server. Toleransi tambahan mengikuti akurasi GPS maksimal 30 m, sehingga pengukuran yang sedikit meleset masih dapat diterima.

## Akses dari HP (HTTPS)

Browser hanya mengizinkan kamera dan GPS pada **localhost** atau **HTTPS**. Jika aplikasi dibuka lewat `http://192.168.x.x`, kamera/geolokasi akan diblokir.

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
src/qr.js            Pembuatan & verifikasi QR dinamis (HMAC)
src/util.js          Haversine, tanggal/zona waktu, penyimpanan selfie, CSV
public/index.html    Halaman karyawan
public/app.js        Alur login, QR scanner, selfie, GPS, submit
public/admin.html    Panel admin
public/admin.js      Kiosk QR, rekap, karyawan, pengaturan
public/style.css     Desain responsif (karyawan & admin)
public/vendor/jsqr.js  Library pemindai QR (jsQR, Apache-2.0)
data/absensi.db      Database (dibuat otomatis)
uploads/             Foto selfie (dibuat otomatis)
```

## API singkat

| Method & path | Akses | Fungsi |
| --- | --- | --- |
| `POST /api/login` | publik | Login karyawan (NIP + PIN). |
| `GET /api/status` | karyawan | Status hari ini, kantor, riwayat, ringkasan bulan. |
| `POST /api/validate-qr` | karyawan | Validasi kode QR kantor. |
| `POST /api/attendance` | karyawan | Kirim absensi (QR + selfie + GPS). |
| `POST /api/admin/login` | publik | Login admin/superadmin (nama pengguna + kata sandi). |
| `GET /api/admin/qr` | admin | QR kiosk terbaru. |
| `GET /api/admin/attendance` | admin | Rekap per rentang tanggal + statistik. |
| `GET /api/admin/export` | admin | Unduh CSV. |
| `GET/POST/PUT/DELETE /api/admin/employees` | admin | Kelola karyawan. |
| `GET/POST/PUT/DELETE /api/admin/users` | superadmin | Kelola akun admin. |
| `GET/PUT /api/admin/office` | admin | Pengaturan kantor. |
| `POST /api/admin/reset-qr` | admin | Reset kunci QR. |

## Data & backup

- Database: `data/absensi.db` (mode WAL, file `*.db-wal`/`*.db-shm` ikut dibuat).
- Foto: `uploads/`.
- Backup: hentikan server, salin folder `data/` dan `uploads/`.
- Reset total: hentikan server, hapus `data/` dan `uploads/`, jalankan ulang — data demo akan dibuat kembali.

Sesi login disimpan di memori, jadi semua pengguna akan logout saat server di-restart.

## Catatan keamanan & batasan

- Ganti `SUPERADMIN_PASSWORD`, `ADMIN_PASSWORD`, dan PIN karyawan sebelum dipakai sungguhan.
- Gunakan HTTPS di produksi; jangan mengekspos panel admin ke internet tanpa perlindungan tambahan (VPN/IP allowlist).
- Absensi memakai satu kantor (record kantor pertama). Multi-cabang/multi-shift belum termasuk.
- QR berlaku ±60 detik (kode jendela sebelumnya masih diterima saat pergantian). Karyawan yang sudah berada di radius tetap perlu selfie.
- GPS dapat dimanipulasi pada perangkat yang di-root/jailbreak. Untuk kebutuhan audit tinggi, tambahkan verifikasi perangkat/attestation.
- Belum ada modul cuti, lembur, shift, atau integrasi penggajian.
- Login dibatasi per IP (maksimal 10 percobaan per 10 menit); untuk produksi besar gunakan penyimpanan rate-limit terpusat.

## Troubleshooting

| Masalah | Solusi |
| --- | --- |
| Kamera tidak muncul | Buka lewat `localhost` atau HTTPS, izinkan kamera di browser, tutup aplikasi lain yang memakai kamera. |
| “Lokasi tidak tersedia” | Aktifkan GPS, izinkan lokasi, coba di area terbuka, tekan **Perbarui lokasi**. |
| Absensi ditolak “di luar radius” | Periksa koordinat & radius di **Pengaturan**, lalu perbarui lokasi. Akurasi GPS buruk dapat membuat jarak meleset. |
| QR tidak valid | QR berganti tiap menit. Pindai QR terbaru di halaman kiosk; jika perlu, reset kunci QR. |
| Port 3000 dipakai | Jalankan `PORT=4000 npm start` (PowerShell: `$env:PORT=4000; npm start`). |
| HP membuka tetapi kamera error | Alamat `http://` di LAN tidak dianggap aman oleh browser. Gunakan HTTPS. |

---

Dibuat dengan Node.js, Express, `node:sqlite`, `qrcode`, dan `jsQR`.
