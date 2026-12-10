# Manajemen Karyawan & Keuangan

Aplikasi web untuk mengatur karyawan, menghitung upah per pekerjaan, mencatat bon & utang, dan merapikan pembukuan — lengkap dengan export PDF dan Excel.

## Fitur

- **Dashboard** — saldo kas, pemasukan & pengeluaran bulan berjalan, upah belum dibayar, bon/utang belum lunas, navigasi bulan.
- **Karyawan** — tambah/edit/hapus karyawan (nama, jabatan, HP, status aktif). Per karyawan tampil total upah, sudah/belum dibayar, jumlah pekerjaan, dan bon/utang belum lunas.
- **Pekerjaan** — tambah/edit/hapus pekerjaan (nama, klien, tanggal, deskripsi, status berjalan/selesai) plus **target jumlah barang/item yang harus dikerjakan** (opsional). Kartu pekerjaan menampilkan progres keseluruhan (selesai X dari Y item, Z%).
- **Penugasan / hitung upah** — tugaskan karyawan ke pekerjaan dengan mode bayar:
  - **Per pcs (borongan, default)** — isi jumlah pcs dan bayar per pcs, total otomatis. Contoh: Rp5.000 × 120 pcs = Rp600.000.
  - Per hari, per jam, atau per unit/borongan.
  - **Progres harian** — tiap penugasan bisa dicatat progresnya per tanggal (mis. hari ini ambil 100, besok update selesai 10): tampil diambil, selesai, sisa, dan persen, lengkap dengan riwayat yang bisa dihapus kalau salah catat.
  - Tandai lunas / batalkan lunas. Saat ditandai lunas, upah otomatis tercatat sebagai pengeluaran di buku kas; saat dibatalkan, pengeluaran itu ikut terhapus.
  - Progress bar pembayaran upah per pekerjaan.
- **Bon & Utang** — catat bon atau utang per karyawan (jumlah, tanggal, pekerjaan terkait, keterangan), filter Semua / Belum lunas / Bon saja / Utang saja, dan tombol Tandai lunas per catatan. Bon/utang yang belum lunas juga tampil di kartu karyawan dan dashboard.
- **Saldo Owner & Partner** — buat akun saldo bernama bebas dengan tipe **Owner** atau **Partner**; tiap akun menampilkan saldo, total masuk, dan total keluar. Pergerakan saldo bisa ditambah/dikurangi (jumlah boleh pakai koma, contoh `10,5`) dan ditautkan ke **Bon karyawan** (pilih karyawan, opsional pekerjaan) atau **Pekerjaan** (pilih pekerjaan) — pengurangan yang ditautkan ke bon langsung membuat catatan bon untuk karyawan itu dengan jumlah/keterangan yang sama. Pergerakan bisa diedit/dihapus; bon tertaut ikut berubah/terhapus. Di form "Catat bon" ada opsi **dibayar dari saldo partner**: bon langsung dipotong dari akun yang dipilih dan muncul sebagai pergerakan di tab Partner. Total saldo semua akun tampil di dashboard.
- **Keuangan / buku kas** — tambah pemasukan/pengeluaran manual (tanggal, keterangan, kategori, jumlah), daftar per bulan dengan saldo berjalan.
- **Data & cadangan database** — di tab Keuangan: **Ekspor database** mengunduh satu file JSON berisi seluruh database (karyawan, pekerjaan, penugasan, progres, bon/utang, semua transaksi, akun owner/partner, dan pergerakan saldo); **Impor database** memulihkan file itu (konfirmasi menampilkan isi file; file rusak/ditulis sembarangan ditolak sebelum data lama dihapus; cadangan lama tanpa data partner tetap diterima); **Bersihkan semua data** menghapus seluruh isi database dengan konfirmasi dua langkah. Angka desimal boleh ditulis pakai koma, contoh progres `10,5`.
- **Export pembukuan** — unduh PDF dan Excel untuk bulan yang dipilih:
  - Excel 5 sheet: **Ringkasan**, **Buku Kas**, **Upah Karyawan**, **Bon & Utang**, **Saldo Partner** (tabel akun + tabel pergerakan dengan tautan, total memakai rumus).
  - Sheet Upah Karyawan punya kolom **Selesai** dan **Target Pekerjaan**; PDF punya kolom **Progres** di rekap upah.
  - Judul + tanggal cetak, header hijau tua teks putih tebal, border semua sel, baris belang, lebar kolom diatur, header bisa di-freeze (freeze panes) dan difilter.
  - Buku Kas punya kolom Masuk dan Keluar terpisah plus kolom Saldo berjalan.
  - Semua total memakai rumus Excel asli (`SUM`, `SUMIF`, tarif × jumlah), jadi ikut berubah kalau angka diedit.
  - PDF berisi bagian yang sama: ringkasan, buku kas, upah karyawan, bon & utang, saldo owner & partner.
- **Tampilan** — modern, responsif (nyaman di HP), mode gelap/terang, avatar inisial karyawan, chip status, ikon pemasukan/pengeluaran. Setiap aksi yang berhasil menampilkan toast dengan **animasi centang hijau** (garis SVG yang tergambar); kalau sistem meminta gerakan dikurangi (`prefers-reduced-motion`), centang langsung tampil tanpa animasi.

## Cara menjalankan (lokal)

Syarat: Node.js 22+ dan npm (dipakai SQLite bawaan Node, jadi tidak ada modul native yang perlu di-build).

```bash
npm install
npm start
```

Lalu buka http://localhost:3000 di browser.

Data disimpan di SQLite (`data/keuangan.db`, dibuat otomatis saat pertama jalan). Aplikasi mulai kosong — tidak ada data contoh.

Port bisa diubah lewat environment variable:

```bash
PORT=8080 npm start
```

## Cara deploy

### Opsi 1 — VPS / server sendiri
```bash
git clone <repo-ini>
cd keuangan
npm install --production
npm start
```
Jalankan di belakang reverse proxy (Nginx/Caddy) atau dengan process manager seperti `pm2`:
```bash
npm install -g pm2
pm2 start server.js --name keuangan
```

### Opsi 2 — Pterodactyl / panel Node.js
Upload isi folder ini ke container, set Startup Command ke `npm start`, dan pastikan Node.js 22+.

### Opsi 3 — Platform PaaS (Railway, Render, Fly.io, dsb.)
Deploy sebagai aplikasi Node.js biasa; perintah build `npm install`, perintah start `npm start`. Variabel `PORT` disediakan platform secara otomatis. Perlu diingat: database SQLite tersimpan di file lokal, jadi data tidak ikut tersimpan kalau server dihapus/dibuat ulang tanpa volume persisten.

## Struktur proyek

```
keuangan/
├── server.js           # Backend Express + SQLite + export PDF/Excel
├── package.json
├── README.md
├── .gitignore
├── data/               # Database SQLite (dibuat otomatis, tidak ikut git)
│   └── keuangan.db
└── public/
    ├── index.html      # Tampilan aplikasi
    ├── style.css       # Tema (termasuk mode gelap)
    └── app.js          # Logika frontend (fetch ke API)
```

## API (ringkas)

| Endpoint | Keterangan |
| --- | --- |
| `GET /api/health` | Cek server hidup |
| `GET /api/summary?month=YYYY-MM` | Ringkasan dashboard (termasuk `partners: { total_balance, accounts: [...] }`) |
| `GET/POST/PUT/DELETE /api/employees` | Karyawan |
| `GET/POST/PUT/DELETE /api/jobs` | Pekerjaan (termasuk `target_quantity` = target jumlah barang/item, opsional) |
| `GET/POST/PUT/DELETE /api/assignments` | Penugasan & hitung upah (`PUT` dengan `paid` mengatur transaksi upah otomatis; `GET` menyertakan `selesai`, `sisa`, `persen`) |
| `GET/POST /api/assignments/:id/progress` | Riwayat & catat progres harian penugasan (selesai per tanggal) |
| `DELETE /api/progress/:id` | Hapus satu catatan progres |
| `GET/POST/PUT/DELETE /api/loans` | Bon & utang (`PUT` dengan `settled` menandai lunas; `POST`/`PUT` menerima `partner_id` opsional — bon dibayar dari saldo partner, pergerakan tertaut dibuat/diubah/dihapus otomatis) |
| `GET/POST/PUT/DELETE /api/partners` | Akun saldo owner/partner (`GET` menyertakan `total_in`, `total_out`, `balance` per akun) |
| `GET /api/partners/:id/movements` | Pergerakan saldo satu akun (dengan `link_label`) |
| `GET /api/partner-movements` | Semua pergerakan saldo (dengan nama akun + `link_label`) |
| `POST /api/partners/:id/movements` | Tambah/kurangi saldo (`kind` in/out, jumlah boleh pakai koma; `link_type` bon/job — pengurangan bon membuat bon otomatis) |
| `PUT/DELETE /api/partner-movements/:id` | Ubah/hapus pergerakan (bon tertaut ikut berubah/terhapus) |
| `GET/POST/DELETE /api/transactions?month=YYYY-MM` | Buku kas |
| `GET /api/bookkeeping?month=YYYY-MM` | Data pembukuan lengkap (termasuk `partners` dan `partner_movements`) |
| `GET /api/export/excel?month=YYYY-MM` | Unduh pembukuan `.xlsx` |
| `GET /api/export/pdf?month=YYYY-MM` | Unduh pembukuan `.pdf` |
| `GET /api/database/export` | Unduh seluruh database sebagai file JSON |
| `POST /api/database/import` | Pulihkan database dari file JSON cadangan (divalidasi dulu; ditolak kalau rusak/tidak konsisten) |
| `POST /api/database/clear` | Hapus seluruh isi database |

## Cadangan database (format JSON)

Satu file JSON berisi seluruh database, dengan ID asli tiap baris supaya hubungan antar data tetap utuh:

```json
{
  "app": "keuangan",
  "version": 1,
  "exported_at": "2026-12-09T08:00:00.000Z",
  "employees": [],
  "jobs": [],
  "assignments": [],
  "progress_entries": [],
  "loans": [],
  "transactions": [],
  "partners": [],
  "partner_movements": []
}
```

Tiap bon menyimpan `partner_id` dan `partner_movement_id` (kalau dibayar dari saldo partner), dan tiap pergerakan saldo menyimpan `linked_loan_id` (kalau tertaut ke bon) — jadi hubungan bon ↔ saldo partner tetap utuh setelah ekspor/impor. Impor memvalidasi semua rujukan (pergerakan merujuk akun yang ada, bon tertaut merujuk pergerakan yang ada, dan sebaliknya) sebelum mengganti data.

Format ini sama persis dengan versi statis GitHub Pages (`docs/`), jadi file cadangan dari versi server bisa dipulihkan di versi Pages, begitu juga sebaliknya. Cadangan lama versi Pages yang memakai kunci `"progress"` (bukan `"progress_entries"`) tetap diterima saat impor.

## Catatan

- Tidak ada data contoh, akun, atau kredensial di dalam proyek ini.
- Backup: cukup salin file `data/keuangan.db`, atau pakai **Ekspor database** di tab Keuangan.
