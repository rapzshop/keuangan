// Manajemen Karyawan & Keuangan
// Server: Express + SQLite bawaan Node (node:sqlite). Tanpa build step, tanpa modul native.
// Jalankan: npm install && npm start  ->  http://localhost:3000
const express = require('express');
const path = require('path');
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite'); // SQLite bawaan Node 22+, tanpa modul native
const ExcelJS = require('exceljs');
const PDFDocument = require('pdfkit');

const PORT = process.env.PORT || 3000;
const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data', 'keuangan.db');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS employees (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  jabatan TEXT DEFAULT '',
  phone TEXT DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  client TEXT DEFAULT '',
  description TEXT DEFAULT '',
  date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'berjalan',
  target_quantity REAL,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS assignments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  mode TEXT NOT NULL DEFAULT 'pcs',
  qty REAL NOT NULL DEFAULT 0,
  rate INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL DEFAULT 0,
  paid INTEGER NOT NULL DEFAULT 0,
  paid_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('masuk','keluar')),
  category TEXT DEFAULT '',
  description TEXT NOT NULL,
  amount INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'manual',
  ref_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS loans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('bon','utang')),
  amount INTEGER NOT NULL DEFAULT 0,
  date TEXT NOT NULL,
  job_id INTEGER REFERENCES jobs(id) ON DELETE SET NULL,
  note TEXT DEFAULT '',
  settled INTEGER NOT NULL DEFAULT 0,
  settled_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS progress_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  assignment_id INTEGER NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  qty REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_tx_date ON transactions(date);
CREATE INDEX IF NOT EXISTS idx_asg_job ON assignments(job_id);
CREATE INDEX IF NOT EXISTS idx_asg_emp ON assignments(employee_id);
CREATE INDEX IF NOT EXISTS idx_loan_emp ON loans(employee_id);
CREATE INDEX IF NOT EXISTS idx_prog_asg ON progress_entries(assignment_id);
CREATE TABLE IF NOT EXISTS partners (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'partner' CHECK (type IN ('owner','partner')),
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS partner_movements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  partner_id INTEGER NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('in','out')),
  amount INTEGER NOT NULL DEFAULT 0,
  date TEXT NOT NULL,
  note TEXT DEFAULT '',
  link_type TEXT DEFAULT NULL CHECK (link_type IS NULL OR link_type IN ('bon','job')),
  employee_id INTEGER REFERENCES employees(id) ON DELETE SET NULL,
  job_id INTEGER REFERENCES jobs(id) ON DELETE SET NULL,
  linked_loan_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_pm_partner ON partner_movements(partner_id);
CREATE INDEX IF NOT EXISTS idx_pm_loan ON partner_movements(linked_loan_id);
`);
// Migrasi ringan untuk DB lama (dibuat sebelum fitur progres ada)
const jobCols = db.prepare(`PRAGMA table_info(jobs)`).all();
if (!jobCols.some(c => c.name === 'target_quantity')) db.exec(`ALTER TABLE jobs ADD COLUMN target_quantity REAL`);
// Migrasi ringan untuk DB lama (dibuat sebelum fitur saldo owner/partner ada):
// bon bisa ditautkan ke akun partner lewat dua kolom ini.
const loanCols = db.prepare(`PRAGMA table_info(loans)`).all();
if (!loanCols.some(c => c.name === 'partner_id')) db.exec(`ALTER TABLE loans ADD COLUMN partner_id INTEGER`);
if (!loanCols.some(c => c.name === 'partner_movement_id')) db.exec(`ALTER TABLE loans ADD COLUMN partner_movement_id INTEGER`);

const app = express();
app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// Angka desimal ala Indonesia: "10,5" -> 10.5 (koma dibaca sebagai titik desimal).
// Number("10,5") = NaN, jadi tanpa ini input berkoma selalu ditolak validasi.
const parseDecimal = (v) => {
  if (v == null) return NaN;
  if (typeof v === 'number') return v;
  const s = String(v).trim().replace(',', '.');
  return s === '' ? NaN : Number(s);
};

const today = () => new Date().toISOString().slice(0, 10);
const monthOf = (d) => (d || today()).slice(0, 7);
const money = (n) => 'Rp' + Number(n || 0).toLocaleString('id-ID');
const esc = (v) => (v == null ? '' : String(v));
const q = (sql, ...args) => db.prepare(sql);

// ---------- helpers ----------
function syncWageTransaction(a) {
  // a: assignment row (dengan total). Paid -> ada transaksi upah; unpaid -> hapus.
  q(`DELETE FROM transactions WHERE source='upah' AND ref_id=?`).run(a.id);
  if (a.paid) {
    const emp = q(`SELECT name FROM employees WHERE id=?`).get(a.employee_id);
    const job = q(`SELECT name FROM jobs WHERE id=?`).get(a.job_id);
    q(`INSERT INTO transactions (date,type,category,description,amount,source,ref_id)
       VALUES (?,?,?,?,?,'upah',?)`).run(
      a.paid_at || today(), 'keluar', 'Upah Karyawan',
      `Upah ${emp ? emp.name : ''} — ${job ? job.name : ''}`, a.total, a.id);
  }
}

function employeeStats(id) {
  const r = q(`SELECT COALESCE(SUM(total),0) AS total,
    COALESCE(SUM(CASE WHEN paid=1 THEN total ELSE 0 END),0) AS sudah,
    COALESCE(SUM(CASE WHEN paid=0 THEN total ELSE 0 END),0) AS belum,
    COUNT(*) AS job_count FROM assignments WHERE employee_id=?`).get(id);
  const l = q(`SELECT COALESCE(SUM(amount),0) AS bon FROM loans WHERE employee_id=? AND settled=0`).get(id);
  return { total_upah: r.total, sudah_dibayar: r.sudah, belum_dibayar: r.belum, job_count: r.job_count, bon_belum_lunas: l.bon };
}

function jobStats(id) {
  const r = q(`SELECT COALESCE(SUM(total),0) AS total,
    COALESCE(SUM(CASE WHEN paid=1 THEN total ELSE 0 END),0) AS sudah,
    COALESCE(SUM(CASE WHEN paid=0 THEN total ELSE 0 END),0) AS belum,
    COUNT(*) AS n FROM assignments WHERE job_id=?`).get(id);
  const s = q(`SELECT COALESCE(SUM(pe.qty),0) AS selesai FROM progress_entries pe
    JOIN assignments a ON a.id=pe.assignment_id WHERE a.job_id=?`).get(id);
  return { total_upah: r.total, sudah_dibayar: r.sudah, belum_dibayar: r.belum, count: r.n, total_selesai: s.selesai };
}

// Progres pengerjaan per penugasan: selesai = jumlah entry progres, sisa = diambil − selesai.
function assignmentProgress(id) {
  const r = q(`SELECT COALESCE(SUM(qty),0) AS selesai FROM progress_entries WHERE assignment_id=?`).get(id);
  return r.selesai;
}
function withProgress(a) {
  const selesai = assignmentProgress(a.id);
  const sisa = Math.max(0, (a.qty || 0) - selesai);
  const persen = a.qty > 0 ? Math.min(100, Math.round(selesai / a.qty * 100)) : 0;
  return { ...a, paid: !!a.paid, selesai, sisa, persen };
}
function jobProgress(j) {
  const st = jobStats(j.id);
  const persen = j.target_quantity ? Math.min(100, Math.round(st.total_selesai / j.target_quantity * 100)) : null;
  return { ...j, ...st, persen_selesai: persen };
}

// ---------- saldo owner & partner ----------
function partnerTotals(id) {
  const r = q(`SELECT COALESCE(SUM(CASE WHEN kind='in' THEN amount ELSE 0 END),0) AS masuk,
    COALESCE(SUM(CASE WHEN kind='out' THEN amount ELSE 0 END),0) AS keluar
    FROM partner_movements WHERE partner_id=?`).get(id);
  return { total_in: r.masuk, total_out: r.keluar, balance: r.masuk - r.keluar };
}
function partnerRow(p) { return { ...p, ...partnerTotals(p.id) }; }
function partnerTypeLabel(t) { return t === 'owner' ? 'Owner' : 'Partner'; }
// Label tautan sebuah pergerakan saldo, mis. "Bon Budi · Renovasi Dapur".
function movementLinkLabel(m) {
  if (m.link_type === 'bon') return `Bon ${m.employee_name || 'karyawan'}${m.job_name ? ' · ' + m.job_name : ''}`;
  if (m.link_type === 'job') return `Pekerjaan: ${m.job_name || '-'}`;
  return '';
}
const MOVEMENT_JOIN = `SELECT pm.*, p.name AS partner_name, e.name AS employee_name, j.name AS job_name
  FROM partner_movements pm JOIN partners p ON p.id=pm.partner_id
  LEFT JOIN employees e ON e.id=pm.employee_id LEFT JOIN jobs j ON j.id=pm.job_id`;
function movementRow(m) { return { ...m, link_label: movementLinkLabel(m) }; }
// Bon yang ditautkan ke sebuah pergerakan saldo (pengurangan saldo -> bon karyawan).
// Dipanggil dari dalam transaksi; kembalikan id bon yang dibuat.
function insertLinkedLoan(mv) {
  const r = q(`INSERT INTO loans (employee_id,kind,amount,date,job_id,note,settled,partner_id,partner_movement_id)
    VALUES (?, 'bon', ?, ?, ?, ?, 0, ?, ?)`)
    .run(mv.employee_id, mv.amount, mv.date, mv.job_id || null, mv.note || '', mv.partner_id, mv.id);
  return Number(r.lastInsertRowid);
}
// Pergerakan saldo yang ditautkan ke sebuah bon (bon dibayar dari saldo partner).
// Dipanggil dari dalam transaksi; kembalikan id pergerakan yang dibuat.
function insertLinkedMovement(loan) {
  const r = q(`INSERT INTO partner_movements (partner_id,kind,amount,date,note,link_type,employee_id,job_id,linked_loan_id)
    VALUES (?,'out',?,?,?,'bon',?,?,?)`)
    .run(loan.partner_id, loan.amount, loan.date, loan.note || '', loan.employee_id, loan.job_id || null, loan.id);
  return Number(r.lastInsertRowid);
}

function monthRange(month) {
  const start = month + '-01';
  const [y, m] = month.split('-').map(Number);
  const end = new Date(y, m, 0).toISOString().slice(0, 10); // hari terakhir bulan
  return { start, end };
}

function bookkeeping(month) {
  const { start, end } = monthRange(month);
  const opening = q(`SELECT COALESCE(SUM(CASE WHEN type='masuk' THEN amount ELSE -amount END),0) AS v
    FROM transactions WHERE date < ?`).get(start).v;
  const rows = q(`SELECT * FROM transactions WHERE date BETWEEN ? AND ? ORDER BY date ASC, id ASC`).all(start, end);
  const masuk = rows.filter(r => r.type === 'masuk').reduce((s, r) => s + r.amount, 0);
  const keluar = rows.filter(r => r.type === 'keluar').reduce((s, r) => s + r.amount, 0);
  let saldo = opening;
  const kas = rows.map(r => {
    saldo += r.type === 'masuk' ? r.amount : -r.amount;
    return { ...r, saldo_berjalan: saldo };
  });
  return { month, saldo_awal: opening, masuk, keluar, saldo_akhir: opening + masuk - keluar, kas };
}

// ---------- health & summary ----------
app.get('/api/health', (req, res) => res.json({ ok: true, status: 'ok', time: new Date().toISOString() }));

app.get('/api/summary', (req, res) => {
  const month = req.query.month || monthOf(today());
  const bk = bookkeeping(month);
  const upahBelum = q(`SELECT COALESCE(SUM(total),0) AS v FROM assignments WHERE paid=0`).get().v;
  const bonBelum = q(`SELECT COALESCE(SUM(amount),0) AS v FROM loans WHERE settled=0`).get().v;
  const saldoTotal = q(`SELECT COALESCE(SUM(CASE WHEN type='masuk' THEN amount ELSE -amount END),0) AS v FROM transactions`).get().v;
  const partnerAccounts = q(`SELECT * FROM partners ORDER BY id ASC`).all().map(p => partnerRow(p));
  const partnerTotal = partnerAccounts.reduce((s, p) => s + p.balance, 0);
  res.json({
    month, saldo: saldoTotal, masuk_bulan: bk.masuk, keluar_bulan: bk.keluar,
    saldo_awal_bulan: bk.saldo_awal, saldo_akhir_bulan: bk.saldo_akhir,
    upah_belum_dibayar: upahBelum, bon_belum_lunas: bonBelum,
    partners: { total_balance: partnerTotal, accounts: partnerAccounts },
    karyawan_aktif: q(`SELECT COUNT(*) AS v FROM employees WHERE active=1`).get().v,
    pekerjaan_berjalan: q(`SELECT COUNT(*) AS v FROM jobs WHERE status='berjalan'`).get().v,
    total_karyawan: q(`SELECT COUNT(*) AS v FROM employees`).get().v,
    total_pekerjaan: q(`SELECT COUNT(*) AS v FROM jobs`).get().v,
  });
});

// ---------- employees ----------
app.get('/api/employees', (req, res) => {
  const rows = q(`SELECT * FROM employees ORDER BY active DESC, name ASC`).all();
  res.json(rows.map(e => ({ ...e, active: !!e.active, ...employeeStats(e.id) })));
});
app.post('/api/employees', (req, res) => {
  const { name, jabatan = '', phone = '', active = 1 } = req.body || {};
  if (!name || !String(name).trim()) return res.status(400).json({ error: 'Nama karyawan wajib diisi' });
  const r = q(`INSERT INTO employees (name,jabatan,phone,active) VALUES (?,?,?,?)`)
    .run(String(name).trim(), jabatan, phone, active ? 1 : 0);
  res.status(201).json(q(`SELECT * FROM employees WHERE id=?`).get(Number(r.lastInsertRowid)));
});
app.put('/api/employees/:id', (req, res) => {
  const { name, jabatan = '', phone = '', active } = req.body || {};
  const cur = q(`SELECT * FROM employees WHERE id=?`).get(req.params.id);
  if (!cur) return res.status(404).json({ error: 'Karyawan tidak ditemukan' });
  q(`UPDATE employees SET name=?, jabatan=?, phone=?, active=? WHERE id=?`).run(
    name != null ? String(name).trim() : cur.name, jabatan, phone,
    active == null ? cur.active : (active ? 1 : 0), req.params.id);
  res.json(q(`SELECT * FROM employees WHERE id=?`).get(req.params.id));
});
app.delete('/api/employees/:id', (req, res) => {
  // hapus dulu transaksi upah terkait penugasannya agar kas konsisten
  const asg = q(`SELECT id FROM assignments WHERE employee_id=?`).all(req.params.id);
  asg.forEach(a => q(`DELETE FROM transactions WHERE source='upah' AND ref_id=?`).run(a.id));
  // pergerakan saldo partner yang tertaut ke bon karyawan ini ikut terhapus
  q(`DELETE FROM partner_movements WHERE linked_loan_id IN (SELECT id FROM loans WHERE employee_id=?)`).run(req.params.id);
  q(`DELETE FROM employees WHERE id=?`).run(req.params.id);
  res.json({ ok: true });
});

// ---------- jobs ----------
app.get('/api/jobs', (req, res) => {
  const rows = q(`SELECT * FROM jobs ORDER BY date DESC, id DESC`).all();
  res.json(rows.map(j => jobProgress(j)));
});
const parseTarget = (v, fallback = null) => {
  if (v == null || v === '') return null; // kosong = tanpa target (boleh dikosongkan)
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};
app.post('/api/jobs', (req, res) => {
  const { name, client = '', description = '', date = today(), status = 'berjalan', target_quantity = null } = req.body || {};
  if (!name || !String(name).trim()) return res.status(400).json({ error: 'Nama pekerjaan wajib diisi' });
  const r = q(`INSERT INTO jobs (name,client,description,date,status,target_quantity) VALUES (?,?,?,?,?,?)`)
    .run(String(name).trim(), client, description, date, status, parseTarget(target_quantity));
  res.status(201).json(q(`SELECT * FROM jobs WHERE id=?`).get(Number(r.lastInsertRowid)));
});
app.put('/api/jobs/:id', (req, res) => {
  const cur = q(`SELECT * FROM jobs WHERE id=?`).get(req.params.id);
  if (!cur) return res.status(404).json({ error: 'Pekerjaan tidak ditemukan' });
  const b = req.body || {};
  q(`UPDATE jobs SET name=?, client=?, description=?, date=?, status=?, target_quantity=? WHERE id=?`).run(
    b.name != null ? String(b.name).trim() : cur.name,
    b.client != null ? b.client : cur.client,
    b.description != null ? b.description : cur.description,
    b.date || cur.date, b.status || cur.status,
    b.target_quantity !== undefined ? parseTarget(b.target_quantity, cur.target_quantity) : cur.target_quantity,
    req.params.id);
  res.json(jobProgress(q(`SELECT * FROM jobs WHERE id=?`).get(req.params.id)));
});
app.delete('/api/jobs/:id', (req, res) => {
  const asg = q(`SELECT id FROM assignments WHERE job_id=?`).all(req.params.id);
  asg.forEach(a => q(`DELETE FROM transactions WHERE source='upah' AND ref_id=?`).run(a.id));
  q(`DELETE FROM jobs WHERE id=?`).run(req.params.id);
  res.json({ ok: true });
});

// ---------- assignments ----------
app.get('/api/assignments', (req, res) => {
  let rows;
  if (req.query.job_id) rows = q(`SELECT a.*, e.name AS employee_name, j.name AS job_name
    FROM assignments a JOIN employees e ON e.id=a.employee_id JOIN jobs j ON j.id=a.job_id
    WHERE a.job_id=? ORDER BY a.id ASC`).all(req.query.job_id);
  else if (req.query.employee_id) rows = q(`SELECT a.*, e.name AS employee_name, j.name AS job_name
    FROM assignments a JOIN employees e ON e.id=a.employee_id JOIN jobs j ON j.id=a.job_id
    WHERE a.employee_id=? ORDER BY a.id ASC`).all(req.query.employee_id);
  else rows = q(`SELECT a.*, e.name AS employee_name, j.name AS job_name
    FROM assignments a JOIN employees e ON e.id=a.employee_id JOIN jobs j ON j.id=a.job_id
    ORDER BY a.id DESC`).all();
  res.json(rows.map(a => withProgress(a)));
});
app.post('/api/assignments', (req, res) => {
  const { job_id, employee_id, mode = 'pcs', qty = 0, rate = 0 } = req.body || {};
  if (!job_id || !employee_id) return res.status(400).json({ error: 'Pekerjaan dan karyawan wajib dipilih' });
  const total = Math.round(Number(qty || 0) * Number(rate || 0));
  const r = q(`INSERT INTO assignments (job_id,employee_id,mode,qty,rate,total) VALUES (?,?,?,?,?,?)`)
    .run(job_id, employee_id, mode, Number(qty || 0), Math.round(Number(rate || 0)), total);
  res.status(201).json(q(`SELECT * FROM assignments WHERE id=?`).get(Number(r.lastInsertRowid)));
});
app.put('/api/assignments/:id', (req, res) => {
  const cur = q(`SELECT * FROM assignments WHERE id=?`).get(req.params.id);
  if (!cur) return res.status(404).json({ error: 'Penugasan tidak ditemukan' });
  const b = req.body || {};
  const mode = b.mode || cur.mode;
  const qty = b.qty != null ? Number(b.qty) : cur.qty;
  const rate = b.rate != null ? Math.round(Number(b.rate)) : cur.rate;
  const total = Math.round(qty * rate);
  let paid = cur.paid, paid_at = cur.paid_at;
  if (b.paid != null) {
    paid = b.paid ? 1 : 0;
    paid_at = paid ? (b.paid_at || today()) : null;
  }
  q(`UPDATE assignments SET mode=?, qty=?, rate=?, total=?, paid=?, paid_at=? WHERE id=?`)
    .run(mode, qty, rate, total, paid, paid_at, req.params.id);
  const updated = q(`SELECT * FROM assignments WHERE id=?`).get(req.params.id);
  syncWageTransaction(updated);
  res.json({ ...updated, paid: !!updated.paid });
});
app.delete('/api/assignments/:id', (req, res) => {
  q(`DELETE FROM transactions WHERE source='upah' AND ref_id=?`).run(req.params.id);
  q(`DELETE FROM assignments WHERE id=?`).run(req.params.id);
  res.json({ ok: true });
});

// ---------- progres harian per penugasan ----------
app.get('/api/assignments/:id/progress', (req, res) => {
  const a = q(`SELECT * FROM assignments WHERE id=?`).get(req.params.id);
  if (!a) return res.status(404).json({ error: 'Penugasan tidak ditemukan' });
  const entries = q(`SELECT * FROM progress_entries WHERE assignment_id=? ORDER BY date DESC, id DESC`).all(req.params.id);
  const wp = withProgress(a);
  res.json({ assignment_id: a.id, selesai: wp.selesai, sisa: wp.sisa, persen: wp.persen, entries });
});
app.post('/api/assignments/:id/progress', (req, res) => {
  const a = q(`SELECT * FROM assignments WHERE id=?`).get(req.params.id);
  if (!a) return res.status(404).json({ error: 'Penugasan tidak ditemukan' });
  const { date = today(), qty = 0 } = req.body || {};
  const n = parseDecimal(qty);
  if (!Number.isFinite(n) || n <= 0) return res.status(400).json({ error: 'Jumlah selesai harus lebih dari 0 (boleh pakai koma, contoh: 10,5)' });
  const r = q(`INSERT INTO progress_entries (assignment_id,date,qty) VALUES (?,?,?)`)
    .run(req.params.id, date, n);
  res.status(201).json(q(`SELECT * FROM progress_entries WHERE id=?`).get(Number(r.lastInsertRowid)));
});
app.delete('/api/progress/:id', (req, res) => {
  q(`DELETE FROM progress_entries WHERE id=?`).run(req.params.id);
  res.json({ ok: true });
});

// ---------- loans (bon & utang) ----------
app.get('/api/loans', (req, res) => {
  const f = req.query.filter || 'semua';
  let where = '1=1';
  if (f === 'belum') where = 'l.settled=0';
  if (f === 'bon') where = "l.kind='bon'";
  if (f === 'utang') where = "l.kind='utang'";
  const rows = q(`SELECT l.*, e.name AS employee_name, j.name AS job_name
    FROM loans l JOIN employees e ON e.id=l.employee_id LEFT JOIN jobs j ON j.id=l.job_id
    WHERE ${where} ORDER BY l.settled ASC, l.date DESC, l.id DESC`).all();
  const totalBelum = q(`SELECT COALESCE(SUM(amount),0) AS v FROM loans WHERE settled=0`).get().v;
  const bonBelum = q(`SELECT COALESCE(SUM(amount),0) AS v FROM loans WHERE settled=0 AND kind='bon'`).get().v;
  const utangBelum = q(`SELECT COALESCE(SUM(amount),0) AS v FROM loans WHERE settled=0 AND kind='utang'`).get().v;
  res.json({ rows: rows.map(l => ({ ...l, settled: !!l.settled })), total_belum_lunas: totalBelum, bon_belum: bonBelum, utang_belum: utangBelum });
});
app.post('/api/loans', (req, res) => {
  const { employee_id, kind = 'bon', amount = 0, date = today(), job_id = null, note = '', partner_id = null } = req.body || {};
  if (!employee_id) return res.status(400).json({ error: 'Karyawan wajib dipilih' });
  if (!['bon', 'utang'].includes(kind)) return res.status(400).json({ error: 'Jenis harus bon/utang' });
  if (!amount || Number(amount) <= 0) return res.status(400).json({ error: 'Jumlah harus lebih dari 0' });
  if (job_id != null && !q(`SELECT id FROM jobs WHERE id=?`).get(job_id)) return res.status(400).json({ error: 'Pekerjaan terkait tidak ditemukan' });
  let partner = null;
  if (partner_id != null) {
    partner = q(`SELECT * FROM partners WHERE id=?`).get(partner_id);
    if (!partner) return res.status(400).json({ error: 'Akun partner tidak ditemukan' });
    if (kind !== 'bon') return res.status(400).json({ error: 'Saldo partner hanya bisa dipakai untuk bon' });
  }
  try {
    db.exec('BEGIN IMMEDIATE');
    const r = q(`INSERT INTO loans (employee_id,kind,amount,date,job_id,note,partner_id) VALUES (?,?,?,?,?,?,?)`)
      .run(employee_id, kind, Math.round(Number(amount)), date, job_id || null, note, partner ? partner.id : null);
    const loanId = Number(r.lastInsertRowid);
    if (partner) {
      // Bon dibayar dari saldo partner -> kurangi saldo akun itu (pergerakan tertaut).
      const mvId = insertLinkedMovement({ id: loanId, partner_id: partner.id, amount: Math.round(Number(amount)), date, note, employee_id, job_id: job_id || null });
      q(`UPDATE loans SET partner_movement_id=? WHERE id=?`).run(mvId, loanId);
    }
    db.exec('COMMIT');
    res.status(201).json(q(`SELECT * FROM loans WHERE id=?`).get(loanId));
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* abaikan */ }
    console.error(e);
    res.status(500).json({ error: 'Gagal menyimpan catatan: ' + e.message });
  }
});
app.put('/api/loans/:id', (req, res) => {
  const cur = q(`SELECT * FROM loans WHERE id=?`).get(req.params.id);
  if (!cur) return res.status(404).json({ error: 'Catatan tidak ditemukan' });
  const b = req.body || {};
  const settled = b.settled != null ? (b.settled ? 1 : 0) : cur.settled;
  const amount = b.amount != null ? Math.round(parseDecimal(b.amount)) : cur.amount;
  if (!Number.isFinite(amount) || amount <= 0) return res.status(400).json({ error: 'Jumlah harus lebih dari 0' });
  const date = b.date || cur.date;
  const note = b.note != null ? b.note : cur.note;
  const job_id = b.job_id !== undefined ? (b.job_id || null) : cur.job_id;
  const employee_id = b.employee_id != null ? b.employee_id : cur.employee_id;
  const kind = b.kind || cur.kind;
  if (!['bon', 'utang'].includes(kind)) return res.status(400).json({ error: 'Jenis harus bon/utang' });
  if (!q(`SELECT id FROM employees WHERE id=?`).get(employee_id)) return res.status(400).json({ error: 'Karyawan tidak ditemukan' });
  if (job_id != null && !q(`SELECT id FROM jobs WHERE id=?`).get(job_id)) return res.status(400).json({ error: 'Pekerjaan terkait tidak ditemukan' });
  const partner_id = b.partner_id !== undefined ? (b.partner_id || null) : cur.partner_id;
  if (partner_id != null) {
    if (!q(`SELECT id FROM partners WHERE id=?`).get(partner_id)) return res.status(400).json({ error: 'Akun partner tidak ditemukan' });
    if (kind !== 'bon') return res.status(400).json({ error: 'Saldo partner hanya bisa dipakai untuk bon' });
  }
  // Pergerakan saldo yang tertaut ke bon ini (kalau ada).
  const linked = cur.partner_movement_id
    ? q(`SELECT * FROM partner_movements WHERE id=?`).get(cur.partner_movement_id)
    : q(`SELECT * FROM partner_movements WHERE linked_loan_id=?`).get(cur.id);
  try {
    db.exec('BEGIN IMMEDIATE');
    let newMvId = cur.partner_movement_id;
    if (linked && (!partner_id || kind !== 'bon')) {
      // Bon tidak lagi dibayar dari saldo partner -> hapus pergerakan tertautnya.
      q(`DELETE FROM partner_movements WHERE id=?`).run(linked.id);
      newMvId = null;
    } else if (linked && partner_id && kind === 'bon') {
      // Bon tetap dari saldo partner -> pergerakan ikut berubah (jumlah/tanggal/keterangan/akun).
      q(`UPDATE partner_movements SET partner_id=?, amount=?, date=?, note=?, employee_id=?, job_id=? WHERE id=?`)
        .run(partner_id, amount, date, note, employee_id, job_id, linked.id);
    } else if (!linked && partner_id && kind === 'bon') {
      // Bon baru ditautkan ke saldo partner -> buat pergerakan pengurang saldo.
      newMvId = insertLinkedMovement({ id: cur.id, partner_id, amount, date, note, employee_id, job_id });
    }
    q(`UPDATE loans SET employee_id=?, kind=?, amount=?, date=?, job_id=?, note=?, settled=?, settled_at=?, partner_id=?, partner_movement_id=? WHERE id=?`)
      .run(employee_id, kind, amount, date, job_id, note, settled, settled ? (b.settled_at || today()) : null, partner_id, newMvId, req.params.id);
    db.exec('COMMIT');
    res.json({ ...q(`SELECT * FROM loans WHERE id=?`).get(req.params.id), settled: !!settled });
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* abaikan */ }
    console.error(e);
    res.status(500).json({ error: 'Gagal memperbarui catatan: ' + e.message });
  }
});
app.delete('/api/loans/:id', (req, res) => {
  const cur = q(`SELECT * FROM loans WHERE id=?`).get(req.params.id);
  if (!cur) return res.status(404).json({ error: 'Catatan tidak ditemukan' });
  try {
    db.exec('BEGIN IMMEDIATE');
    // Bon yang dibayar dari saldo partner -> pergerakan tertautnya ikut terhapus.
    q(`DELETE FROM partner_movements WHERE linked_loan_id=?`).run(req.params.id);
    if (cur.partner_movement_id) q(`DELETE FROM partner_movements WHERE id=?`).run(cur.partner_movement_id);
    q(`DELETE FROM loans WHERE id=?`).run(req.params.id);
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* abaikan */ }
    return res.status(500).json({ error: 'Gagal menghapus catatan: ' + e.message });
  }
  res.json({ ok: true });
});

// ---------- partners (saldo owner & partner) ----------
app.get('/api/partners', (req, res) => {
  res.json(q(`SELECT * FROM partners ORDER BY id ASC`).all().map(p => partnerRow(p)));
});
app.post('/api/partners', (req, res) => {
  const { name, type = 'partner' } = req.body || {};
  if (!name || !String(name).trim()) return res.status(400).json({ error: 'Nama akun wajib diisi' });
  if (!['owner', 'partner'].includes(type)) return res.status(400).json({ error: 'Tipe harus owner/partner' });
  const r = q(`INSERT INTO partners (name,type) VALUES (?,?)`).run(String(name).trim(), type);
  res.status(201).json(partnerRow(q(`SELECT * FROM partners WHERE id=?`).get(Number(r.lastInsertRowid))));
});
app.put('/api/partners/:id', (req, res) => {
  const cur = q(`SELECT * FROM partners WHERE id=?`).get(req.params.id);
  if (!cur) return res.status(404).json({ error: 'Akun tidak ditemukan' });
  const b = req.body || {};
  const name = b.name != null ? String(b.name).trim() : cur.name;
  if (!name) return res.status(400).json({ error: 'Nama akun wajib diisi' });
  const type = b.type || cur.type;
  if (!['owner', 'partner'].includes(type)) return res.status(400).json({ error: 'Tipe harus owner/partner' });
  q(`UPDATE partners SET name=?, type=? WHERE id=?`).run(name, type, req.params.id);
  res.json(partnerRow(q(`SELECT * FROM partners WHERE id=?`).get(req.params.id)));
});
app.delete('/api/partners/:id', (req, res) => {
  const cur = q(`SELECT * FROM partners WHERE id=?`).get(req.params.id);
  if (!cur) return res.status(404).json({ error: 'Akun tidak ditemukan' });
  try {
    db.exec('BEGIN IMMEDIATE');
    // Bon yang dibayar dari akun ini ikut terhapus bersama pergerakannya.
    q(`DELETE FROM loans WHERE partner_id=?`).run(req.params.id);
    q(`DELETE FROM loans WHERE partner_movement_id IN (SELECT id FROM partner_movements WHERE partner_id=?)`).run(req.params.id);
    q(`DELETE FROM partners WHERE id=?`).run(req.params.id); // pergerakan ikut terhapus (ON DELETE CASCADE)
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* abaikan */ }
    return res.status(500).json({ error: 'Gagal menghapus akun: ' + e.message });
  }
  res.json({ ok: true });
});
app.get('/api/partners/:id/movements', (req, res) => {
  const p = q(`SELECT * FROM partners WHERE id=?`).get(req.params.id);
  if (!p) return res.status(404).json({ error: 'Akun tidak ditemukan' });
  const rows = q(`${MOVEMENT_JOIN} WHERE pm.partner_id=? ORDER BY pm.date DESC, pm.id DESC`).all(req.params.id);
  res.json(rows.map(m => movementRow(m)));
});
app.get('/api/partner-movements', (req, res) => {
  const rows = q(`${MOVEMENT_JOIN} ORDER BY pm.date DESC, pm.id DESC`).all();
  res.json(rows.map(m => movementRow(m)));
});
function validateMovementLink(b, cur) {
  // b: body mentah, cur: baris lama (null saat buat baru). Kembalikan nilai ternormalisasi atau lempar Error.
  const kind = b.kind || (cur && cur.kind) || 'in';
  if (!['in', 'out'].includes(kind)) throw new Error('Jenis pergerakan harus tambah/kurangi saldo');
  const amount = b.amount != null ? Math.round(parseDecimal(b.amount)) : (cur ? cur.amount : NaN);
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('Jumlah harus lebih dari 0 (boleh pakai koma, contoh: 10,5)');
  const link_type = b.link_type !== undefined ? (b.link_type || null) : (cur ? cur.link_type : null);
  if (link_type != null && !['bon', 'job'].includes(link_type)) throw new Error('Tautan tidak dikenal');
  const employee_id = b.employee_id !== undefined ? (b.employee_id || null) : (cur ? cur.employee_id : null);
  const job_id = b.job_id !== undefined ? (b.job_id || null) : (cur ? cur.job_id : null);
  const date = b.date || (cur ? cur.date : today());
  const note = b.note != null ? b.note : (cur ? cur.note : '');
  if (link_type === 'bon') {
    if (kind !== 'out') throw new Error('Bon hanya bisa dicatat sebagai pengurangan saldo');
    if (!employee_id) throw new Error('Bon wajib memilih karyawan');
    if (!q(`SELECT id FROM employees WHERE id=?`).get(employee_id)) throw new Error('Karyawan tidak ditemukan');
  }
  if (link_type === 'job' && !job_id) throw new Error('Tautan pekerjaan wajib memilih pekerjaan');
  if (job_id != null && !q(`SELECT id FROM jobs WHERE id=?`).get(job_id)) throw new Error('Pekerjaan tidak ditemukan');
  if (employee_id != null && !q(`SELECT id FROM employees WHERE id=?`).get(employee_id)) throw new Error('Karyawan tidak ditemukan');
  return { kind, amount, date, note, link_type, employee_id, job_id };
}
app.post('/api/partners/:id/movements', (req, res) => {
  const p = q(`SELECT * FROM partners WHERE id=?`).get(req.params.id);
  if (!p) return res.status(404).json({ error: 'Akun tidak ditemukan' });
  let v;
  try { v = validateMovementLink(req.body || {}, null); }
  catch (e) { return res.status(400).json({ error: e.message }); }
  try {
    db.exec('BEGIN IMMEDIATE');
    const r = q(`INSERT INTO partner_movements (partner_id,kind,amount,date,note,link_type,employee_id,job_id)
      VALUES (?,?,?,?,?,?,?,?)`).run(p.id, v.kind, v.amount, v.date, v.note, v.link_type, v.employee_id, v.job_id);
    const mvId = Number(r.lastInsertRowid);
    if (v.link_type === 'bon' && v.kind === 'out' && v.employee_id) {
      // Pengurangan saldo yang ditautkan ke bon -> bon otomatis tercatat untuk karyawan itu.
      const loanId = insertLinkedLoan({ id: mvId, partner_id: p.id, amount: v.amount, date: v.date, note: v.note, employee_id: v.employee_id, job_id: v.job_id });
      q(`UPDATE partner_movements SET linked_loan_id=? WHERE id=?`).run(loanId, mvId);
    }
    db.exec('COMMIT');
    const row = q(`${MOVEMENT_JOIN} WHERE pm.id=?`).get(mvId);
    res.status(201).json(movementRow(row));
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* abaikan */ }
    console.error(e);
    res.status(500).json({ error: 'Gagal mencatat pergerakan: ' + e.message });
  }
});
app.put('/api/partner-movements/:id', (req, res) => {
  const cur = q(`SELECT * FROM partner_movements WHERE id=?`).get(req.params.id);
  if (!cur) return res.status(404).json({ error: 'Pergerakan tidak ditemukan' });
  let v;
  try { v = validateMovementLink(req.body || {}, cur); }
  catch (e) { return res.status(400).json({ error: e.message }); }
  try {
    db.exec('BEGIN IMMEDIATE');
    q(`UPDATE partner_movements SET kind=?, amount=?, date=?, note=?, link_type=?, employee_id=?, job_id=? WHERE id=?`)
      .run(v.kind, v.amount, v.date, v.note, v.link_type, v.employee_id, v.job_id, req.params.id);
    const hadLoan = cur.linked_loan_id;
    const wantsLoan = v.link_type === 'bon' && v.kind === 'out' && v.employee_id;
    if (hadLoan && wantsLoan) {
      // Bon tertaut ikut berubah (jumlah/tanggal/keterangan/karyawan/pekerjaan).
      q(`UPDATE loans SET employee_id=?, amount=?, date=?, job_id=?, note=? WHERE id=?`)
        .run(v.employee_id, v.amount, v.date, v.job_id, v.note, hadLoan);
    } else if (hadLoan && !wantsLoan) {
      // Tautan bon dilepas (atau jenis berubah) -> bon otomatis ikut terhapus.
      q(`DELETE FROM loans WHERE id=?`).run(hadLoan);
      q(`UPDATE partner_movements SET linked_loan_id=NULL WHERE id=?`).run(req.params.id);
    } else if (!hadLoan && wantsLoan) {
      const loanId = insertLinkedLoan({ id: Number(req.params.id), partner_id: cur.partner_id, amount: v.amount, date: v.date, note: v.note, employee_id: v.employee_id, job_id: v.job_id });
      q(`UPDATE partner_movements SET linked_loan_id=? WHERE id=?`).run(loanId, req.params.id);
    }
    db.exec('COMMIT');
    const row = q(`${MOVEMENT_JOIN} WHERE pm.id=?`).get(req.params.id);
    res.json(movementRow(row));
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* abaikan */ }
    console.error(e);
    res.status(500).json({ error: 'Gagal memperbarui pergerakan: ' + e.message });
  }
});
app.delete('/api/partner-movements/:id', (req, res) => {
  const cur = q(`SELECT * FROM partner_movements WHERE id=?`).get(req.params.id);
  if (!cur) return res.status(404).json({ error: 'Pergerakan tidak ditemukan' });
  try {
    db.exec('BEGIN IMMEDIATE');
    if (cur.linked_loan_id) q(`DELETE FROM loans WHERE id=?`).run(cur.linked_loan_id);
    q(`DELETE FROM partner_movements WHERE id=?`).run(req.params.id);
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* abaikan */ }
    return res.status(500).json({ error: 'Gagal menghapus pergerakan: ' + e.message });
  }
  res.json({ ok: true });
});

// ---------- transactions / buku kas ----------
app.get('/api/transactions', (req, res) => {
  const month = req.query.month || monthOf(today());
  const bk = bookkeeping(month);
  res.json(bk);
});
app.post('/api/transactions', (req, res) => {
  const { date = today(), type, category = '', description = '', amount = 0 } = req.body || {};
  if (!['masuk', 'keluar'].includes(type)) return res.status(400).json({ error: 'Tipe harus masuk/keluar' });
  if (!description || !String(description).trim()) return res.status(400).json({ error: 'Keterangan wajib diisi' });
  if (!amount || Number(amount) <= 0) return res.status(400).json({ error: 'Jumlah harus lebih dari 0' });
  const r = q(`INSERT INTO transactions (date,type,category,description,amount,source) VALUES (?,?,?,?,?,'manual')`)
    .run(date, type, category, String(description).trim(), Math.round(Number(amount)));
  res.status(201).json(q(`SELECT * FROM transactions WHERE id=?`).get(Number(r.lastInsertRowid)));
});
app.delete('/api/transactions/:id', (req, res) => {
  const cur = q(`SELECT * FROM transactions WHERE id=?`).get(req.params.id);
  if (!cur) return res.status(404).json({ error: 'Transaksi tidak ditemukan' });
  if (cur.source === 'upah') return res.status(400).json({ error: 'Upah otomatis — ubah status lunas pada penugasan, bukan di sini' });
  q(`DELETE FROM transactions WHERE id=?`).run(req.params.id);
  res.json({ ok: true });
});

app.get('/api/bookkeeping', (req, res) => {
  const month = req.query.month || monthOf(today());
  const bk = bookkeeping(month);
  const wages = q(`SELECT a.*, e.name AS employee_name, j.name AS job_name, j.target_quantity AS job_target
    FROM assignments a JOIN employees e ON e.id=a.employee_id JOIN jobs j ON j.id=a.job_id
    ORDER BY a.id ASC`).all().map(a => withProgress(a));
  const loans = q(`SELECT l.*, e.name AS employee_name, j.name AS job_name
    FROM loans l JOIN employees e ON e.id=l.employee_id LEFT JOIN jobs j ON j.id=l.job_id
    ORDER BY l.date ASC, l.id ASC`).all().map(l => ({ ...l, settled: !!l.settled }));
  const totalUpah = wages.reduce((s, a) => s + a.total, 0);
  const upahLunas = wages.filter(a => a.paid).reduce((s, a) => s + a.total, 0);
  const partners = q(`SELECT * FROM partners ORDER BY id ASC`).all().map(p => partnerRow(p));
  const partnerMovements = q(`${MOVEMENT_JOIN} ORDER BY pm.date ASC, pm.id ASC`).all().map(m => movementRow(m));
  res.json({ ...bk, wages, loans, total_upah: totalUpah, upah_lunas: upahLunas, upah_belum: totalUpah - upahLunas, partners, partner_movements: partnerMovements });
});

// ---------- database: ekspor / impor / bersihkan (JSON, database penuh) ----------
// Format cadangan (sama persis dengan versi statis di docs/, supaya file bisa
// dipulihkan di keduanya):
// { app: 'keuangan', version: 1, exported_at: <ISO>,
//   employees: [...], jobs: [...], assignments: [...],
//   progress_entries: [...], loans: [...], transactions: [...],
//   partners: [...], partner_movements: [...] }
// Semua baris membawa ID aslinya agar hubungan antar data (penugasan -> upah,
// progres -> penugasan, bon <-> saldo partner) tetap utuh setelah impor.
// Cadangan lama tanpa "partners"/"partner_movements" tetap diterima (dianggap kosong).
function validateDatabaseBackup(d) {
  if (!d || typeof d !== 'object' || Array.isArray(d)) throw new Error('File cadangan tidak valid: bukan objek JSON');
  const need = ['employees', 'jobs', 'assignments', 'loans', 'transactions'];
  for (const k of need) if (!Array.isArray(d[k])) throw new Error(`File cadangan tidak valid: "${k}" harus berupa daftar`);
  const progress = d.progress_entries !== undefined ? d.progress_entries : (d.progress !== undefined ? d.progress : []);
  if (!Array.isArray(progress)) throw new Error('File cadangan tidak valid: "progress_entries" harus berupa daftar');
  const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
  const isId = (v) => isNum(v) && Number.isInteger(v) && v > 0;
  const ids = (rows, label) => {
    const s = new Set();
    rows.forEach((r, i) => {
      if (!r || typeof r !== 'object') throw new Error(`${label}[${i}] bukan objek`);
      if (!isId(r.id)) throw new Error(`${label}[${i}] tidak punya id yang valid`);
      if (s.has(r.id)) throw new Error(`${label} punya id duplikat: ${r.id}`);
      s.add(r.id);
    });
    return s;
  };
  const empIds = ids(d.employees, 'employees');
  const jobIds = ids(d.jobs, 'jobs');
  const asgIds = ids(d.assignments, 'assignments');
  ids(progress, 'progress_entries');
  const loanIds = ids(d.loans, 'loans');
  ids(d.transactions, 'transactions');
  // Saldo owner/partner: opsional, supaya cadangan lama tetap bisa diimpor.
  const partners = Array.isArray(d.partners) ? d.partners : [];
  const partnerMovements = Array.isArray(d.partner_movements) ? d.partner_movements : [];
  const partnerIds = ids(partners, 'partners');
  const pmIds = ids(partnerMovements, 'partner_movements');
  d.employees.forEach((e, i) => { if (!e.name || !String(e.name).trim()) throw new Error(`employees[${i}] tidak punya nama`); });
  d.jobs.forEach((j, i) => {
    if (!j.name || !String(j.name).trim()) throw new Error(`jobs[${i}] tidak punya nama`);
    if (j.status != null && !['berjalan', 'selesai'].includes(j.status)) throw new Error(`jobs[${i}] status tidak dikenal: ${j.status}`);
  });
  d.assignments.forEach((a, i) => {
    if (!jobIds.has(a.job_id)) throw new Error(`assignments[${i}] merujuk pekerjaan yang tidak ada (job_id ${a.job_id})`);
    if (!empIds.has(a.employee_id)) throw new Error(`assignments[${i}] merujuk karyawan yang tidak ada (employee_id ${a.employee_id})`);
    if (!['pcs', 'hari', 'jam', 'unit'].includes(a.mode)) throw new Error(`assignments[${i}] mode tidak dikenal: ${a.mode}`);
    if (!isNum(a.qty) || a.qty < 0 || !isNum(a.rate) || a.rate < 0) throw new Error(`assignments[${i}] jumlah/tarif tidak valid`);
  });
  progress.forEach((p, i) => {
    if (!asgIds.has(p.assignment_id)) throw new Error(`progress_entries[${i}] merujuk penugasan yang tidak ada (assignment_id ${p.assignment_id})`);
    if (!isNum(p.qty) || p.qty <= 0) throw new Error(`progress_entries[${i}] jumlah selesai tidak valid`);
  });
  d.loans.forEach((l, i) => {
    if (!empIds.has(l.employee_id)) throw new Error(`loans[${i}] merujuk karyawan yang tidak ada (employee_id ${l.employee_id})`);
    if (l.job_id != null && !jobIds.has(l.job_id)) throw new Error(`loans[${i}] merujuk pekerjaan yang tidak ada (job_id ${l.job_id})`);
    if (!['bon', 'utang'].includes(l.kind)) throw new Error(`loans[${i}] jenis tidak dikenal: ${l.kind}`);
    if (!isNum(l.amount) || l.amount <= 0) throw new Error(`loans[${i}] jumlah tidak valid`);
    if (l.partner_id != null && !partnerIds.has(l.partner_id)) throw new Error(`loans[${i}] merujuk akun partner yang tidak ada (partner_id ${l.partner_id})`);
    if (l.partner_movement_id != null && !pmIds.has(l.partner_movement_id)) throw new Error(`loans[${i}] merujuk pergerakan saldo yang tidak ada (partner_movement_id ${l.partner_movement_id})`);
  });
  partners.forEach((p, i) => {
    if (!p.name || !String(p.name).trim()) throw new Error(`partners[${i}] tidak punya nama`);
    if (p.type != null && !['owner', 'partner'].includes(p.type)) throw new Error(`partners[${i}] tipe tidak dikenal: ${p.type}`);
  });
  partnerMovements.forEach((m, i) => {
    if (!partnerIds.has(m.partner_id)) throw new Error(`partner_movements[${i}] merujuk akun partner yang tidak ada (partner_id ${m.partner_id})`);
    if (!['in', 'out'].includes(m.kind)) throw new Error(`partner_movements[${i}] jenis tidak dikenal: ${m.kind}`);
    if (!isNum(m.amount) || m.amount <= 0) throw new Error(`partner_movements[${i}] jumlah tidak valid`);
    if (m.link_type != null && !['bon', 'job'].includes(m.link_type)) throw new Error(`partner_movements[${i}] tautan tidak dikenal: ${m.link_type}`);
    if (m.employee_id != null && !empIds.has(m.employee_id)) throw new Error(`partner_movements[${i}] merujuk karyawan yang tidak ada (employee_id ${m.employee_id})`);
    if (m.job_id != null && !jobIds.has(m.job_id)) throw new Error(`partner_movements[${i}] merujuk pekerjaan yang tidak ada (job_id ${m.job_id})`);
    if (m.linked_loan_id != null && !loanIds.has(m.linked_loan_id)) throw new Error(`partner_movements[${i}] merujuk bon yang tidak ada (linked_loan_id ${m.linked_loan_id})`);
  });
  d.transactions.forEach((t, i) => {
    if (!['masuk', 'keluar'].includes(t.type)) throw new Error(`transactions[${i}] tipe tidak dikenal: ${t.type}`);
    if (!isNum(t.amount) || t.amount < 0) throw new Error(`transactions[${i}] jumlah tidak valid`);
    if (t.source === 'upah' && t.ref_id != null && !asgIds.has(t.ref_id)) throw new Error(`transactions[${i}] merujuk penugasan yang tidak ada (ref_id ${t.ref_id})`);
  });
  // Normalisasi: hanya kolom yang dikenal, sisanya diabaikan.
  const pick = (r, cols) => { const o = {}; cols.forEach(c => { o[c] = r[c] === undefined ? null : r[c]; }); return o; };
  return {
    employees: d.employees.map(e => pick(e, ['id', 'name', 'jabatan', 'phone', 'active', 'created_at'])),
    jobs: d.jobs.map(j => pick(j, ['id', 'name', 'client', 'description', 'date', 'status', 'target_quantity', 'created_at'])),
    assignments: d.assignments.map(a => pick(a, ['id', 'job_id', 'employee_id', 'mode', 'qty', 'rate', 'total', 'paid', 'paid_at', 'created_at'])),
    progress_entries: progress.map(p => pick(p, ['id', 'assignment_id', 'date', 'qty', 'created_at'])),
    loans: d.loans.map(l => pick(l, ['id', 'employee_id', 'kind', 'amount', 'date', 'job_id', 'note', 'settled', 'settled_at', 'partner_id', 'partner_movement_id', 'created_at'])),
    transactions: d.transactions.map(t => pick(t, ['id', 'date', 'type', 'category', 'description', 'amount', 'source', 'ref_id', 'created_at'])),
    partners: partners.map(p => pick(p, ['id', 'name', 'type', 'created_at'])),
    partner_movements: partnerMovements.map(m => pick(m, ['id', 'partner_id', 'kind', 'amount', 'date', 'note', 'link_type', 'employee_id', 'job_id', 'linked_loan_id', 'created_at'])),
  };
}
function dumpDatabase() {
  const all = (t) => q(`SELECT * FROM ${t} ORDER BY id ASC`).all();
  return {
    app: 'keuangan', version: 1, exported_at: new Date().toISOString(),
    employees: all('employees'), jobs: all('jobs'), assignments: all('assignments'),
    progress_entries: all('progress_entries'), loans: all('loans'), transactions: all('transactions'),
    partners: all('partners'), partner_movements: all('partner_movements'),
  };
}
app.get('/api/database/export', (req, res) => {
  const data = dumpDatabase();
  const stamp = new Date().toISOString().slice(0, 10);
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Disposition', `attachment; filename="keuangan-database-${stamp}.json"`);
  res.send(JSON.stringify(data, null, 2));
});
app.post('/api/database/import', (req, res) => {
  let data;
  try { data = validateDatabaseBackup(req.body || {}); }
  catch (e) { return res.status(400).json({ error: 'Impor ditolak: ' + e.message }); }
  // Validasi sudah lolos semua — baru sekarang ganti isi database, dalam satu transaksi.
  try {
    db.exec('BEGIN IMMEDIATE');
    db.exec(`DELETE FROM progress_entries; DELETE FROM transactions; DELETE FROM partner_movements;
      DELETE FROM partners; DELETE FROM loans;
      DELETE FROM assignments; DELETE FROM jobs; DELETE FROM employees;`);
    const ins = (table, cols, rows) => {
      const st = q(`INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`);
      rows.forEach(r => st.run(...cols.map(c => r[c] === undefined ? null : r[c])));
    };
    ins('employees', ['id', 'name', 'jabatan', 'phone', 'active', 'created_at'], data.employees);
    ins('jobs', ['id', 'name', 'client', 'description', 'date', 'status', 'target_quantity', 'created_at'], data.jobs);
    ins('assignments', ['id', 'job_id', 'employee_id', 'mode', 'qty', 'rate', 'total', 'paid', 'paid_at', 'created_at'], data.assignments);
    ins('progress_entries', ['id', 'assignment_id', 'date', 'qty', 'created_at'], data.progress_entries);
    ins('partners', ['id', 'name', 'type', 'created_at'], data.partners);
    ins('partner_movements', ['id', 'partner_id', 'kind', 'amount', 'date', 'note', 'link_type', 'employee_id', 'job_id', 'linked_loan_id', 'created_at'], data.partner_movements);
    ins('loans', ['id', 'employee_id', 'kind', 'amount', 'date', 'job_id', 'note', 'settled', 'settled_at', 'partner_id', 'partner_movement_id', 'created_at'], data.loans);
    ins('transactions', ['id', 'date', 'type', 'category', 'description', 'amount', 'source', 'ref_id', 'created_at'], data.transactions);
    // Kembalikan penomoran otomatis (AUTOINCREMENT) ke id terbesar tiap tabel.
    for (const [table, rows] of Object.entries(data)) {
      const max = rows.reduce((m, r) => Math.max(m, r.id || 0), 0);
      q(`DELETE FROM sqlite_sequence WHERE name=?`).run(table);
      q(`INSERT INTO sqlite_sequence (name, seq) VALUES (?, ?)`).run(table, max);
    }
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* abaikan */ }
    console.error(e);
    return res.status(500).json({ error: 'Impor gagal: ' + e.message });
  }
  const counts = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v.length]));
  res.json({ ok: true, counts });
});
app.post('/api/database/clear', (req, res) => {
  try {
    db.exec('BEGIN IMMEDIATE');
    db.exec(`DELETE FROM progress_entries; DELETE FROM transactions; DELETE FROM partner_movements;
      DELETE FROM partners; DELETE FROM loans;
      DELETE FROM assignments; DELETE FROM jobs; DELETE FROM employees;
      DELETE FROM sqlite_sequence;`);
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* abaikan */ }
    return res.status(500).json({ error: 'Gagal membersihkan data: ' + e.message });
  }
  res.json({ ok: true });
});

// ---------- export: Excel ----------
const GREEN = '14532D', GREEN2 = '166534', LIGHT = 'DCFCE7', STRIPE = 'F0FDF4';
function styleHeader(row) {
  row.eachCell(c => {
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF' + GREEN } };
    c.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
    c.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    c.border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };
  });
  row.height = 24;
}
function styleDataRow(row, i, moneyCols = []) {
  row.eachCell((c, col) => {
    c.border = { top: { style: 'thin', color: { argb: 'FFD1D5DB' } }, left: { style: 'thin', color: { argb: 'FFD1D5DB' } }, bottom: { style: 'thin', color: { argb: 'FFD1D5DB' } }, right: { style: 'thin', color: { argb: 'FFD1D5DB' } } };
    if (i % 2 === 0) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF' + STRIPE } };
    c.font = { size: 11 };
    if (moneyCols.includes(col)) c.numFmt = '#,##0';
  });
}
function titleBlock(ws, title, subtitle, lastCol = 'F') {
  ws.mergeCells(`A1:${lastCol}1`);
  const t = ws.getCell('A1'); t.value = title;
  t.font = { bold: true, size: 16, color: { argb: 'FF' + GREEN } };
  ws.mergeCells(`A2:${lastCol}2`);
  const s = ws.getCell('A2'); s.value = subtitle;
  s.font = { size: 11, color: { argb: 'FF6B7280' } };
  ws.getRow(1).height = 24; ws.getRow(2).height = 18;
}
function monthLabel(month) {
  const [y, m] = month.split('-');
  const names = ['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];
  return `${names[Number(m) - 1]} ${y}`;
}

app.get('/api/export/excel', async (req, res) => {
  try {
    const month = req.query.month || monthOf(today());
    const bk = bookkeeping(month);
    const wages = q(`SELECT a.*, e.name AS employee_name, j.name AS job_name, j.target_quantity AS job_target
      FROM assignments a JOIN employees e ON e.id=a.employee_id JOIN jobs j ON j.id=a.job_id ORDER BY a.id ASC`).all()
      .map(a => withProgress(a));
    const loans = q(`SELECT l.*, e.name AS employee_name, j.name AS job_name
      FROM loans l JOIN employees e ON e.id=l.employee_id LEFT JOIN jobs j ON j.id=l.job_id ORDER BY l.date ASC, l.id ASC`).all();
    const totalUpah = wages.reduce((s, a) => s + a.total, 0);
    const upahLunas = wages.filter(a => a.paid).reduce((s, a) => s + a.total, 0);
    const partners = q(`SELECT * FROM partners ORDER BY id ASC`).all().map(p => partnerRow(p));
    const partnerTotal = partners.reduce((s, p) => s + p.balance, 0);
    const pmvs = q(`${MOVEMENT_JOIN} ORDER BY pm.date ASC, pm.id ASC`).all().map(m => movementRow(m));
    const printDate = new Date().toLocaleDateString('id-ID', { day: '2-digit', month: 'long', year: 'numeric' });
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Manajemen Karyawan & Keuangan';

    // --- Ringkasan ---
    const ws = wb.addWorksheet('Ringkasan');
    ws.columns = [{ width: 32 }, { width: 24 }, { width: 24 }];
    titleBlock(ws, 'Ringkasan Keuangan', `Periode: ${monthLabel(month)}  •  Dicetak: ${printDate}`);
    const hr = ws.addRow(['Keterangan', 'Jumlah (Rp)', 'Catatan']); ws.getRow(3).height = 0; // placeholder replaced below
    ws.getRow(3).values = ['Keterangan', 'Jumlah (Rp)', 'Catatan'];
    styleHeader(ws.getRow(3));
    const sumRows = [
      ['Saldo awal bulan', bk.saldo_awal, 'Saldo sebelum periode'],
      ['Total pemasukan bulan ini', bk.masuk, 'Dari Buku Kas'],
      ['Total pengeluaran bulan ini', bk.keluar, 'Dari Buku Kas'],
      ['Saldo akhir bulan', bk.saldo_akhir, 'Saldo awal + masuk − keluar'],
      ['Total upah karyawan', totalUpah, 'Semua penugasan'],
      ['Upah sudah dibayar', upahLunas, 'Status lunas'],
      ['Upah belum dibayar', totalUpah - upahLunas, 'Status belum lunas'],
      ['Bon & utang belum lunas', loans.filter(l => !l.settled).reduce((s, l) => s + l.amount, 0), 'Bon + utang aktif'],
      ['Total saldo owner & partner', partnerTotal, 'Semua akun owner/partner'],
    ];
    sumRows.forEach((r, i) => { const row = ws.addRow(r); styleDataRow(row, i, [2]); row.getCell(2).numFmt = '#,##0'; });
    ws.views = [{ state: 'frozen', ySplit: 3 }];
    ws.autoFilter = { from: 'A3', to: 'C3' };

    // --- Buku Kas ---
    const wk = wb.addWorksheet('Buku Kas');
    wk.columns = [{ width: 14 }, { width: 34 }, { width: 18 }, { width: 18 }, { width: 18 }, { width: 18 }];
    titleBlock(wk, 'Buku Kas', `Periode: ${monthLabel(month)}  •  Dicetak: ${printDate}`);
    wk.getRow(3).values = ['Tanggal', 'Keterangan', 'Kategori', 'Masuk (Rp)', 'Keluar (Rp)', 'Saldo (Rp)'];
    styleHeader(wk.getRow(3));
    const firstData = 4;
    bk.kas.forEach((t, i) => {
      const row = wk.addRow([t.date, t.description, t.category || '-', t.type === 'masuk' ? t.amount : 0, t.type === 'keluar' ? t.amount : 0, 0]);
      styleDataRow(row, i, [4, 5, 6]);
      // Saldo berjalan via rumus: saldo sebelumnya + masuk − keluar
      const r = firstData + i;
      row.getCell(6).value = i === 0
        ? { formula: `${bk.saldo_awal}+D${r}-E${r}` }
        : { formula: `F${r - 1}+D${r}-E${r}` };
      row.getCell(1).numFmt = 'dd mmm yyyy';
    });
    const lastData = firstData + bk.kas.length - 1;
    const tot = wk.addRow(['', 'TOTAL', '', { formula: `SUM(D${firstData}:D${lastData})` }, { formula: `SUM(E${firstData}:E${lastData})` }, bk.saldo_akhir]);
    tot.eachCell(c => { c.font = { bold: true, size: 11 }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF' + LIGHT } }; c.border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'double' }, right: { style: 'thin' } }; });
    tot.getCell(4).numFmt = '#,##0'; tot.getCell(5).numFmt = '#,##0'; tot.getCell(6).numFmt = '#,##0';
    wk.views = [{ state: 'frozen', ySplit: 3 }];
    wk.autoFilter = { from: 'A3', to: 'F3' };

    // --- Upah Karyawan ---
    const wu = wb.addWorksheet('Upah Karyawan');
    wu.columns = [{ width: 22 }, { width: 26 }, { width: 12 }, { width: 10 }, { width: 16 }, { width: 18 }, { width: 14 }, { width: 12 }, { width: 16 }];
    titleBlock(wu, 'Upah Karyawan', `Periode: ${monthLabel(month)}  •  Dicetak: ${printDate}`, 'I');
    wu.getRow(3).values = ['Karyawan', 'Pekerjaan', 'Mode', 'Jumlah', 'Tarif per Satuan (Rp)', 'Total Upah (Rp)', 'Status', 'Selesai', 'Target Pekerjaan'];
    styleHeader(wu.getRow(3));
    const modeLabel = { pcs: 'per pcs', hari: 'per hari', jam: 'per jam', unit: 'borongan' };
    const uFirst = 4;
    wages.forEach((a, i) => {
      const row = wu.addRow([a.employee_name, a.job_name, modeLabel[a.mode] || a.mode, a.qty, a.rate, { formula: `D${uFirst + i}*E${uFirst + i}` }, a.paid ? 'Lunas' : 'Belum dibayar', a.selesai, a.job_target || '-']);
      styleDataRow(row, i, [5, 6]);
      const sc = row.getCell(7);
      sc.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: a.paid ? 'FFDCFCE7' : 'FFFEE2E2' } };
      sc.font = { bold: true, color: { argb: a.paid ? 'FF166534' : 'FF991B1B' }, size: 11 };
    });
    const uLast = uFirst + wages.length - 1;
    const ut = wu.addRow(['', 'TOTAL', '', '', '', { formula: `SUM(F${uFirst}:F${uLast})` }, '']);
    ut.eachCell(c => { c.font = { bold: true, size: 11 }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF' + LIGHT } }; });
    ut.getCell(6).numFmt = '#,##0';
    const ul = wu.addRow(['', 'Sudah dibayar', '', '', '', { formula: `SUMIF(G${uFirst}:G${uLast},"Lunas",F${uFirst}:F${uLast})` }, '']);
    ul.getCell(6).numFmt = '#,##0'; ul.eachCell(c => { c.font = { size: 11 }; });
    const ub = wu.addRow(['', 'Belum dibayar', '', '', '', { formula: `SUMIF(G${uFirst}:G${uLast},"Belum dibayar",F${uFirst}:F${uLast})` }, '']);
    ub.getCell(6).numFmt = '#,##0'; ub.eachCell(c => { c.font = { size: 11 }; });
    wu.views = [{ state: 'frozen', ySplit: 3 }];
    wu.autoFilter = { from: 'A3', to: 'I3' };

    // --- Bon & Utang ---
    const wl = wb.addWorksheet('Bon & Utang');
    wl.columns = [{ width: 14 }, { width: 22 }, { width: 12 }, { width: 26 }, { width: 18 }, { width: 14 }, { width: 24 }];
    titleBlock(wl, 'Bon & Utang', `Periode: ${monthLabel(month)}  •  Dicetak: ${printDate}`);
    wl.getRow(3).values = ['Tanggal', 'Karyawan', 'Jenis', 'Pekerjaan', 'Jumlah (Rp)', 'Status', 'Keterangan'];
    styleHeader(wl.getRow(3));
    const lFirst = 4;
    loans.forEach((l, i) => {
      const row = wl.addRow([l.date, l.employee_name, l.kind === 'bon' ? 'Bon' : 'Utang', l.job_name || '-', l.amount, l.settled ? 'Lunas' : 'Belum lunas', l.note || '-']);
      styleDataRow(row, i, [5]);
      const sc = row.getCell(6);
      sc.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: l.settled ? 'FFDCFCE7' : 'FFFEE2E2' } };
      sc.font = { bold: true, color: { argb: l.settled ? 'FF166534' : 'FF991B1B' }, size: 11 };
    });
    const lLast = lFirst + loans.length - 1;
    const lt = wl.addRow(['', '', '', 'TOTAL BELUM LUNAS', { formula: `SUMIF(F${lFirst}:F${lLast},"Belum lunas",E${lFirst}:E${lLast})` }, '', '']);
    lt.eachCell(c => { c.font = { bold: true, size: 11 }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF' + LIGHT } }; });
    lt.getCell(5).numFmt = '#,##0';
    wl.views = [{ state: 'frozen', ySplit: 3 }];
    wl.autoFilter = { from: 'A3', to: 'G3' };

    // --- Saldo Partner ---
    const wp = wb.addWorksheet('Saldo Partner');
    wp.columns = [{ width: 26 }, { width: 12 }, { width: 18 }, { width: 18 }, { width: 18 }];
    titleBlock(wp, 'Saldo Owner & Partner', `Dicetak: ${printDate}`);
    wp.getRow(3).values = ['Akun', 'Tipe', 'Total masuk (Rp)', 'Total keluar (Rp)', 'Saldo (Rp)'];
    styleHeader(wp.getRow(3));
    const pFirst = 4;
    partners.forEach((p, i) => {
      const row = wp.addRow([p.name, partnerTypeLabel(p.type), p.total_in, p.total_out, { formula: `C${pFirst + i}-D${pFirst + i}` }]);
      styleDataRow(row, i, [3, 4, 5]);
    });
    const pLast = pFirst + partners.length - 1;
    const pt = wp.addRow(['TOTAL', '', { formula: `SUM(C${pFirst}:C${pLast})` }, { formula: `SUM(D${pFirst}:D${pLast})` }, { formula: `SUM(E${pFirst}:E${pLast})` }]);
    pt.eachCell(c => { c.font = { bold: true, size: 11 }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF' + LIGHT } }; c.border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'double' }, right: { style: 'thin' } }; });
    pt.getCell(3).numFmt = '#,##0'; pt.getCell(4).numFmt = '#,##0'; pt.getCell(5).numFmt = '#,##0';
    const mHeadRow = pLast + 3;
    wp.mergeCells(`A${mHeadRow - 1}:F${mHeadRow - 1}`);
    const mh = wp.getCell(`A${mHeadRow - 1}`); mh.value = 'Pergerakan saldo';
    mh.font = { bold: true, size: 13, color: { argb: 'FF' + GREEN } };
    wp.getRow(mHeadRow).values = ['Tanggal', 'Akun', 'Masuk (Rp)', 'Keluar (Rp)', 'Tautan', 'Keterangan'];
    styleHeader(wp.getRow(mHeadRow));
    const mFirst = mHeadRow + 1;
    pmvs.forEach((m, i) => {
      const row = wp.addRow([m.date, m.partner_name, m.kind === 'in' ? m.amount : 0, m.kind === 'out' ? m.amount : 0, m.link_label || '-', m.note || '-']);
      styleDataRow(row, i, [3, 4]);
      row.getCell(1).numFmt = 'dd mmm yyyy';
    });
    const mLast = mFirst + pmvs.length - 1;
    const mt = wp.addRow(['', 'TOTAL', { formula: `SUM(C${mFirst}:C${mLast})` }, { formula: `SUM(D${mFirst}:D${mLast})` }, '', '']);
    mt.eachCell(c => { c.font = { bold: true, size: 11 }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF' + LIGHT } }; c.border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'double' }, right: { style: 'thin' } }; });
    mt.getCell(3).numFmt = '#,##0'; mt.getCell(4).numFmt = '#,##0';
    wp.views = [{ state: 'frozen', ySplit: 3 }];
    wp.autoFilter = { from: `A${mHeadRow}`, to: `F${mHeadRow}` };

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="pembukuan-${month}.xlsx"`);
    await wb.xlsx.write(res);
    res.end();
  } catch (e) { console.error(e); res.status(500).json({ error: 'Gagal membuat Excel: ' + e.message }); }
});

// ---------- export: PDF ----------
app.get('/api/export/pdf', (req, res) => {
  try {
    const month = req.query.month || monthOf(today());
    const bk = bookkeeping(month);
    const wages = q(`SELECT a.*, e.name AS employee_name, j.name AS job_name, j.target_quantity AS job_target
      FROM assignments a JOIN employees e ON e.id=a.employee_id JOIN jobs j ON j.id=a.job_id ORDER BY a.id ASC`).all()
      .map(a => withProgress(a));
    const loans = q(`SELECT l.*, e.name AS employee_name, j.name AS job_name
      FROM loans l JOIN employees e ON e.id=l.employee_id LEFT JOIN jobs j ON j.id=l.job_id ORDER BY l.date ASC, l.id ASC`).all();
    const totalUpah = wages.reduce((s, a) => s + a.total, 0);
    const upahLunas = wages.filter(a => a.paid).reduce((s, a) => s + a.total, 0);
    const partners = q(`SELECT * FROM partners ORDER BY id ASC`).all().map(p => partnerRow(p));
    const partnerTotal = partners.reduce((s, p) => s + p.balance, 0);
    const pmvs = q(`${MOVEMENT_JOIN} ORDER BY pm.date ASC, pm.id ASC`).all().map(m => movementRow(m));
    const printDate = new Date().toLocaleDateString('id-ID', { day: '2-digit', month: 'long', year: 'numeric' });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="pembukuan-${month}.pdf"`);
    const doc = new PDFDocument({ margin: 40, size: 'A4' });
    doc.pipe(res);
    const W = doc.page.width - 80;
    let y = 50;
    const section = (t) => { doc.fillColor('#14532D').fontSize(13).font('Helvetica-Bold').text(t, 40, y); y = doc.y + 8; };
    const line = () => { doc.strokeColor('#D1D5DB').lineWidth(0.5).moveTo(40, y).lineTo(40 + W, y).stroke(); y += 10; };
    const table = (heads, widths, rows, moneyIdx = []) => {
      const x0 = 40, rh = 20;
      doc.fillColor('#FFFFFF').fontSize(9).font('Helvetica-Bold');
      doc.fill('#14532D').rect(x0, y, W, rh).fill();
      let x = x0;
      heads.forEach((h, i) => { doc.fillColor('#FFFFFF').text(h, x + 4, y + 6, { width: widths[i] - 8 }); x += widths[i]; });
      y += rh;
      rows.forEach((r, ri) => {
        if (y > doc.page.height - 70) { doc.addPage(); y = 50; }
        if (ri % 2 === 1) doc.fill('#F0FDF4').rect(x0, y, W, rh).fill();
        doc.fillColor('#111827').font('Helvetica').fontSize(9);
        let xx = x0;
        r.forEach((c, i) => { doc.text(String(c), xx + 4, y + 6, { width: widths[i] - 8 }); xx += widths[i]; });
        y += rh;
      });
      y += 6;
    };
    const kv = (k, v) => { doc.fillColor('#374151').font('Helvetica').fontSize(10).text(k, 40, y); doc.fillColor('#111827').font('Helvetica-Bold').text(v, 240, y); y = doc.y + 6; };

    doc.fillColor('#14532D').fontSize(20).font('Helvetica-Bold').text('Pembukuan Keuangan', 40, y); y = doc.y + 4;
    doc.fillColor('#6B7280').fontSize(10).font('Helvetica').text(`Periode: ${monthLabel(month)}  •  Dicetak: ${printDate}`, 40, y); y = doc.y + 12;
    line();
    section('Ringkasan');
    kv('Saldo awal bulan', money(bk.saldo_awal));
    kv('Total pemasukan bulan ini', money(bk.masuk));
    kv('Total pengeluaran bulan ini', money(bk.keluar));
    kv('Saldo akhir bulan', money(bk.saldo_akhir));
    kv('Total upah karyawan', money(totalUpah));
    kv('Upah sudah dibayar', money(upahLunas));
    kv('Upah belum dibayar', money(totalUpah - upahLunas));
    kv('Bon & utang belum lunas', money(loans.filter(l => !l.settled).reduce((s, l) => s + l.amount, 0)));
    kv('Total saldo owner & partner', money(partnerTotal));
    y += 8; line();
    section('Buku Kas');
    table(['Tanggal', 'Keterangan', 'Masuk', 'Keluar', 'Saldo'],
      [70, W - 70 - 90 * 3, 90, 90, 90],
      bk.kas.map(t => [t.date, t.description, t.type === 'masuk' ? money(t.amount) : '-', t.type === 'keluar' ? money(t.amount) : '-', money(t.saldo_berjalan)]));
    doc.fillColor('#111827').font('Helvetica-Bold').fontSize(10).text(`Total masuk: ${money(bk.masuk)}   •   Total keluar: ${money(bk.keluar)}   •   Saldo akhir: ${money(bk.saldo_akhir)}`, 40, y); y = doc.y + 10;
    line();
    section('Upah Karyawan');
    table(['Karyawan', 'Pekerjaan', 'Hitungan', 'Progres', 'Total', 'Status'],
      [100, 110, 90, 70, 80, W - 450],
      wages.map(a => [a.employee_name, a.job_name, `${a.qty} × ${money(a.rate)}`, `${a.selesai}/${a.qty}`, money(a.total), a.paid ? 'Lunas' : 'Belum dibayar']));
    doc.fillColor('#111827').font('Helvetica-Bold').fontSize(10).text(`Total upah: ${money(totalUpah)}   •   Sudah dibayar: ${money(upahLunas)}   •   Belum dibayar: ${money(totalUpah - upahLunas)}`, 40, y); y = doc.y + 10;
    line();
    section('Bon & Utang');
    table(['Tanggal', 'Karyawan', 'Jenis', 'Jumlah', 'Status'],
      [80, 130, 70, 100, W - 380],
      loans.map(l => [l.date, l.employee_name, l.kind === 'bon' ? 'Bon' : 'Utang', money(l.amount), l.settled ? 'Lunas' : 'Belum lunas']));
    doc.fillColor('#111827').font('Helvetica-Bold').fontSize(10).text(`Total belum lunas: ${money(loans.filter(l => !l.settled).reduce((s, l) => s + l.amount, 0))}`, 40, y); y = doc.y + 10;
    line();
    section('Saldo Owner & Partner');
    table(['Akun', 'Tipe', 'Masuk', 'Keluar', 'Saldo'],
      [140, 70, 90, 90, W - 390],
      partners.map(p => [p.name, partnerTypeLabel(p.type), money(p.total_in), money(p.total_out), money(p.balance)]));
    doc.fillColor('#111827').font('Helvetica-Bold').fontSize(10).text(`Total saldo owner & partner: ${money(partnerTotal)}`, 40, y); y = doc.y + 10;
    if (pmvs.length) {
      table(['Tanggal', 'Akun', 'Jenis', 'Jumlah', 'Tautan'],
        [70, 110, 70, 90, W - 340],
        pmvs.map(m => [m.date, m.partner_name, m.kind === 'in' ? 'Tambah' : 'Kurangi', money(m.amount), m.link_label || '-']));
    }
    doc.end();
  } catch (e) { console.error(e); res.status(500).json({ error: 'Gagal membuat PDF: ' + e.message }); }
});

app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

app.listen(PORT, () => console.log(`Manajemen Karyawan & Keuangan berjalan di http://localhost:${PORT}`));
