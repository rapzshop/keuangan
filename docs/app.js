// Manajemen Karyawan & Keuangan — versi statis GitHub Pages
// Tanpa backend/server: semua data tersimpan di localStorage browser.
// Kunci data: 'keuangan-data-v1'. Tiap perangkat/browser punya data sendiri.
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const rupiah = n => 'Rp' + Number(n || 0).toLocaleString('id-ID');
const todayStr = () => new Date().toISOString().slice(0, 10);
const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let month = todayStr().slice(0, 7);
let loanFilter = 'semua';

const AVATAR_COLORS = ['#166534', '#0e7490', '#b45309', '#be185d', '#6d28d9', '#b91c1c', '#0369a1'];
const colorFor = name => AVATAR_COLORS[[...name].reduce((s, c) => s + c.charCodeAt(0), 0) % AVATAR_COLORS.length];
const initials = name => name.trim().split(/\s+/).slice(0, 2).map(w => (w[0] || '').toUpperCase()).join('');
const modeLabel = m => ({ pcs: 'per pcs', hari: 'per hari', jam: 'per jam', unit: 'borongan' }[m] || m);
const qtyLabel = m => ({ pcs: 'Ambil berapa pcs', hari: 'Berapa hari', jam: 'Berapa jam', unit: 'Berapa unit' }[m] || 'Jumlah');
const rateLabel = m => ({ pcs: 'Bayar per pcs (Rp)', hari: 'Bayar per hari (Rp)', jam: 'Bayar per jam (Rp)', unit: 'Bayar per unit (Rp)' }[m] || 'Tarif (Rp)');
const monthName = m => { const [y, mo] = m.split('-'); return ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'][Number(mo) - 1] + ' ' + y; };
const monthLabel = monthName;
// Angka desimal ala Indonesia: "10,5" -> 10.5 (Number("10,5") = NaN).
const parseDecimal = v => {
  if (v == null) return NaN;
  if (typeof v === 'number') return v;
  const s = String(v).trim().replace(',', '.');
  return s === '' ? NaN : Number(s);
};

// ================= DATA LAYER (localStorage) =================
const Store = {
  KEY: 'keuangan-data-v1',
  data: null,
  fresh() {
    return { employees: [], jobs: [], assignments: [], loans: [], transactions: [], progress: [],
      partners: [], partner_movements: [],
      seq: { employee: 1, job: 1, assignment: 1, loan: 1, transaction: 1, progress: 1, partner: 1, movement: 1 } };
  },
  load() {
    try {
      const raw = localStorage.getItem(this.KEY);
      const d = raw ? JSON.parse(raw) : null;
      if (d && Array.isArray(d.employees) && Array.isArray(d.jobs) && Array.isArray(d.assignments)
        && Array.isArray(d.loans) && Array.isArray(d.transactions) && d.seq) {
        // Migrasi data lama (sebelum fitur progres): tambah array progres + seq + target pekerjaan
        if (!Array.isArray(d.progress)) d.progress = [];
        if (!d.seq.progress) d.seq.progress = d.progress.reduce((m, r) => Math.max(m, Number(r.id) || 0), 0) + 1;
        // Migrasi data lama (sebelum fitur saldo owner/partner): tambah array partner + mutasi
        if (!Array.isArray(d.partners)) d.partners = [];
        if (!Array.isArray(d.partner_movements)) d.partner_movements = [];
        if (!d.seq.partner) d.seq.partner = d.partners.reduce((m, r) => Math.max(m, Number(r.id) || 0), 0) + 1;
        if (!d.seq.movement) d.seq.movement = d.partner_movements.reduce((m, r) => Math.max(m, Number(r.id) || 0), 0) + 1;
        d.jobs.forEach(j => { if (j.target_quantity === undefined) j.target_quantity = null; });
        this.data = d; return d;
      }
    } catch (e) { /* data rusak -> mulai kosong */ }
    this.data = this.fresh();
    return this.data;
  },
  save() { try { localStorage.setItem(this.KEY, JSON.stringify(this.data)); } catch (e) { toast('Gagal menyimpan data di browser ini (penyimpanan penuh?)'); } },
  reset() { this.data = this.fresh(); this.save(); },
  restore(d) {
    if (!d || !Array.isArray(d.employees) || !Array.isArray(d.jobs) || !Array.isArray(d.assignments)
      || !Array.isArray(d.loans) || !Array.isArray(d.transactions)) throw new Error('File cadangan tidak valid');
    if (!Array.isArray(d.progress)) d.progress = [];
    if (!Array.isArray(d.partners)) d.partners = [];
    if (!Array.isArray(d.partner_movements)) d.partner_movements = [];
    if (!d.seq) d.seq = { employee: 1, job: 1, assignment: 1, loan: 1, transaction: 1, progress: 1, partner: 1, movement: 1 };
    d.jobs.forEach(j => { if (j.target_quantity === undefined) j.target_quantity = null; });
    this.data = d;
    ['employee', 'job', 'assignment', 'loan', 'transaction', 'progress', 'partner', 'movement'].forEach(k => {
      const col = { employee: 'employees', job: 'jobs', assignment: 'assignments', loan: 'loans', transaction: 'transactions', progress: 'progress', partner: 'partners', movement: 'partner_movements' }[k];
      const max = d[col].reduce((m, r) => Math.max(m, Number(r.id) || 0), 0);
      if (!d.seq[k] || d.seq[k] <= max) d.seq[k] = max + 1;
    });
    this.save();
  },
  nextId(kind) { return this.data.seq[kind]++; },
  empName(id) { const e = this.data.employees.find(x => x.id === id); return e ? e.name : ''; },
  jobName(id) { const j = this.data.jobs.find(x => x.id === id); return j ? j.name : ''; },

  // --- karyawan ---
  addEmployee({ name, jabatan = '', phone = '', active = 1 }) {
    if (!name || !String(name).trim()) throw new Error('Nama karyawan wajib diisi');
    const e = { id: this.nextId('employee'), name: String(name).trim(), jabatan, phone, active: active ? 1 : 0 };
    this.data.employees.push(e); this.save(); return e;
  },
  updateEmployee(id, { name, jabatan, phone, active }) {
    const e = this.data.employees.find(x => x.id === id); if (!e) throw new Error('Karyawan tidak ditemukan');
    if (name != null) e.name = String(name).trim();
    if (jabatan != null) e.jabatan = jabatan;
    if (phone != null) e.phone = phone;
    if (active != null) e.active = active ? 1 : 0;
    this.save(); return e;
  },
  deleteEmployee(id) {
    const asg = this.data.assignments.filter(a => a.employee_id === id);
    asg.forEach(a => {
      this.data.transactions = this.data.transactions.filter(t => !(t.source === 'upah' && t.ref_id === a.id));
      this.data.progress = this.data.progress.filter(p => p.assignment_id !== a.id);
    });
    this.data.assignments = this.data.assignments.filter(a => a.employee_id !== id);
    // Bon yang ikut terhapus: mutasi partner yang tertaut ke bon itu ikut terhapus.
    const loanIds = new Set(this.data.loans.filter(l => l.employee_id === id).map(l => l.id));
    this.data.partner_movements = this.data.partner_movements.filter(m => !(m.linked_loan_id && loanIds.has(m.linked_loan_id)));
    this.data.loans = this.data.loans.filter(l => l.employee_id !== id);
    this.data.employees = this.data.employees.filter(e => e.id !== id);
    this.save();
  },
  employeeStats(id) {
    const asg = this.data.assignments.filter(a => a.employee_id === id);
    const total = asg.reduce((s, a) => s + a.total, 0);
    const sudah = asg.filter(a => a.paid).reduce((s, a) => s + a.total, 0);
    const bon = this.data.loans.filter(l => l.employee_id === id && !l.settled).reduce((s, l) => s + l.amount, 0);
    return { total_upah: total, sudah_dibayar: sudah, belum_dibayar: total - sudah, job_count: asg.length, bon_belum_lunas: bon };
  },
  listEmployees() {
    return [...this.data.employees].sort((a, b) => (b.active - a.active) || a.name.localeCompare(b.name))
      .map(e => ({ ...e, active: !!e.active, ...this.employeeStats(e.id) }));
  },

  // --- pekerjaan ---
  addJob({ name, client = '', description = '', date = todayStr(), status = 'berjalan', target_quantity = null }) {
    if (!name || !String(name).trim()) throw new Error('Nama pekerjaan wajib diisi');
    const j = { id: this.nextId('job'), name: String(name).trim(), client, description, date, status, target_quantity: target_quantity ? Number(target_quantity) : null };
    this.data.jobs.push(j); this.save(); return j;
  },
  updateJob(id, b) {
    const j = this.data.jobs.find(x => x.id === id); if (!j) throw new Error('Pekerjaan tidak ditemukan');
    if (b.name != null) j.name = String(b.name).trim();
    if (b.client != null) j.client = b.client;
    if (b.description != null) j.description = b.description;
    if (b.date) j.date = b.date;
    if (b.status) j.status = b.status;
    if (b.target_quantity !== undefined) j.target_quantity = b.target_quantity ? Number(b.target_quantity) : null;
    this.save(); return j;
  },
  deleteJob(id) {
    const asg = this.data.assignments.filter(a => a.job_id === id);
    asg.forEach(a => {
      this.data.transactions = this.data.transactions.filter(t => !(t.source === 'upah' && t.ref_id === a.id));
      this.data.progress = this.data.progress.filter(p => p.assignment_id !== a.id);
    });
    this.data.assignments = this.data.assignments.filter(a => a.job_id !== id);
    this.data.loans.forEach(l => { if (l.job_id === id) l.job_id = null; });
    // Tautan pekerjaan pada mutasi partner ikut dilepas (mutasinya tetap ada).
    this.data.partner_movements.forEach(m => { if (m.job_id === id) { m.job_id = null; if (m.link_type === 'job') m.link_type = null; } });
    this.data.jobs = this.data.jobs.filter(j => j.id !== id);
    this.save();
  },
  jobStats(id) {
    const asg = this.data.assignments.filter(a => a.job_id === id);
    const total = asg.reduce((s, a) => s + a.total, 0);
    const sudah = asg.filter(a => a.paid).reduce((s, a) => s + a.total, 0);
    const total_selesai = asg.reduce((s, a) => s + this.assignmentProgress(a.id).selesai, 0);
    return { total_upah: total, sudah_dibayar: sudah, belum_dibayar: total - sudah, count: asg.length, total_selesai };
  },
  listJobs() {
    return [...this.data.jobs].sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id)
      .map(j => {
        const st = this.jobStats(j.id);
        const target = j.target_quantity || null;
        const persen = target ? Math.min(100, Math.round(st.total_selesai / target * 100)) : null;
        return { ...j, target_quantity: target, ...st, persen_selesai: persen };
      });
  },

  // --- penugasan ---
  syncWageTransaction(a) {
    this.data.transactions = this.data.transactions.filter(t => !(t.source === 'upah' && t.ref_id === a.id));
    if (a.paid) {
      this.data.transactions.push({
        id: this.nextId('transaction'), date: a.paid_at || todayStr(), type: 'keluar',
        category: 'Upah Karyawan', description: `Upah ${this.empName(a.employee_id)} — ${this.jobName(a.job_id)}`,
        amount: a.total, source: 'upah', ref_id: a.id,
      });
    }
  },
  addAssignment({ job_id, employee_id, mode = 'pcs', qty = 0, rate = 0 }) {
    if (!job_id || !employee_id) throw new Error('Pekerjaan dan karyawan wajib dipilih');
    const total = Math.round(Number(qty || 0) * Number(rate || 0));
    const a = { id: this.nextId('assignment'), job_id, employee_id, mode, qty: Number(qty || 0), rate: Math.round(Number(rate || 0)), total, paid: 0, paid_at: null };
    this.data.assignments.push(a); this.save(); return a;
  },
  updateAssignment(id, b) {
    const a = this.data.assignments.find(x => x.id === id); if (!a) throw new Error('Penugasan tidak ditemukan');
    if (b.mode) a.mode = b.mode;
    if (b.qty != null) a.qty = Number(b.qty);
    if (b.rate != null) a.rate = Math.round(Number(b.rate));
    a.total = Math.round(a.qty * a.rate);
    if (b.paid != null) { a.paid = b.paid ? 1 : 0; a.paid_at = a.paid ? (b.paid_at || todayStr()) : null; }
    this.syncWageTransaction(a);
    this.save(); return a;
  },
  deleteAssignment(id) {
    this.data.transactions = this.data.transactions.filter(t => !(t.source === 'upah' && t.ref_id === id));
    this.data.progress = this.data.progress.filter(p => p.assignment_id !== id);
    this.data.assignments = this.data.assignments.filter(a => a.id !== id);
    this.save();
  },
  listAssignments() {
    return [...this.data.assignments].sort((a, b) => b.id - a.id).map(a => {
      const p = this.assignmentProgress(a.id);
      return {
        ...a, paid: !!a.paid, employee_name: this.empName(a.employee_id), job_name: this.jobName(a.job_id),
        selesai: p.selesai, sisa: p.sisa, persen: p.persen,
      };
    });
  },

  // --- progres harian per penugasan ---
  assignmentProgress(assignmentId) {
    const entries = (this.data.progress || []).filter(p => p.assignment_id === assignmentId);
    const a = this.data.assignments.find(x => x.id === assignmentId);
    const selesai = entries.reduce((s, p) => s + Number(p.qty || 0), 0);
    const qty = a ? Number(a.qty || 0) : 0;
    return { selesai, sisa: Math.max(0, qty - selesai), persen: qty > 0 ? Math.min(100, Math.round(selesai / qty * 100)) : 0, entries };
  },
  addProgress(assignmentId, { date = todayStr(), qty = 0 }) {
    const a = this.data.assignments.find(x => x.id === assignmentId);
    if (!a) throw new Error('Penugasan tidak ditemukan');
    const n = parseDecimal(qty);
    if (!Number.isFinite(n) || n <= 0) throw new Error('Jumlah selesai harus lebih dari 0 (boleh pakai koma, contoh: 10,5)');
    const p = { id: this.nextId('progress'), assignment_id: assignmentId, date, qty: n };
    this.data.progress.push(p); this.save(); return p;
  },
  listProgress(assignmentId) {
    const p = this.assignmentProgress(assignmentId);
    return { assignment_id: assignmentId, selesai: p.selesai, sisa: p.sisa, persen: p.persen,
      entries: [...p.entries].sort((x, y) => y.date.localeCompare(x.date) || y.id - x.id) };
  },
  deleteProgress(id) {
    this.data.progress = this.data.progress.filter(p => p.id !== id);
    this.save();
  },

  // --- ekspor / impor / bersihkan database (JSON, format sama dengan versi server) ---
  // Format cadangan (kanonis): { app: 'keuangan', version: 1, exported_at,
  //   employees, jobs, assignments, progress_entries, loans, transactions,
  //   partners, partner_movements }
  // Kunci lama "progress" (cadangan JSON lama) tetap diterima saat impor.
  // Cadangan lama tanpa partners/partner_movements tetap bisa diimpor (dianggap kosong).
  exportDatabase() {
    return {
      app: 'keuangan', version: 1, exported_at: new Date().toISOString(),
      employees: this.data.employees, jobs: this.data.jobs, assignments: this.data.assignments,
      progress_entries: this.data.progress, loans: this.data.loans, transactions: this.data.transactions,
      partners: this.data.partners, partner_movements: this.data.partner_movements,
    };
  },
  validateDatabase(d) {
    if (!d || typeof d !== 'object' || Array.isArray(d)) throw new Error('File cadangan tidak valid: bukan objek JSON');
    const need = ['employees', 'jobs', 'assignments', 'loans', 'transactions'];
    for (const k of need) if (!Array.isArray(d[k])) throw new Error(`File cadangan tidak valid: "${k}" harus berupa daftar`);
    const progress = d.progress_entries !== undefined ? d.progress_entries : (d.progress !== undefined ? d.progress : []);
    if (!Array.isArray(progress)) throw new Error('File cadangan tidak valid: "progress_entries" harus berupa daftar');
    const partners = Array.isArray(d.partners) ? d.partners : [];
    const partnerMovements = Array.isArray(d.partner_movements) ? d.partner_movements : [];
    const isNum = v => typeof v === 'number' && Number.isFinite(v);
    const isId = v => isNum(v) && Number.isInteger(v) && v > 0;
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
    const partnerIds = ids(partners, 'partners');
    const movementIds = ids(partnerMovements, 'partner_movements');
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
      if (l.partner_movement_id != null && !movementIds.has(l.partner_movement_id)) throw new Error(`loans[${i}] merujuk mutasi partner yang tidak ada (partner_movement_id ${l.partner_movement_id})`);
    });
    partners.forEach((p, i) => {
      if (!p.name || !String(p.name).trim()) throw new Error(`partners[${i}] tidak punya nama`);
      if (p.type != null && !['owner', 'partner'].includes(p.type)) throw new Error(`partners[${i}] tipe tidak dikenal: ${p.type}`);
    });
    partnerMovements.forEach((m, i) => {
      if (!partnerIds.has(m.partner_id)) throw new Error(`partner_movements[${i}] merujuk akun yang tidak ada (partner_id ${m.partner_id})`);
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
    const pick = (r, cols) => { const o = {}; cols.forEach(c => { o[c] = r[c] === undefined ? null : r[c]; }); return o; };
    return {
      employees: d.employees.map(e => pick(e, ['id', 'name', 'jabatan', 'phone', 'active', 'created_at'])),
      jobs: d.jobs.map(j => pick(j, ['id', 'name', 'client', 'description', 'date', 'status', 'target_quantity', 'created_at'])),
      assignments: d.assignments.map(a => pick(a, ['id', 'job_id', 'employee_id', 'mode', 'qty', 'rate', 'total', 'paid', 'paid_at', 'created_at'])),
      progress: progress.map(p => pick(p, ['id', 'assignment_id', 'date', 'qty', 'created_at'])),
      loans: d.loans.map(l => pick(l, ['id', 'employee_id', 'kind', 'amount', 'date', 'job_id', 'note', 'settled', 'settled_at', 'partner_id', 'partner_movement_id', 'created_at'])),
      transactions: d.transactions.map(t => pick(t, ['id', 'date', 'type', 'category', 'description', 'amount', 'source', 'ref_id', 'created_at'])),
      partners: partners.map(p => pick(p, ['id', 'name', 'type', 'created_at'])),
      partner_movements: partnerMovements.map(m => pick(m, ['id', 'partner_id', 'kind', 'amount', 'date', 'note', 'link_type', 'employee_id', 'job_id', 'linked_loan_id', 'created_at'])),
    };
  },
  importDatabase(d) {
    // Validasi dulu sampai tuntas — data lama baru diganti kalau file valid.
    const clean = this.validateDatabase(d);
    const seq = {};
    const cols = { employee: 'employees', job: 'jobs', assignment: 'assignments', loan: 'loans', transaction: 'transactions', progress: 'progress', partner: 'partners', movement: 'partner_movements' };
    for (const [k, col] of Object.entries(cols)) {
      seq[k] = clean[col].reduce((m, r) => Math.max(m, Number(r.id) || 0), 0) + 1;
    }
    this.data = { ...clean, seq };
    this.save();
    return clean;
  },
  clearAll() { this.reset(); },
  // --- saldo owner & partner ---
  // Akun: { id, name, type: 'owner'|'partner', created_at }
  // Mutasi: { id, partner_id, kind: 'in'|'out', amount, date, note,
  //   link_type: null|'bon'|'job', employee_id, job_id, linked_loan_id, created_at }
  // Bon dan mutasi partner saling tertaut dua arah (loan.partner_movement_id <->
  // movement.linked_loan_id) supaya jumlah/tanggal/keterangan selalu sinkron.
  partnerName(id) { const p = this.data.partners.find(x => x.id === id); return p ? p.name : ''; },
  partnerTypeLabel(t) { return t === 'owner' ? 'Owner' : 'Partner'; },
  listPartners() {
    return [...this.data.partners].sort((a, b) => a.name.localeCompare(b.name)).map(p => {
      const ms = this.data.partner_movements.filter(m => m.partner_id === p.id);
      const masuk = ms.filter(m => m.kind === 'in').reduce((s, m) => s + m.amount, 0);
      const keluar = ms.filter(m => m.kind === 'out').reduce((s, m) => s + m.amount, 0);
      return { ...p, total_masuk: masuk, total_keluar: keluar, saldo: masuk - keluar, movement_count: ms.length };
    });
  },
  partnerBalance(id) {
    return this.data.partner_movements.filter(m => m.partner_id === id)
      .reduce((s, m) => s + (m.kind === 'in' ? m.amount : -m.amount), 0);
  },
  partnerTotals() {
    const list = this.listPartners();
    return {
      total_saldo: list.reduce((s, p) => s + p.saldo, 0),
      total_masuk: list.reduce((s, p) => s + p.total_masuk, 0),
      total_keluar: list.reduce((s, p) => s + p.total_keluar, 0),
      count: list.length, partners: list,
    };
  },
  addPartner({ name, type = 'partner' }) {
    if (!name || !String(name).trim()) throw new Error('Nama akun wajib diisi');
    if (!['owner', 'partner'].includes(type)) throw new Error('Tipe akun harus Owner atau Partner');
    const p = { id: this.nextId('partner'), name: String(name).trim(), type, created_at: new Date().toISOString() };
    this.data.partners.push(p); this.save(); return p;
  },
  updatePartner(id, { name, type }) {
    const p = this.data.partners.find(x => x.id === id); if (!p) throw new Error('Akun tidak ditemukan');
    if (name != null) { if (!String(name).trim()) throw new Error('Nama akun wajib diisi'); p.name = String(name).trim(); }
    if (type != null) { if (!['owner', 'partner'].includes(type)) throw new Error('Tipe akun harus Owner atau Partner'); p.type = type; }
    this.save(); return p;
  },
  deletePartner(id) {
    const ms = this.data.partner_movements.filter(m => m.partner_id === id);
    // Bon yang didanai dari akun ini ikut terhapus (dananya sudah tidak tercatat).
    ms.forEach(m => { if (m.linked_loan_id) this._deleteLoanRaw(m.linked_loan_id); });
    this.data.partner_movements = this.data.partner_movements.filter(m => m.partner_id !== id);
    this.data.partners = this.data.partners.filter(p => p.id !== id);
    this.save();
  },
  // --- helper internal: buat/hapus tanpa memicu pembuatan tautan balik (anti ganda) ---
  _createMovementRaw({ partner_id, kind, amount, date = todayStr(), note = '', link_type = null, employee_id = null, job_id = null, linked_loan_id = null }) {
    const m = { id: this.nextId('movement'), partner_id, kind, amount, date, note, link_type, employee_id, job_id, linked_loan_id, created_at: new Date().toISOString() };
    this.data.partner_movements.push(m); return m;
  },
  _deleteMovementRaw(id) { this.data.partner_movements = this.data.partner_movements.filter(m => m.id !== id); },
  _createLoanRaw({ employee_id, kind = 'bon', amount = 0, date = todayStr(), job_id = null, note = '', partner_id = null, partner_movement_id = null }) {
    const l = { id: this.nextId('loan'), employee_id, kind, amount, date, job_id: job_id || null, note, settled: 0, settled_at: null, partner_id: partner_id || null, partner_movement_id: partner_movement_id || null };
    this.data.loans.push(l); return l;
  },
  _deleteLoanRaw(id) { this.data.loans = this.data.loans.filter(l => l.id !== id); },
  addMovement({ partner_id, kind, amount, date = todayStr(), note = '', link_type = null, employee_id = null, job_id = null }) {
    const p = this.data.partners.find(x => x.id === partner_id);
    if (!p) throw new Error('Akun partner tidak ditemukan');
    if (!['in', 'out'].includes(kind)) throw new Error('Jenis mutasi harus tambah atau kurang');
    const n = parseDecimal(amount);
    if (!Number.isFinite(n) || n <= 0) throw new Error('Jumlah harus lebih dari 0 (boleh pakai koma, contoh: 10,5)');
    const amt = Math.round(n);
    // Tautan bon hanya berlaku untuk pengurangan (uang keluar untuk bon karyawan).
    let lt = link_type, emp = employee_id ? Number(employee_id) : null, job = job_id ? Number(job_id) : null;
    if (lt === 'bon') {
      if (kind !== 'out' || !emp) throw new Error('Tautan bon hanya untuk pengurangan dan wajib memilih karyawan');
      if (!this.data.employees.find(e => e.id === emp)) throw new Error('Karyawan tidak ditemukan');
      if (job && !this.data.jobs.find(j => j.id === job)) throw new Error('Pekerjaan tidak ditemukan');
    } else if (lt === 'job') {
      if (!job || !this.data.jobs.find(j => j.id === job)) throw new Error('Tautan pekerjaan wajib memilih pekerjaan');
      emp = null;
    } else { lt = null; emp = null; job = null; }
    const m = this._createMovementRaw({ partner_id, kind, amount: amt, date, note, link_type: lt, employee_id: emp, job_id: job });
    if (lt === 'bon') {
      const loan = this._createLoanRaw({ employee_id: emp, kind: 'bon', amount: amt, date, job_id: job, note });
      m.linked_loan_id = loan.id;
      loan.partner_id = partner_id;
      loan.partner_movement_id = m.id;
    }
    this.save(); return m;
  },
  updateMovement(id, b) {
    const m = this.data.partner_movements.find(x => x.id === id);
    if (!m) throw new Error('Mutasi tidak ditemukan');
    if (b.amount != null) {
      const n = parseDecimal(b.amount);
      if (!Number.isFinite(n) || n <= 0) throw new Error('Jumlah harus lebih dari 0 (boleh pakai koma, contoh: 10,5)');
      m.amount = Math.round(n);
    }
    if (b.date) m.date = b.date;
    if (b.note != null) m.note = b.note;
    if (b.kind && ['in', 'out'].includes(b.kind)) m.kind = b.kind;
    // Sinkronkan bon yang tertaut; kalau tautan sudah tidak berlaku, hapus bonnya.
    const loan = m.linked_loan_id ? this.data.loans.find(l => l.id === m.linked_loan_id) : null;
    if (loan) {
      if (m.kind === 'out' && m.link_type === 'bon') {
        loan.amount = m.amount; loan.date = m.date; loan.note = m.note;
        loan.employee_id = m.employee_id; loan.job_id = m.job_id;
      } else {
        this._deleteLoanRaw(loan.id);
        m.linked_loan_id = null;
      }
    }
    this.save(); return m;
  },
  deleteMovement(id) {
    const m = this.data.partner_movements.find(x => x.id === id);
    if (!m) throw new Error('Mutasi tidak ditemukan');
    if (m.linked_loan_id) this._deleteLoanRaw(m.linked_loan_id);
    this._deleteMovementRaw(id);
    this.save();
  },
  listMovements(partnerId = null) {
    let rows = [...this.data.partner_movements];
    if (partnerId) rows = rows.filter(m => m.partner_id === partnerId);
    return rows.sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id).map(m => ({
      ...m, partner_name: this.partnerName(m.partner_id), link_label: this.movementLinkLabel(m),
    }));
  },
  movementLinkLabel(m) {
    if (m.link_type === 'bon') return `Bon: ${this.empName(m.employee_id)}${m.job_id ? ' · ' + this.jobName(m.job_id) : ''}`;
    if (m.link_type === 'job') return `Pekerjaan: ${this.jobName(m.job_id)}`;
    return '—';
  },

  // --- bon & utang (dengan tautan saldo partner) ---
  addLoan({ employee_id, kind = 'bon', amount = 0, date = todayStr(), job_id = null, note = '', partner_id = null }) {
    if (!employee_id) throw new Error('Karyawan wajib dipilih');
    const n = parseDecimal(amount);
    if (!Number.isFinite(n) || n <= 0) throw new Error('Jumlah harus lebih dari 0 (boleh pakai koma, contoh: 10,5)');
    const amt = Math.round(n);
    const pid = partner_id ? Number(partner_id) : null;
    if (pid && !this.data.partners.find(p => p.id === pid)) throw new Error('Akun partner tidak ditemukan');
    const l = this._createLoanRaw({ employee_id, kind, amount: amt, date, job_id: job_id || null, note, partner_id: kind === 'bon' ? pid : null });
    // Bon yang dibayar dari saldo partner: kurangi saldo akun itu (mutasi keluar tertaut).
    if (kind === 'bon' && pid) {
      const m = this._createMovementRaw({ partner_id: pid, kind: 'out', amount: amt, date, note, link_type: 'bon', employee_id, job_id: job_id || null, linked_loan_id: l.id });
      l.partner_movement_id = m.id;
    }
    this.save(); return l;
  },
  updateLoan(id, b) {
    const l = this.data.loans.find(x => x.id === id); if (!l) throw new Error('Catatan tidak ditemukan');
    if (b.amount != null) {
      const n = parseDecimal(b.amount);
      if (!Number.isFinite(n) || n <= 0) throw new Error('Jumlah harus lebih dari 0 (boleh pakai koma, contoh: 10,5)');
      l.amount = Math.round(n);
    }
    if (b.date) l.date = b.date;
    if (b.note != null) l.note = b.note;
    if (b.job_id !== undefined) l.job_id = b.job_id || null;
    // Sinkronkan mutasi partner yang tertaut (kalau masih ada).
    if (l.partner_movement_id) {
      const m = this.data.partner_movements.find(x => x.id === l.partner_movement_id);
      if (m) { m.amount = l.amount; m.date = l.date; m.note = l.note; m.employee_id = l.employee_id; m.job_id = l.job_id; }
      else l.partner_movement_id = null;
    }
    this.save(); return l;
  },
  setLoanSettled(id, settled) {
    const l = this.data.loans.find(x => x.id === id); if (!l) throw new Error('Catatan tidak ditemukan');
    l.settled = settled ? 1 : 0; l.settled_at = settled ? todayStr() : null;
    this.save(); return l;
  },
  deleteLoan(id) {
    const l = this.data.loans.find(x => x.id === id);
    // Bon yang didanai dari saldo partner: mutasi keluarnya ikut terhapus.
    if (l && l.partner_movement_id) this._deleteMovementRaw(l.partner_movement_id);
    this._deleteLoanRaw(id); this.save();
  },
  listLoans(filter = 'semua') {
    let rows = this.data.loans;
    if (filter === 'belum') rows = rows.filter(l => !l.settled);
    if (filter === 'bon') rows = rows.filter(l => l.kind === 'bon');
    if (filter === 'utang') rows = rows.filter(l => l.kind === 'utang');
    rows = [...rows].sort((a, b) => (a.settled - b.settled) || b.date.localeCompare(a.date) || b.id - a.id)
      .map(l => ({ ...l, settled: !!l.settled, employee_name: this.empName(l.employee_id), job_name: l.job_id ? this.jobName(l.job_id) : '' }));
    const open = this.data.loans.filter(l => !l.settled);
    return {
      rows,
      total_belum_lunas: open.reduce((s, l) => s + l.amount, 0),
      bon_belum: open.filter(l => l.kind === 'bon').reduce((s, l) => s + l.amount, 0),
      utang_belum: open.filter(l => l.kind === 'utang').reduce((s, l) => s + l.amount, 0),
    };
  },

  // --- transaksi / buku kas ---
  addTransaction({ date = todayStr(), type, category = '', description = '', amount = 0 }) {
    if (!['masuk', 'keluar'].includes(type)) throw new Error('Tipe harus masuk/keluar');
    if (!description || !String(description).trim()) throw new Error('Keterangan wajib diisi');
    if (!amount || Number(amount) <= 0) throw new Error('Jumlah harus lebih dari 0');
    const t = { id: this.nextId('transaction'), date, type, category, description: String(description).trim(), amount: Math.round(Number(amount)), source: 'manual', ref_id: null };
    this.data.transactions.push(t); this.save(); return t;
  },
  deleteTransaction(id) {
    const t = this.data.transactions.find(x => x.id === id);
    if (!t) throw new Error('Transaksi tidak ditemukan');
    if (t.source === 'upah') throw new Error('Upah otomatis — ubah status lunas pada penugasan, bukan di sini');
    this.data.transactions = this.data.transactions.filter(x => x.id !== id);
    this.save();
  },
  bookkeeping(m) {
    const start = m + '-01';
    const [y, mo] = m.split('-').map(Number);
    const end = new Date(y, mo, 0).toISOString().slice(0, 10);
    const opening = this.data.transactions.filter(t => t.date < start)
      .reduce((s, t) => s + (t.type === 'masuk' ? t.amount : -t.amount), 0);
    const rows = this.data.transactions.filter(t => t.date >= start && t.date <= end)
      .sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
    const masuk = rows.filter(r => r.type === 'masuk').reduce((s, r) => s + r.amount, 0);
    const keluar = rows.filter(r => r.type === 'keluar').reduce((s, r) => s + r.amount, 0);
    let saldo = opening;
    const kas = rows.map(r => { saldo += r.type === 'masuk' ? r.amount : -r.amount; return { ...r, saldo_berjalan: saldo }; });
    return { month: m, saldo_awal: opening, masuk, keluar, saldo_akhir: opening + masuk - keluar, kas };
  },
  summary(m) {
    const bk = this.bookkeeping(m);
    const saldo = this.data.transactions.reduce((s, t) => s + (t.type === 'masuk' ? t.amount : -t.amount), 0);
    const pt = this.partnerTotals();
    return {
      month: m, saldo, masuk_bulan: bk.masuk, keluar_bulan: bk.keluar,
      saldo_awal_bulan: bk.saldo_awal, saldo_akhir_bulan: bk.saldo_akhir,
      upah_belum_dibayar: this.data.assignments.filter(a => !a.paid).reduce((s, a) => s + a.total, 0),
      bon_belum_lunas: this.data.loans.filter(l => !l.settled).reduce((s, l) => s + l.amount, 0),
      karyawan_aktif: this.data.employees.filter(e => e.active).length,
      pekerjaan_berjalan: this.data.jobs.filter(j => j.status === 'berjalan').length,
      total_karyawan: this.data.employees.length,
      total_pekerjaan: this.data.jobs.length,
      partner_total_saldo: pt.total_saldo, partner_total_masuk: pt.total_masuk,
      partner_total_keluar: pt.total_keluar, partner_count: pt.count, partners: pt.partners,
    };
  },
  exportData(m) {
    const bk = this.bookkeeping(m);
    const wages = this.listAssignments().slice().sort((a, b) => a.id - b.id)
      .map(a => ({ ...a, job_target: (this.data.jobs.find(j => j.id === a.job_id) || {}).target_quantity || null }));
    const loans = this.listLoans('semua').rows.slice().sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
    const totalUpah = wages.reduce((s, a) => s + a.total, 0);
    const upahLunas = wages.filter(a => a.paid).reduce((s, a) => s + a.total, 0);
    const pt = this.partnerTotals();
    return { ...bk, wages, loans, total_upah: totalUpah, upah_lunas: upahLunas, upah_belum: totalUpah - upahLunas,
      partners: pt.partners, partner_movements: this.listMovements(),
      partner_total_saldo: pt.total_saldo, partner_total_masuk: pt.total_masuk, partner_total_keluar: pt.total_keluar };
  },
};
Store.load();

function toast(msg) {
  const el = document.createElement('div'); el.className = 'toast'; el.textContent = msg;
  document.body.appendChild(el); setTimeout(() => el.remove(), 2600);
}
// Toast sukses: centang hijau beranimasi (SVG stroke draw). Dipakai di semua jalur sukses;
// toast() biasa dipakai untuk pesan galat. Animasi dimatikan lewat CSS bila prefers-reduced-motion.
function showSuccess(msg) {
  const el = document.createElement('div'); el.className = 'toast success';
  el.innerHTML = '<svg class="check" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M7 12.5l3.2 3.2L17 9"/></svg>';
  const s = document.createElement('span'); s.textContent = msg; el.appendChild(s);
  document.body.appendChild(el); setTimeout(() => el.remove(), 2600);
}
function confirmDlg(msg) { return confirm(msg); }
function downloadBlob(blob, filename) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = filename;
  document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}

// ---------- theme ----------
const themeBtn = $('#themeBtn');
function setTheme(t) { document.documentElement.dataset.theme = t; try { localStorage.setItem('keuangan-theme', t); } catch (e) {} themeBtn.textContent = t === 'dark' ? '☀️' : '🌙'; }
try { setTheme(localStorage.getItem('keuangan-theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')); } catch (e) { setTheme('light'); }
themeBtn.onclick = () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');

// ---------- tabs ----------
$$('.tabs button').forEach(b => b.onclick = () => {
  $$('.tabs button').forEach(x => x.classList.toggle('active', x === b));
  $$('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + b.dataset.view));
  loadAll();
});

// ---------- month nav ----------
function renderMonth() { $('#monthLabel').textContent = monthName(month); }
$('#prevMonth').onclick = () => { const [y, m] = month.split('-').map(Number); month = new Date(y, m - 2, 1).toISOString().slice(0, 7); renderMonth(); loadAll(); };
$('#nextMonth').onclick = () => { const [y, m] = month.split('-').map(Number); month = new Date(y, m, 1).toISOString().slice(0, 7); renderMonth(); loadAll(); };

// ---------- load & render ----------
let employees = [], jobs = [], assignments = [], loans = [], partners = [], movements = [];
function loadAll() {
  try {
    const sum = Store.summary(month);
    employees = Store.listEmployees();
    jobs = Store.listJobs();
    assignments = Store.listAssignments();
    const loanData = Store.listLoans(loanFilter);
    loans = loanData.rows;
    partners = Store.listPartners();
    movements = Store.listMovements();
    const tx = Store.bookkeeping(month);
    $('#heroSaldo').textContent = rupiah(sum.saldo);
    $('#heroSaldo').classList.toggle('neg', sum.saldo < 0);
    $('#heroMasuk').textContent = rupiah(sum.masuk_bulan);
    $('#heroKeluar').textContent = rupiah(sum.keluar_bulan);
    $('#heroUpah').textContent = rupiah(sum.upah_belum_dibayar);
    $('#stKaryawan').textContent = sum.karyawan_aktif;
    $('#stJob').textContent = sum.pekerjaan_berjalan;
    $('#stBon').textContent = rupiah(sum.bon_belum_lunas);
    $('#stSaldoBulan').textContent = rupiah(sum.saldo_akhir_bulan);
    const unpaid = assignments.filter(a => !a.paid);
    $('#unpaidList').innerHTML = unpaid.length ? unpaid.map(a => `
      <div class="kv"><span>${esc(a.employee_name)} — ${esc(a.job_name)}<br><small style="color:var(--muted)">${a.qty} × ${rupiah(a.rate)} (${modeLabel(a.mode)})</small></span>
      <span><b>${rupiah(a.total)}</b> <button class="btn small" onclick="markPaid(${a.id},1)">Tandai lunas</button></span></div>`).join('')
      : '<div class="empty">Tidak ada upah yang belum dibayar. 🎉</div>';
    const unpaidLoans = loans.filter(l => !l.settled);
    $('#unpaidLoanList').innerHTML = unpaidLoans.length ? unpaidLoans.map(l => `
      <div class="kv"><span>${esc(l.employee_name)} — ${l.kind === 'bon' ? 'Bon' : 'Utang'}${l.job_name ? ' · ' + esc(l.job_name) : ''}<br><small style="color:var(--muted)">${esc(l.date)}${l.note ? ' · ' + esc(l.note) : ''}</small></span>
      <span><b>${rupiah(l.amount)}</b> <button class="btn small" onclick="settleLoan(${l.id},1)">Tandai lunas</button></span></div>`).join('')
      : '<div class="empty">Tidak ada bon atau utang yang belum lunas.</div>';
    renderEmployees(); renderJobs(); renderLoans(loanData); renderKeuangan(tx); renderPartners();
    fillSelects();
  } catch (e) { toast(e.message); }
}

function fillSelects() {
  const active = employees.filter(e => e.active);
  const empOpts = active.map(e => `<option value="${e.id}">${esc(e.name)}</option>`).join('');
  $('#loanEmp').innerHTML = empOpts || '<option value="">— Belum ada karyawan —</option>';
  $('#assignEmp').innerHTML = empOpts || '<option value="">— Belum ada karyawan —</option>';
  $('#loanJob').innerHTML = '<option value="">— Tidak terkait pekerjaan —</option>' + jobs.map(j => `<option value="${j.id}">${esc(j.name)}</option>`).join('');
  $('#loanPartner').innerHTML = '<option value="">— Dari kas biasa —</option>' + Store.listPartners().map(p => `<option value="${p.id}">${esc(p.name)} (${p.type === 'owner' ? 'Owner' : 'Partner'} — ${rupiah(p.saldo)})</option>`).join('');
}

// ---------- karyawan ----------
function renderEmployees() {
  $('#empList').innerHTML = employees.length ? employees.map(e => `
    <div class="card"><div class="emp-row">
      <div class="avatar" style="background:${colorFor(e.name)}">${initials(e.name)}</div>
      <div class="meta">
        <div class="name">${esc(e.name)} ${e.active ? '' : '<span class="chip grey">Nonaktif</span>'}</div>
        <div class="sub2">${esc(e.jabatan || '—')} ${e.phone ? '• ' + esc(e.phone) : ''}</div>
        <div class="emp-stats">
          <span>Total upah<b>${rupiah(e.total_upah)}</b></span>
          <span>Sudah dibayar<b style="color:var(--green2)">${rupiah(e.sudah_dibayar)}</b></span>
          <span>Belum dibayar<b style="color:var(--red)">${rupiah(e.belum_dibayar)}</b></span>
          <span>Pekerjaan<b>${e.job_count}</b></span>
          <span>Bon/utang belum lunas<b style="color:var(--amber)">${rupiah(e.bon_belum_lunas)}</b></span>
        </div>
      </div>
      <div style="display:flex;flex-direction:column;gap:6px">
        <button class="btn ghost small" onclick="editEmployee(${e.id})">Edit</button>
        <button class="btn danger small" onclick="deleteEmployee(${e.id})">Hapus</button>
      </div>
    </div></div>`).join('')
    : '<div class="card"><div class="empty">Belum ada karyawan. Tambahkan karyawan pertama di atas.</div></div>';
}
$('#empForm').onsubmit = ev => {
  ev.preventDefault();
  const f = new FormData(ev.target);
  try { Store.addEmployee({ name: f.get('name'), jabatan: f.get('jabatan'), phone: f.get('phone'), active: Number(f.get('active')) }); ev.target.reset(); showSuccess('Karyawan disimpan'); loadAll(); }
  catch (e) { toast(e.message); }
};
window.editEmployee = id => {
  const e = employees.find(x => x.id === id); if (!e) return;
  const f = $('#editEmpForm');
  f.id.value = e.id; f.name.value = e.name; f.jabatan.value = e.jabatan || ''; f.phone.value = e.phone || ''; f.active.value = e.active ? '1' : '0';
  $('#editEmpDlg').showModal();
};
$('#editEmpCancel').onclick = () => $('#editEmpDlg').close();
$('#editEmpForm').onsubmit = ev => {
  ev.preventDefault();
  const f = new FormData(ev.target);
  try { Store.updateEmployee(Number(f.get('id')), { name: f.get('name'), jabatan: f.get('jabatan'), phone: f.get('phone'), active: Number(f.get('active')) }); $('#editEmpDlg').close(); showSuccess('Karyawan diperbarui'); loadAll(); }
  catch (e) { toast(e.message); }
};
window.deleteEmployee = id => {
  const e = employees.find(x => x.id === id);
  if (!confirmDlg(`Hapus karyawan ${e ? e.name : ''}? Penugasan, bon/utang, dan upahnya ikut terhapus.`)) return;
  try { Store.deleteEmployee(id); showSuccess('Karyawan dihapus'); loadAll(); } catch (e2) { toast(e2.message); }
};

// ---------- pekerjaan ----------
function renderJobs() {
  $('#jobList').innerHTML = jobs.length ? jobs.map(j => {
    const asg = assignments.filter(a => a.job_id === j.id);
    const pct = j.total_upah ? Math.round(j.sudah_dibayar / j.total_upah * 100) : 0;
    const target = j.target_quantity;
    const selesaiJob = j.total_selesai || 0;
    const pctJob = j.persen_selesai;
    const progressBlock = target
      ? `<div style="font-size:13px;margin-top:10px">📦 Progres pengerjaan: <b>${selesaiJob} dari ${target} item (${pctJob}%)</b></div>
         <div class="progress"><div style="width:${pctJob}%"></div></div>`
      : (selesaiJob ? `<div style="font-size:13px;color:var(--muted);margin-top:10px">📦 Selesai dikerjakan: <b>${selesaiJob} item</b> (tanpa target)</div>` : '');
    return `<div class="card">
      <div class="job-head">
        <div><b style="font-size:16px">${esc(j.name)}</b>
          <div class="sub2" style="color:var(--muted);font-size:13px">${j.client ? 'Klien: ' + esc(j.client) + ' • ' : ''}${esc(j.date)} • <span class="chip ${j.status === 'selesai' ? 'green' : 'amber'}">${esc(j.status)}</span>${target ? ` • 🎯 Target ${target} item` : ''}</div>
          ${j.description ? `<div style="font-size:13px;color:var(--muted);margin-top:4px">${esc(j.description)}</div>` : ''}
        </div>
        <div style="display:flex;gap:6px">
          <button class="btn small" onclick="openAssign(${j.id})">+ Tugaskan</button>
          <button class="btn ghost small" onclick="openEditJob(${j.id})">Edit</button>
          <button class="btn ghost small" onclick="toggleJobStatus(${j.id})">${j.status === 'selesai' ? 'Buka lagi' : 'Selesai'}</button>
          <button class="btn danger small" onclick="deleteJob(${j.id})">Hapus</button>
        </div>
      </div>
      <div class="emp-stats" style="margin-top:10px">
        <span>Total upah<b>${rupiah(j.total_upah)}</b></span>
        <span>Sudah dibayar<b style="color:var(--green2)">${rupiah(j.sudah_dibayar)}</b></span>
        <span>Belum dibayar<b style="color:var(--red)">${rupiah(j.belum_dibayar)}</b></span>
      </div>
      <div class="progress"><div style="width:${pct}%"></div></div>
      <div style="font-size:12px;color:var(--muted);margin-top:4px">${pct}% upah sudah dibayar</div>
      ${progressBlock}
      ${asg.length ? asg.map(a => `
        <div class="kv"><span><b>${esc(a.employee_name)}</b> — ${a.qty} × ${rupiah(a.rate)} ${modeLabel(a.mode)}<br><small style="color:var(--muted)">Total ${rupiah(a.total)}</small></span>
        <span><span class="chip ${a.paid ? 'green' : 'red'}">${a.paid ? 'Lunas' : 'Belum dibayar'}</span>
        <button class="btn ${a.paid ? 'ghost' : ''} small" onclick="markPaid(${a.id},${a.paid ? 0 : 1})">${a.paid ? 'Batalkan lunas' : 'Tandai lunas'}</button>
        <button class="btn danger small" onclick="deleteAssign(${a.id})">✕</button></span></div>
        <div class="progress-card">
          <div style="font-size:13px">📦 Diambil <b>${a.qty}</b> • Selesai <b>${a.selesai || 0}</b> • Sisa <b>${a.sisa ?? a.qty}</b> (${a.persen || 0}%)</div>
          <div class="progress"><div style="width:${a.persen || 0}%"></div></div>
          <div style="margin-top:8px"><button class="btn ghost small" onclick="openProgress(${a.id})">Update progres</button></div>
        </div>`).join('') : '<div class="empty">Belum ada karyawan yang ditugaskan.</div>'}
    </div>`;
  }).join('') : '<div class="card"><div class="empty">Belum ada pekerjaan. Tambahkan pekerjaan pertama di atas.</div></div>';
}
$('#jobForm').onsubmit = ev => {
  ev.preventDefault();
  const f = new FormData(ev.target);
  try { Store.addJob({ name: f.get('name'), client: f.get('client'), description: f.get('description'), date: f.get('date') || todayStr(), status: f.get('status'), target_quantity: f.get('target_quantity') ? Number(f.get('target_quantity')) : null }); ev.target.reset(); showSuccess('Pekerjaan disimpan'); loadAll(); }
  catch (e) { toast(e.message); }
};
window.openEditJob = id => {
  const j = jobs.find(x => x.id === id); if (!j) return;
  const f = $('#editJobForm');
  f.id.value = j.id; f.name.value = j.name; f.client.value = j.client || ''; f.date.value = j.date || '';
  f.status.value = j.status; f.description.value = j.description || '';
  f.target_quantity.value = j.target_quantity || '';
  $('#editJobDlg').showModal();
};
$('#editJobCancel').onclick = () => $('#editJobDlg').close();
$('#editJobForm').onsubmit = ev => {
  ev.preventDefault();
  const f = new FormData(ev.target);
  try {
    Store.updateJob(Number(f.get('id')), { name: f.get('name'), client: f.get('client'), description: f.get('description'), date: f.get('date'), status: f.get('status'), target_quantity: f.get('target_quantity') ? Number(f.get('target_quantity')) : null });
    $('#editJobDlg').close(); showSuccess('Pekerjaan diperbarui'); loadAll();
  } catch (e) { toast(e.message); }
};
window.toggleJobStatus = id => {
  const j = jobs.find(x => x.id === id);
  try { Store.updateJob(id, { status: j.status === 'selesai' ? 'berjalan' : 'selesai' }); loadAll(); } catch (e) { toast(e.message); }
};
window.deleteJob = id => {
  const j = jobs.find(x => x.id === id);
  if (!confirmDlg(`Hapus pekerjaan "${j ? j.name : ''}"? Penugasan dan upahnya ikut terhapus.`)) return;
  try { Store.deleteJob(id); showSuccess('Pekerjaan dihapus'); loadAll(); } catch (e) { toast(e.message); }
};
window.markPaid = (id, paid) => {
  try { Store.updateAssignment(id, { paid: !!paid }); showSuccess(paid ? 'Upah ditandai lunas — tercatat sebagai pengeluaran' : 'Status lunas dibatalkan'); loadAll(); }
  catch (e) { toast(e.message); }
};
window.deleteAssign = id => {
  if (!confirmDlg('Hapus penugasan ini?')) return;
  try { Store.deleteAssignment(id); showSuccess('Penugasan dihapus'); loadAll(); } catch (e) { toast(e.message); }
};

// ---------- progres harian ----------
function refreshProgressDialog(assignmentId) {
  try {
    const p = Store.listProgress(assignmentId);
    const a = assignments.find(x => x.id === assignmentId);
    $('#progressSummary').innerHTML = `<div style="font-size:13px">📦 Diambil <b>${a ? a.qty : ''}</b> • Selesai <b>${p.selesai}</b> • Sisa <b>${p.sisa}</b> (${p.persen}%)</div>
      <div class="progress"><div style="width:${p.persen}%"></div></div>`;
    $('#progressHistory').innerHTML = p.entries.length ? p.entries.map(e => `
      <div class="kv"><span>${esc(e.date)}<br><small style="color:var(--muted)">Selesai ${e.qty} item</small></span>
      <button class="btn danger small" onclick="deleteProgress(${e.id},${assignmentId})">✕</button></div>`).join('')
      : '<div class="empty">Belum ada catatan progres.</div>';
  } catch (e) { toast(e.message); }
}
window.openProgress = assignmentId => {
  const a = assignments.find(x => x.id === assignmentId); if (!a) return;
  const f = $('#progressForm');
  f.assignment_id.value = assignmentId;
  f.date.value = todayStr(); f.qty.value = '';
  $('#progressTitle').textContent = `${a.employee_name} — ${a.job_name} (diambil ${a.qty})`;
  $('#progressDlg').showModal();
  refreshProgressDialog(assignmentId);
};
$('#progressCancel').onclick = () => $('#progressDlg').close();
$('#progressForm').onsubmit = ev => {
  ev.preventDefault();
  const f = new FormData(ev.target);
  const assignmentId = Number(f.get('assignment_id'));
  const qty = parseDecimal(f.get('qty'));
  if (!Number.isFinite(qty) || qty <= 0) { toast('Jumlah selesai harus lebih dari 0 (boleh pakai koma, contoh: 10,5)'); return; }
  try {
    Store.addProgress(assignmentId, { date: f.get('date') || todayStr(), qty });
    f.qty.value = ''; showSuccess('Progres dicatat'); refreshProgressDialog(assignmentId); loadAll();
  } catch (e) { toast(e.message); }
};
window.deleteProgress = (id, assignmentId) => {
  if (!confirmDlg('Hapus catatan progres ini?')) return;
  try { Store.deleteProgress(id); showSuccess('Catatan progres dihapus'); refreshProgressDialog(assignmentId); loadAll(); }
  catch (e) { toast(e.message); }
};

// ---------- penugasan (dialog) ----------
function updateAssignTotal() {
  const qty = Number($('#assignQty').value || 0), rate = Number($('#assignRate').value || 0);
  $('#assignTotal').textContent = `Total: ${rupiah(qty * rate)}  (${qty} × ${rupiah(rate)})`;
}
window.openAssign = jobId => {
  const j = jobs.find(x => x.id === jobId); if (!j) return;
  const f = $('#assignForm');
  f.job_id.value = jobId;
  $('#assignJobName').textContent = j.name + (j.client ? ' — ' + j.client : '');
  $('#assignQty').value = 0; $('#assignRate').value = 0; updateAssignTotal();
  $('#assignDlg').showModal();
};
$('#assignMode').onchange = () => {
  const m = $('#assignMode').value;
  $('#qtyLabel').textContent = qtyLabel(m) + ' *';
  $('#rateLabel').textContent = rateLabel(m) + ' *';
};
['assignQty', 'assignRate'].forEach(id => $('#' + id).addEventListener('input', updateAssignTotal));
$('#assignCancel').onclick = () => $('#assignDlg').close();
$('#assignForm').onsubmit = ev => {
  ev.preventDefault();
  const f = new FormData(ev.target);
  try {
    Store.addAssignment({ job_id: Number(f.get('job_id')), employee_id: Number(f.get('employee_id')), mode: f.get('mode'), qty: Number(f.get('qty')), rate: Number(f.get('rate')) });
    $('#assignDlg').close(); showSuccess('Penugasan disimpan'); loadAll();
  } catch (e) { toast(e.message); }
};

// ---------- bon & utang ----------
function renderLoans(data) {
  $('#loanTotal').textContent = rupiah(data.total_belum_lunas);
  $('#loanBon').textContent = rupiah(data.bon_belum);
  $('#loanUtang').textContent = rupiah(data.utang_belum);
  $('#loanList').innerHTML = loans.length ? loans.map(l => `
    <div class="kv"><span><b>${esc(l.employee_name)}</b> — ${l.kind === 'bon' ? 'Bon' : 'Utang'}${l.job_name ? ' · ' + esc(l.job_name) : ''}<br>
    <small style="color:var(--muted)">${esc(l.date)}${l.note ? ' · ' + esc(l.note) : ''}</small></span>
    <span><b>${rupiah(l.amount)}</b> <span class="chip ${l.settled ? 'green' : 'red'}">${l.settled ? 'Lunas' : 'Belum lunas'}</span>
    ${l.settled ? `<button class="btn ghost small" onclick="settleLoan(${l.id},0)">Batalkan</button>` : `<button class="btn small" onclick="settleLoan(${l.id},1)">Tandai lunas</button>`}
    <button class="btn danger small" onclick="deleteLoan(${l.id})">✕</button></span></div>`).join('')
    : '<div class="empty">Belum ada catatan bon atau utang.</div>';
}
$$('#loanFilters button').forEach(b => b.onclick = () => {
  $$('#loanFilters button').forEach(x => x.classList.toggle('active', x === b));
  loanFilter = b.dataset.f; loadAll();
});
$('#loanForm').onsubmit = ev => {
  ev.preventDefault();
  const f = new FormData(ev.target);
  try {
    Store.addLoan({ employee_id: Number(f.get('employee_id')), kind: f.get('kind'), amount: f.get('amount'), date: f.get('date') || todayStr(), job_id: f.get('job_id') ? Number(f.get('job_id')) : null, note: f.get('note'), partner_id: f.get('partner_id') ? Number(f.get('partner_id')) : null });
    ev.target.reset(); showSuccess(f.get('kind') === 'bon' && f.get('partner_id') ? 'Catatan disimpan — saldo partner berkurang' : 'Catatan disimpan'); loadAll();
  } catch (e) { toast(e.message); }
};
window.settleLoan = (id, settled) => {
  try { Store.setLoanSettled(id, !!settled); showSuccess(settled ? 'Ditandai lunas' : 'Status lunas dibatalkan'); loadAll(); } catch (e) { toast(e.message); }
};
window.deleteLoan = id => {
  if (!confirmDlg('Hapus catatan ini?')) return;
  try { Store.deleteLoan(id); showSuccess('Catatan dihapus'); loadAll(); } catch (e) { toast(e.message); }
};

// ---------- partner (saldo owner & partner) ----------
function renderPartners() {
  const t = Store.partnerTotals();
  $('#partnerTotal').textContent = rupiah(t.total_saldo);
  $('#partnerMasuk').textContent = rupiah(t.total_masuk);
  $('#partnerKeluar').textContent = rupiah(t.total_keluar);
  $('#dashPartnerTotal').textContent = rupiah(t.total_saldo);
  $('#dashPartnerList').innerHTML = t.partners.length ? t.partners.map(p => `
    <div class="kv"><span>${esc(p.name)} <span class="chip ${p.type === 'owner' ? 'green' : 'amber'}">${p.type === 'owner' ? 'Owner' : 'Partner'}</span></span><b>${rupiah(p.saldo)}</b></div>`).join('')
    : '<div class="empty">Belum ada akun owner/partner.</div>';
  $('#partnerList').innerHTML = partners.length ? partners.map(p => `
    <div class="card"><div class="job-head">
      <div><b style="font-size:16px">${esc(p.name)}</b> <span class="chip ${p.type === 'owner' ? 'green' : 'amber'}">${p.type === 'owner' ? 'Owner' : 'Partner'}</span>
        <div class="sub2" style="color:var(--muted);font-size:13px">Saldo: <b style="color:var(--text)">${rupiah(p.saldo)}</b></div></div>
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        <button class="btn small" onclick="openMovement(${p.id},'in')">+ Tambah</button>
        <button class="btn ghost small" onclick="openMovement(${p.id},'out')">− Kurang</button>
        <button class="btn ghost small" onclick="editPartner(${p.id})">Edit</button>
        <button class="btn danger small" onclick="deletePartner(${p.id})">Hapus</button>
      </div>
    </div>
    <div class="emp-stats" style="margin-top:10px">
      <span>Total masuk<b style="color:var(--green2)">${rupiah(p.total_masuk)}</b></span>
      <span>Total keluar<b style="color:var(--red)">${rupiah(p.total_keluar)}</b></span>
      <span>Mutasi<b>${p.movement_count}</b></span>
    </div></div>`).join('')
    : '<div class="card"><div class="empty">Belum ada akun. Tambahkan akun owner/partner pertama di atas.</div></div>';
  $('#movementList').innerHTML = movements.length ? movements.map(m => `
    <div class="kv"><span><b>${esc(m.partner_name)}</b> — ${m.kind === 'in' ? 'Masuk' : 'Keluar'} · ${esc(m.link_label)}<br>
    <small style="color:var(--muted)">${esc(m.date)}${m.note ? ' · ' + esc(m.note) : ''}</small></span>
    <span><b style="color:${m.kind === 'in' ? 'var(--green2)' : 'var(--red)'}">${m.kind === 'in' ? '+' : '−'}${rupiah(m.amount)}</b>
    <button class="btn ghost small" onclick="editMovement(${m.id})">Edit</button>
    <button class="btn danger small" onclick="deleteMovement(${m.id})">✕</button></span></div>`).join('')
    : '<div class="empty">Belum ada mutasi saldo.</div>';
}
$('#partnerForm').onsubmit = ev => {
  ev.preventDefault();
  const f = new FormData(ev.target);
  try { Store.addPartner({ name: f.get('name'), type: f.get('type') }); ev.target.reset(); showSuccess('Akun disimpan'); loadAll(); }
  catch (e) { toast(e.message); }
};
window.editPartner = id => {
  const p = partners.find(x => x.id === id); if (!p) return;
  const f = $('#editPartnerForm');
  f.id.value = p.id; f.name.value = p.name; f.type.value = p.type;
  $('#editPartnerDlg').showModal();
};
$('#editPartnerCancel').onclick = () => $('#editPartnerDlg').close();
$('#editPartnerForm').onsubmit = ev => {
  ev.preventDefault();
  const f = new FormData(ev.target);
  try { Store.updatePartner(Number(f.get('id')), { name: f.get('name'), type: f.get('type') }); $('#editPartnerDlg').close(); showSuccess('Akun diperbarui'); loadAll(); }
  catch (e) { toast(e.message); }
};
window.deletePartner = id => {
  const p = partners.find(x => x.id === id);
  if (!confirmDlg(`Hapus akun ${p ? p.name : ''}? Semua mutasi saldonya ikut terhapus, termasuk bon karyawan yang didanai dari akun ini.`)) return;
  try { Store.deletePartner(id); showSuccess('Akun dihapus'); loadAll(); } catch (e) { toast(e.message); }
};
function updateMovementLinkBoxes() {
  const lt = $('#movementLinkType').value;
  $('#movementEmpBox').style.display = lt === 'bon' ? '' : 'none';
  $('#movementJobBox').style.display = (lt === 'bon' || lt === 'job') ? '' : 'none';
  $('#movementJobLabel').textContent = lt === 'job' ? 'Pekerjaan *' : 'Pekerjaan terkait (opsional)';
}
window.openMovement = (partnerId, kind) => {
  const p = partners.find(x => x.id === partnerId); if (!p) return;
  const f = $('#movementForm');
  f.partner_id.value = partnerId; f.kind.value = kind;
  f.date.value = todayStr(); f.amount.value = ''; f.note.value = '';
  f.link_type.value = '';
  $('#movementTitle').textContent = (kind === 'in' ? 'Tambah saldo — ' : 'Kurang saldo — ') + p.name;
  $('#movementLinkBox').style.display = kind === 'out' ? '' : 'none';
  $('#movementEmp').innerHTML = employees.filter(e => e.active).map(e => `<option value="${e.id}">${esc(e.name)}</option>`).join('') || '<option value="">— Belum ada karyawan —</option>';
  $('#movementJob').innerHTML = '<option value="">— Tidak terkait pekerjaan —</option>' + jobs.map(j => `<option value="${j.id}">${esc(j.name)}</option>`).join('');
  updateMovementLinkBoxes();
  $('#movementDlg').showModal();
};
$('#movementLinkType').onchange = updateMovementLinkBoxes;
$('#movementCancel').onclick = () => $('#movementDlg').close();
$('#movementForm').onsubmit = ev => {
  ev.preventDefault();
  const f = new FormData(ev.target);
  const kind = f.get('kind');
  const lt = kind === 'out' ? (f.get('link_type') || '') : '';
  try {
    Store.addMovement({
      partner_id: Number(f.get('partner_id')), kind,
      amount: f.get('amount'), date: f.get('date') || todayStr(), note: f.get('note'),
      link_type: lt || null,
      employee_id: lt === 'bon' ? Number(f.get('employee_id')) : null,
      job_id: lt ? (f.get('job_id') ? Number(f.get('job_id')) : null) : null,
    });
    $('#movementDlg').close();
    showSuccess(lt === 'bon' ? 'Mutasi disimpan — bon karyawan otomatis tercatat' : 'Mutasi disimpan');
    loadAll();
  } catch (e) { toast(e.message); }
};
window.editMovement = id => {
  const m = movements.find(x => x.id === id); if (!m) return;
  const f = $('#editMovementForm');
  f.id.value = m.id; f.amount.value = m.amount; f.date.value = m.date; f.note.value = m.note || '';
  $('#editMovementLink').textContent = m.link_label !== '—' ? 'Tautan: ' + m.link_label + ' (bon yang tertaut ikut berubah)' : 'Tanpa tautan.';
  $('#editMovementDlg').showModal();
};
$('#editMovementCancel').onclick = () => $('#editMovementDlg').close();
$('#editMovementForm').onsubmit = ev => {
  ev.preventDefault();
  const f = new FormData(ev.target);
  try { Store.updateMovement(Number(f.get('id')), { amount: f.get('amount'), date: f.get('date'), note: f.get('note') }); $('#editMovementDlg').close(); showSuccess('Mutasi diperbarui'); loadAll(); }
  catch (e) { toast(e.message); }
};
window.deleteMovement = id => {
  const m = movements.find(x => x.id === id);
  if (!confirmDlg(`Hapus mutasi ini?${m && m.linked_loan_id ? ' Bon karyawan yang tertaut ikut terhapus.' : ''}`)) return;
  try { Store.deleteMovement(id); showSuccess('Mutasi dihapus'); loadAll(); } catch (e) { toast(e.message); }
};

// ---------- keuangan ----------
function renderKeuangan(tx) {
  $('#bkAwal').textContent = rupiah(tx.saldo_awal);
  $('#bkMasuk').textContent = rupiah(tx.masuk);
  $('#bkKeluar').textContent = rupiah(tx.keluar);
  $('#bkAkhir').textContent = rupiah(tx.saldo_akhir);
  $('#txBody').innerHTML = tx.kas.length ? tx.kas.map(t => `
    <tr><td>${esc(t.date)}</td><td>${esc(t.description)}<br><small style="color:var(--muted)">${esc(t.category || '')}${t.source === 'upah' ? ' • Upah otomatis' : ''}</small></td>
    <td style="color:var(--green2);font-weight:700">${t.type === 'masuk' ? rupiah(t.amount) : '—'}</td>
    <td style="color:var(--red);font-weight:700">${t.type === 'keluar' ? rupiah(t.amount) : '—'}</td>
    <td><b>${rupiah(t.saldo_berjalan)}</b></td>
    <td>${t.source === 'manual' ? `<button class="btn danger small" onclick="deleteTx(${t.id})">✕</button>` : ''}</td></tr>`).join('')
    : '<tr><td colspan="6" style="text-align:center;color:var(--muted)">Belum ada transaksi bulan ini.</td></tr>';
}
$('#txForm').onsubmit = ev => {
  ev.preventDefault();
  const f = new FormData(ev.target);
  try {
    Store.addTransaction({ date: f.get('date') || todayStr(), type: f.get('type'), category: f.get('category'), description: f.get('description'), amount: Number(f.get('amount')) });
    ev.target.reset(); showSuccess('Transaksi disimpan'); loadAll();
  } catch (e) { toast(e.message); }
};
window.deleteTx = id => {
  if (!confirmDlg('Hapus transaksi ini?')) return;
  try { Store.deleteTransaction(id); showSuccess('Transaksi dihapus'); loadAll(); } catch (e) { toast(e.message); }
};

// ---------- data & cadangan database ----------
function dbSummary(d) {
  const n = k => (Array.isArray(d[k]) ? d[k].length : 0);
  const prog = n('progress_entries') || n('progress');
  return `Karyawan: ${n('employees')}\nPekerjaan: ${n('jobs')}\nPenugasan: ${n('assignments')}\nCatatan progres: ${prog}\nBon/utang: ${n('loans')}\nTransaksi: ${n('transactions')}\nAkun owner/partner: ${n('partners')}\nMutasi saldo: ${n('partner_movements')}`;
}
$('#btnDbExport').onclick = () => {
  const stamp = new Date().toISOString().slice(0, 10);
  downloadBlob(new Blob([JSON.stringify(Store.exportDatabase(), null, 2)], { type: 'application/json' }), `keuangan-database-${stamp}.json`);
  showSuccess('Cadangan database diunduh — simpan file JSON ini baik-baik');
};
$('#dbImportFile').onchange = ev => {
  const file = ev.target.files[0]; if (!file) return;
  const rd = new FileReader();
  rd.onload = () => {
    try {
      const d = JSON.parse(rd.result);
      if (!confirmDlg(`Impor database dari file ini? SEMUA data yang ada di browser ini akan diganti dengan isi file:\n\n${dbSummary(d)}\n\nLanjutkan?`)) return;
      Store.importDatabase(d);
      showSuccess('Database dipulihkan'); loadAll();
    } catch (e) { toast('Gagal memulihkan: ' + e.message); }
    ev.target.value = '';
  };
  rd.readAsText(file);
};
$('#btnDbClear').onclick = () => {
  // Konfirmasi dua langkah: dua kali confirm() berurutan.
  if (!confirmDlg('Hapus SEMUA data (karyawan, pekerjaan, bon/utang, saldo owner/partner, dan buku kas) di browser ini? Sebaiknya ekspor cadangan database dulu.')) return;
  if (!confirmDlg('Yakin? Semua data akan hilang dan TIDAK bisa dikembalikan tanpa file cadangan.')) return;
  Store.clearAll(); showSuccess('Semua data dihapus'); loadAll();
};

// ---------- export: Excel (client-side, ExcelJS via CDN) ----------
const GREEN = '14532D', LIGHT = 'DCFCE7', STRIPE = 'F0FDF4';
function xStyleHeader(row) {
  row.eachCell(c => {
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF' + GREEN } };
    c.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
    c.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    c.border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };
  });
  row.height = 24;
}
function xStyleDataRow(row, i, moneyCols = []) {
  row.eachCell((c, col) => {
    c.border = { top: { style: 'thin', color: { argb: 'FFD1D5DB' } }, left: { style: 'thin', color: { argb: 'FFD1D5DB' } }, bottom: { style: 'thin', color: { argb: 'FFD1D5DB' } }, right: { style: 'thin', color: { argb: 'FFD1D5DB' } } };
    if (i % 2 === 0) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF' + STRIPE } };
    c.font = { size: 11 };
    if (moneyCols.includes(col)) c.numFmt = '#,##0';
  });
}
function xTitleBlock(ws, title, subtitle, lastCol = 'F') {
  ws.mergeCells(`A1:${lastCol}1`);
  const t = ws.getCell('A1'); t.value = title;
  t.font = { bold: true, size: 16, color: { argb: 'FF' + GREEN } };
  ws.mergeCells(`A2:${lastCol}2`);
  const s = ws.getCell('A2'); s.value = subtitle;
  s.font = { size: 11, color: { argb: 'FF6B7280' } };
  ws.getRow(1).height = 24; ws.getRow(2).height = 18;
}
function dateCell(s) { const d = new Date((s || todayStr()) + 'T00:00:00'); return isNaN(d) ? s : d; }

async function exportExcel() {
  if (typeof ExcelJS === 'undefined') { toast('Excel belum bisa dibuat: library ExcelJS gagal dimuat — periksa koneksi internet lalu coba lagi.'); return; }
  try {
    const bk = Store.exportData(month);
    const printDate = new Date().toLocaleDateString('id-ID', { day: '2-digit', month: 'long', year: 'numeric' });
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Manajemen Karyawan & Keuangan';

    // --- Ringkasan ---
    const ws = wb.addWorksheet('Ringkasan');
    ws.columns = [{ width: 32 }, { width: 24 }, { width: 24 }];
    xTitleBlock(ws, 'Ringkasan Keuangan', `Periode: ${monthLabel(month)}  •  Dicetak: ${printDate}`);
    ws.getRow(3).values = ['Keterangan', 'Jumlah (Rp)', 'Catatan'];
    xStyleHeader(ws.getRow(3));
    const sumRows = [
      ['Saldo awal bulan', bk.saldo_awal, 'Saldo sebelum periode'],
      ['Total pemasukan bulan ini', bk.masuk, 'Dari Buku Kas'],
      ['Total pengeluaran bulan ini', bk.keluar, 'Dari Buku Kas'],
      ['Saldo akhir bulan', bk.saldo_akhir, 'Saldo awal + masuk − keluar'],
      ['Total upah karyawan', bk.total_upah, 'Semua penugasan'],
      ['Upah sudah dibayar', bk.upah_lunas, 'Status lunas'],
      ['Upah belum dibayar', bk.upah_belum, 'Status belum lunas'],
      ['Bon & utang belum lunas', bk.loans.filter(l => !l.settled).reduce((s, l) => s + l.amount, 0), 'Bon + utang aktif'],
    ];
    sumRows.forEach((r, i) => { const row = ws.addRow(r); xStyleDataRow(row, i, [2]); row.getCell(2).numFmt = '#,##0'; });
    ws.views = [{ state: 'frozen', ySplit: 3 }];
    ws.autoFilter = { from: 'A3', to: 'C3' };

    // --- Buku Kas ---
    const wk = wb.addWorksheet('Buku Kas');
    wk.columns = [{ width: 14 }, { width: 34 }, { width: 18 }, { width: 18 }, { width: 18 }, { width: 18 }];
    xTitleBlock(wk, 'Buku Kas', `Periode: ${monthLabel(month)}  •  Dicetak: ${printDate}`);
    wk.getRow(3).values = ['Tanggal', 'Keterangan', 'Kategori', 'Masuk (Rp)', 'Keluar (Rp)', 'Saldo (Rp)'];
    xStyleHeader(wk.getRow(3));
    const firstData = 4;
    bk.kas.forEach((t, i) => {
      const row = wk.addRow([dateCell(t.date), t.description, t.category || '-', t.type === 'masuk' ? t.amount : 0, t.type === 'keluar' ? t.amount : 0, 0]);
      xStyleDataRow(row, i, [4, 5, 6]);
      const r = firstData + i;
      row.getCell(6).value = i === 0
        ? { formula: `${bk.saldo_awal}+D${r}-E${r}` }
        : { formula: `F${r - 1}+D${r}-E${r}` };
      row.getCell(1).numFmt = 'dd mmm yyyy';
    });
    const lastData = Math.max(firstData, firstData + bk.kas.length - 1);
    const tot = wk.addRow(['', 'TOTAL', '', { formula: `SUM(D${firstData}:D${lastData})` }, { formula: `SUM(E${firstData}:E${lastData})` }, bk.saldo_akhir]);
    tot.eachCell(c => { c.font = { bold: true, size: 11 }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF' + LIGHT } }; c.border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'double' }, right: { style: 'thin' } }; });
    tot.getCell(4).numFmt = '#,##0'; tot.getCell(5).numFmt = '#,##0'; tot.getCell(6).numFmt = '#,##0';
    wk.views = [{ state: 'frozen', ySplit: 3 }];
    wk.autoFilter = { from: 'A3', to: 'F3' };

    // --- Upah Karyawan ---
    const wu = wb.addWorksheet('Upah Karyawan');
    wu.columns = [{ width: 22 }, { width: 26 }, { width: 12 }, { width: 10 }, { width: 16 }, { width: 18 }, { width: 14 }, { width: 12 }, { width: 16 }];
    xTitleBlock(wu, 'Upah Karyawan', `Periode: ${monthLabel(month)}  •  Dicetak: ${printDate}`, 'I');
    wu.getRow(3).values = ['Karyawan', 'Pekerjaan', 'Mode', 'Jumlah', 'Tarif per Satuan (Rp)', 'Total Upah (Rp)', 'Status', 'Selesai', 'Target Pekerjaan'];
    xStyleHeader(wu.getRow(3));
    const uFirst = 4;
    bk.wages.forEach((a, i) => {
      const row = wu.addRow([a.employee_name, a.job_name, modeLabel(a.mode), a.qty, a.rate, { formula: `D${uFirst + i}*E${uFirst + i}` }, a.paid ? 'Lunas' : 'Belum dibayar', a.selesai, a.job_target || '-']);
      xStyleDataRow(row, i, [5, 6]);
      const sc = row.getCell(7);
      sc.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: a.paid ? 'FFDCFCE7' : 'FFFEE2E2' } };
      sc.font = { bold: true, color: { argb: a.paid ? 'FF166534' : 'FF991B1B' }, size: 11 };
    });
    const uLast = Math.max(uFirst, uFirst + bk.wages.length - 1);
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
    xTitleBlock(wl, 'Bon & Utang', `Periode: ${monthLabel(month)}  •  Dicetak: ${printDate}`);
    wl.getRow(3).values = ['Tanggal', 'Karyawan', 'Jenis', 'Pekerjaan', 'Jumlah (Rp)', 'Status', 'Keterangan'];
    xStyleHeader(wl.getRow(3));
    const lFirst = 4;
    bk.loans.forEach((l, i) => {
      const row = wl.addRow([dateCell(l.date), l.employee_name, l.kind === 'bon' ? 'Bon' : 'Utang', l.job_name || '-', l.amount, l.settled ? 'Lunas' : 'Belum lunas', l.note || '-']);
      xStyleDataRow(row, i, [5]);
      row.getCell(1).numFmt = 'dd mmm yyyy';
      const sc = row.getCell(6);
      sc.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: l.settled ? 'FFDCFCE7' : 'FFFEE2E2' } };
      sc.font = { bold: true, color: { argb: l.settled ? 'FF166534' : 'FF991B1B' }, size: 11 };
    });
    const lLast = Math.max(lFirst, lFirst + bk.loans.length - 1);
    const lt = wl.addRow(['', '', '', 'TOTAL BELUM LUNAS', { formula: `SUMIF(F${lFirst}:F${lLast},"Belum lunas",E${lFirst}:E${lLast})` }, '', '']);
    lt.eachCell(c => { c.font = { bold: true, size: 11 }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF' + LIGHT } }; });
    lt.getCell(5).numFmt = '#,##0';
    wl.views = [{ state: 'frozen', ySplit: 3 }];
    wl.autoFilter = { from: 'A3', to: 'G3' };

    // --- Saldo Partner ---
    const wp = wb.addWorksheet('Saldo Partner');
    wp.columns = [{ width: 22 }, { width: 12 }, { width: 18 }, { width: 18 }, { width: 18 }];
    xTitleBlock(wp, 'Saldo Partner', `Periode: ${monthLabel(month)}  •  Dicetak: ${printDate}`, 'E');
    wp.getRow(3).values = ['Akun', 'Tipe', 'Total Masuk (Rp)', 'Total Keluar (Rp)', 'Saldo (Rp)'];
    xStyleHeader(wp.getRow(3));
    const pFirst = 4;
    bk.partners.forEach((p, i) => {
      const row = wp.addRow([p.name, p.type === 'owner' ? 'Owner' : 'Partner', p.total_masuk, p.total_keluar, { formula: `C${pFirst + i}-D${pFirst + i}` }]);
      xStyleDataRow(row, i, [3, 4, 5]);
    });
    const pLast = Math.max(pFirst, pFirst + bk.partners.length - 1);
    const ptRow = wp.addRow(['TOTAL', '', { formula: `SUM(C${pFirst}:C${pLast})` }, { formula: `SUM(D${pFirst}:D${pLast})` }, { formula: `SUM(E${pFirst}:E${pLast})` }]);
    ptRow.eachCell(c => { c.font = { bold: true, size: 11 }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF' + LIGHT } }; });
    ptRow.getCell(3).numFmt = '#,##0'; ptRow.getCell(4).numFmt = '#,##0'; ptRow.getCell(5).numFmt = '#,##0';
    // Mutasi
    let mr = pLast + 3;
    wp.mergeCells(`A${mr}:E${mr}`);
    const mh = wp.getCell(`A${mr}`); mh.value = 'Mutasi Saldo Partner'; mh.font = { bold: true, size: 13, color: { argb: 'FF' + GREEN } };
    mr += 1;
    wp.getRow(mr).values = ['Tanggal', 'Akun', 'Jenis', 'Jumlah (Rp)', 'Tautan / Keterangan'];
    xStyleHeader(wp.getRow(mr));
    bk.partner_movements.forEach((m, i) => {
      const row = wp.addRow([dateCell(m.date), m.partner_name, m.kind === 'in' ? 'Masuk' : 'Keluar', m.amount, `${m.link_label}${m.note ? ' · ' + m.note : ''}`]);
      xStyleDataRow(row, i, [4]);
      row.getCell(1).numFmt = 'dd mmm yyyy';
    });
    wp.views = [{ state: 'frozen', ySplit: 3 }];
    wp.autoFilter = { from: 'A3', to: 'E3' };

    const buf = await wb.xlsx.writeBuffer();
    downloadBlob(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `pembukuan-${month}.xlsx`);
    showSuccess('Excel diunduh');
  } catch (e) { toast('Gagal membuat Excel: ' + e.message); }
}

// ---------- export: PDF (client-side, jsPDF via CDN) ----------
function exportPdf() {
  if (typeof window.jspdf === 'undefined' || !window.jspdf.jsPDF) { toast('PDF belum bisa dibuat: library jsPDF gagal dimuat — periksa koneksi internet lalu coba lagi.'); return; }
  try {
    const bk = Store.exportData(month);
    const printDate = new Date().toLocaleDateString('id-ID', { day: '2-digit', month: 'long', year: 'numeric' });
    const doc = new window.jspdf.jsPDF({ unit: 'pt', format: 'a4' });
    const W = doc.internal.pageSize.getWidth() - 80;
    const H = doc.internal.pageSize.getHeight();
    let y = 50;
    const checkPage = (need = 40) => { if (y + need > H - 60) { doc.addPage(); y = 50; } };
    const section = t => { checkPage(30); doc.setTextColor(20, 83, 45); doc.setFont('helvetica', 'bold'); doc.setFontSize(13); doc.text(t, 40, y); y += 14; };
    const line = () => { doc.setDrawColor(209, 213, 219); doc.setLineWidth(0.5); doc.line(40, y, 40 + W, y); y += 12; };
    const kv = (k, v) => { doc.setTextColor(55, 65, 81); doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.text(k, 40, y); doc.setTextColor(17, 24, 39); doc.setFont('helvetica', 'bold'); doc.text(v, 240, y); y += 16; };
    const fit = (s, w) => { s = String(s); while (s.length > 2 && doc.getTextWidth(s) > w - 8) s = s.slice(0, -1); return s; };
    const table = (heads, widths, rows) => {
      const x0 = 40, rh = 20;
      checkPage(rh + 20);
      doc.setFillColor(20, 83, 45); doc.rect(x0, y, W, rh, 'F');
      doc.setTextColor(255, 255, 255); doc.setFont('helvetica', 'bold'); doc.setFontSize(9);
      let x = x0;
      heads.forEach((h, i) => { doc.text(fit(h, widths[i]), x + 4, y + 13); x += widths[i]; });
      y += rh;
      rows.forEach((r, ri) => {
        checkPage(rh + 10);
        if (ri % 2 === 1) { doc.setFillColor(240, 253, 244); doc.rect(x0, y, W, rh, 'F'); }
        doc.setTextColor(17, 24, 39); doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
        let xx = x0;
        r.forEach((c, i) => { doc.text(fit(c, widths[i]), xx + 4, y + 13); xx += widths[i]; });
        y += rh;
      });
      y += 8;
    };

    doc.setTextColor(20, 83, 45); doc.setFont('helvetica', 'bold'); doc.setFontSize(20);
    doc.text('Pembukuan Keuangan', 40, y); y += 8;
    doc.setTextColor(107, 114, 128); doc.setFont('helvetica', 'normal'); doc.setFontSize(10);
    doc.text(`Periode: ${monthLabel(month)}  •  Dicetak: ${printDate}`, 40, y); y += 16;
    line();
    section('Ringkasan');
    kv('Saldo awal bulan', rupiah(bk.saldo_awal));
    kv('Total pemasukan bulan ini', rupiah(bk.masuk));
    kv('Total pengeluaran bulan ini', rupiah(bk.keluar));
    kv('Saldo akhir bulan', rupiah(bk.saldo_akhir));
    kv('Total upah karyawan', rupiah(bk.total_upah));
    kv('Upah sudah dibayar', rupiah(bk.upah_lunas));
    kv('Upah belum dibayar', rupiah(bk.upah_belum));
    kv('Bon & utang belum lunas', rupiah(bk.loans.filter(l => !l.settled).reduce((s, l) => s + l.amount, 0)));
    y += 6; line();
    section('Buku Kas');
    table(['Tanggal', 'Keterangan', 'Masuk', 'Keluar', 'Saldo'],
      [70, W - 70 - 90 * 3, 90, 90, 90],
      bk.kas.map(t => [t.date, t.description, t.type === 'masuk' ? rupiah(t.amount) : '-', t.type === 'keluar' ? rupiah(t.amount) : '-', rupiah(t.saldo_berjalan)]));
    doc.setTextColor(17, 24, 39); doc.setFont('helvetica', 'bold'); doc.setFontSize(10);
    doc.text(`Total masuk: ${rupiah(bk.masuk)}   •   Total keluar: ${rupiah(bk.keluar)}   •   Saldo akhir: ${rupiah(bk.saldo_akhir)}`, 40, y); y += 16;
    line();
    section('Upah Karyawan');
    table(['Karyawan', 'Pekerjaan', 'Hitungan', 'Progres', 'Total', 'Status'],
      [100, 110, 90, 70, 80, W - 450],
      bk.wages.map(a => [a.employee_name, a.job_name, `${a.qty} × ${rupiah(a.rate)}`, `${a.selesai}/${a.qty}`, rupiah(a.total), a.paid ? 'Lunas' : 'Belum dibayar']));
    doc.setTextColor(17, 24, 39); doc.setFont('helvetica', 'bold'); doc.setFontSize(10);
    doc.text(`Total upah: ${rupiah(bk.total_upah)}   •   Sudah dibayar: ${rupiah(bk.upah_lunas)}   •   Belum dibayar: ${rupiah(bk.upah_belum)}`, 40, y); y += 16;
    line();
    section('Bon & Utang');
    table(['Tanggal', 'Karyawan', 'Jenis', 'Jumlah', 'Status'],
      [80, 130, 70, 100, W - 380],
      bk.loans.map(l => [l.date, l.employee_name, l.kind === 'bon' ? 'Bon' : 'Utang', rupiah(l.amount), l.settled ? 'Lunas' : 'Belum lunas']));
    doc.setTextColor(17, 24, 39); doc.setFont('helvetica', 'bold'); doc.setFontSize(10);
    doc.text(`Total belum lunas: ${rupiah(bk.loans.filter(l => !l.settled).reduce((s, l) => s + l.amount, 0))}`, 40, y); y += 16;
    line();
    section('Saldo Partner');
    kv('Total saldo partner', rupiah(bk.partner_total_saldo));
    kv('Total masuk (semua akun)', rupiah(bk.partner_total_masuk));
    kv('Total keluar (semua akun)', rupiah(bk.partner_total_keluar));
    table(['Akun', 'Tipe', 'Masuk', 'Keluar', 'Saldo'],
      [110, 70, 90, 90, W - 360],
      bk.partners.map(p => [p.name, p.type === 'owner' ? 'Owner' : 'Partner', rupiah(p.total_masuk), rupiah(p.total_keluar), rupiah(p.saldo)]));
    section('Mutasi Saldo Partner');
    table(['Tanggal', 'Akun', 'Jenis', 'Jumlah', 'Tautan'],
      [80, 110, 60, 90, W - 340],
      bk.partner_movements.map(m => [m.date, m.partner_name, m.kind === 'in' ? 'Masuk' : 'Keluar', rupiah(m.amount), m.link_label]));
    doc.setTextColor(17, 24, 39); doc.setFont('helvetica', 'bold'); doc.setFontSize(10);
    doc.text(`Total saldo partner: ${rupiah(bk.partner_total_saldo)}`, 40, y);
    doc.save(`pembukuan-${month}.pdf`);
    showSuccess('PDF diunduh');
  } catch (e) { toast('Gagal membuat PDF: ' + e.message); }
}
$('#btnXlsx').onclick = exportExcel; $('#btnXlsx2').onclick = exportExcel;
$('#btnPdf').onclick = exportPdf; $('#btnPdf2').onclick = exportPdf;

// ---------- init ----------
document.querySelectorAll('input[type="date"]').forEach(i => { if (!i.value) i.value = todayStr(); });
renderMonth();
loadAll();

// Untuk pengujian di Node (tidak berpengaruh di browser)
if (typeof module !== 'undefined' && module.exports) module.exports = { Store, rupiah, monthName, exportExcel, exportPdf };
