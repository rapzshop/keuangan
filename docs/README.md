# Manajemen Karyawan & Keuangan — Versi GitHub Pages (Statis)

Versi statis dari aplikasi ini, dibuat khusus supaya bisa jalan langsung di
**GitHub Pages** tanpa server. Buka saja halaman web-nya — tidak perlu
`npm install`, tidak perlu Node.js.

## Cara mengaktifkan GitHub Pages

1. Di repo ini, buka **Settings → Pages**.
2. Pada **Build and deployment → Source**, pilih **Deploy from a branch**.
3. Pilih branch **main** dan folder **/docs**, lalu **Save**.
4. Tunggu sebentar, lalu buka alamat yang muncul di bagian atas halaman
   Pages (bentuknya `https://rapzshop.github.io/keuangan/`).

## Data tersimpan di mana?

Semua data (karyawan, pekerjaan, penugasan, bon/utang, saldo owner/partner,
buku kas) tersimpan di **localStorage browser** pengunjung, dengan kunci
`keuangan-data-v1`.
Artinya:

- Tiap perangkat dan tiap browser punya datanya sendiri — tidak ada
  sinkronisasi antar perangkat dan tidak ada server yang menyimpan datamu.
- Kalau riwayat/cache browser dihapus, datanya bisa ikut hilang. Karena itu
  ada kartu **Data & cadangan database** di tab Keuangan: **Ekspor database**
  mengunduh satu file JSON berisi seluruh database (karyawan, pekerjaan,
  penugasan, progres, bon/utang, saldo owner/partner, semua transaksi);
  **Impor database** memulihkan file itu setelah konfirmasi yang menampilkan
  isi file (file rusak ditolak sebelum data lama dihapus); **Bersihkan semua
  data** menghapus seluruh data dengan konfirmasi dua langkah. Format file-nya
  sama persis dengan versi server, jadi cadangan bisa dipindah antar versi
  (cadangan lama yang memakai kunci `"progress"` tetap diterima saat impor,
  dan cadangan lama tanpa `partners`/`partner_movements` tetap bisa diimpor —
  dianggap kosong). Angka desimal boleh ditulis pakai koma, contoh progres
  `10,5`.

## Fitur

Sama seperti versi server-nya: Dashboard (saldo, pemasukan/pengeluaran bulan
berjalan, upah belum dibayar, bon/utang belum lunas, total saldo owner/
partner), Karyawan, Pekerjaan dengan hitung upah **per pcs (borongan,
default)**, per hari/jam/unit, **target jumlah barang/item per pekerjaan dan
progres harian tiap karyawan** (ambil berapa, selesai berapa per tanggal,
sisa, dan persen), tandai lunas yang otomatis tercatat sebagai pengeluaran,
tab Bon & Utang dengan status lunas/belum, buku kas dengan saldo berjalan,
dan export pembukuan ke **PDF dan Excel** (5 sheet: Ringkasan, Buku Kas,
Upah Karyawan, Bon & Utang, Saldo Partner — sheet Upah Karyawan punya kolom
Selesai dan Target Pekerjaan, PDF punya kolom Progres di rekap upah — dibuat
langsung di browser lewat CDN ExcelJS dan jsPDF, jadi butuh koneksi internet
saat menekan tombol export).

## Saldo Owner & Partner (tab Partner)

Buat akun dengan nama bebas bertipe **Owner** atau **Partner**, lalu catat
mutasi **tambah** (masuk) atau **kurang** (keluar) per akun — saldo, total
masuk, dan total keluar dihitung otomatis dan tampil di Dashboard serta di
tab Partner. Mutasi bisa diedit dan dihapus dari riwayat mutasi.

Mutasi keluar bisa ditautkan:

- **Bon karyawan** — pilih karyawan (dan pekerjaan terkait, opsional):
  bon dengan jumlah, tanggal, dan keterangan yang sama otomatis tercatat di
  tab Bon & Utang. Kalau mutasi diedit, bonnya ikut berubah; kalau mutasi
  dihapus, bonnya ikut terhapus.
- **Pekerjaan** — pilih pekerjaan: mutasi hanya mencatat tautannya, tidak
  membuat bon.

Sebaliknya, di form **Catat bon** ada pilihan **"Dibayar dari saldo
partner"**: kalau dipilih, jumlah bon langsung dikurangi dari saldo akun itu
dan muncul sebagai mutasi keluar yang tertaut ke bon tersebut. Kalau bonnya
dihapus atau jumlahnya diubah, mutasi yang tertaut ikut dihapus/diubah.

Setiap aksi yang berhasil menampilkan toast dengan **animasi centang hijau**
(SVG stroke draw) yang muncul sebentar; kalau browser diatur
`prefers-reduced-motion`, toast tetap tampil tanpa animasi.

Format cadangan JSON mencakup `partners` dan `partner_movements` (lihat
`app.js` → `Store.exportDatabase`); impor memvalidasi referensi mutasi ke
akun, bon, karyawan, dan pekerjaan sebelum data lama diganti.

## Versi server (Node.js)

Di folder utama repo ini (`server.js`, `public/`) ada versi server lengkap
dengan database SQLite — jalankan dengan `npm install && npm start`
(butuh Node.js 22+). Versi ini tidak bisa jalan di GitHub Pages, karena
Pages hanya melayani file statis.
