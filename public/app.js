// Manajemen Karyawan & Keuangan — frontend (vanilla JS, tanpa build)
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const rupiah = n => 'Rp' + Number(n || 0).toLocaleString('id-ID');
// Angka desimal ala Indonesia: "10,5" -> 10.5 (Number("10,5") = NaN).
const parseDecimal = v => {
  if (v == null) return NaN;
  if (typeof v === 'number') return v;
  const s = String(v).trim().replace(',', '.');
  return s === '' ? NaN : Number(s);
};
const todayStr = () => new Date().toISOString().slice(0, 10);
let month = todayStr().slice(0, 7);
let loanFilter = 'semua';
let employees = [], jobs = [], assignments = [], loans = [], partners = [], movements = [];

const AVATAR_COLORS = ['#166534', '#0e7490', '#b45309', '#be185d', '#6d28d9', '#b91c1c', '#0369a1'];
const colorFor = name => AVATAR_COLORS[[...name].reduce((s, c) => s + c.charCodeAt(0), 0) % AVATAR_COLORS.length];
const initials = name => name.trim().split(/\s+/).slice(0, 2).map(w => w[0].toUpperCase()).join('');
const modeLabel = m => ({ pcs: 'per pcs', hari: 'per hari', jam: 'per jam', unit: 'borongan' }[m] || m);
const qtyLabel = m => ({ pcs: 'Ambil berapa pcs', hari: 'Berapa hari', jam: 'Berapa jam', unit: 'Berapa unit' }[m] || 'Jumlah');
const rateLabel = m => ({ pcs: 'Bayar per pcs (Rp)', hari: 'Bayar per hari (Rp)', jam: 'Bayar per jam (Rp)', unit: 'Bayar per unit (Rp)' }[m] || 'Tarif (Rp)');
const monthName = m => { const [y, mo] = m.split('-'); return ['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'][Number(mo) - 1] + ' ' + y; };

async function api(path, opts) {
  const r = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...opts });
  const t = await r.text();
  let j; try { j = JSON.parse(t); } catch { j = { error: t }; }
  if (!r.ok) throw new Error(j.error || ('Gagal: ' + r.status));
  return j;
}
function toast(msg) {
  const el = document.createElement('div'); el.className = 'toast'; el.textContent = msg;
  document.body.appendChild(el); setTimeout(() => el.remove(), 2600);
}
// Satu-satunya penanda sukses di seluruh aplikasi: toast + centang hijau beranimasi
// (garis SVG yang tergambar). Dipakai di semua jalur sukses; toast() polos hanya untuk error.
function showSuccess(msg) {
  const el = document.createElement('div'); el.className = 'toast toast-success';
  el.innerHTML = '<svg class="check" viewBox="0 0 24 24" aria-hidden="true"><circle class="check-circle" cx="12" cy="12" r="10"/><path class="check-mark" d="M7 12.5l3.2 3.2L17 9"/></svg><span></span>';
  el.querySelector('span').textContent = msg;
  document.body.appendChild(el); setTimeout(() => el.remove(), 2600);
}
function confirmDlg(msg) { return confirm(msg); }

// ---------- theme ----------
const themeBtn = $('#themeBtn');
function setTheme(t) { document.documentElement.dataset.theme = t; localStorage.setItem('keuangan-theme', t); themeBtn.textContent = t === 'dark' ? '☀️' : '🌙'; }
setTheme(localStorage.getItem('keuangan-theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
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
const exportXlsx = () => window.open('/api/export/excel?month=' + month, '_blank');
const exportPdf = () => window.open('/api/export/pdf?month=' + month, '_blank');
$('#btnXlsx').onclick = exportXlsx; $('#btnXlsx2').onclick = exportXlsx;
$('#btnPdf').onclick = exportPdf; $('#btnPdf2').onclick = exportPdf;

// ---------- load ----------
async function loadAll() {
  try {
    const [sum, emps, jbs, asg, loanData, tx, parts, mvs] = await Promise.all([
      api('/api/summary?month=' + month),
      api('/api/employees'),
      api('/api/jobs'),
      api('/api/assignments'),
      api('/api/loans?filter=' + loanFilter),
      api('/api/transactions?month=' + month),
      api('/api/partners'),
      api('/api/partner-movements'),
    ]);
    employees = emps; jobs = jbs; assignments = asg; loans = loanData.rows; partners = parts; movements = mvs;
    // dashboard
    $('#heroSaldo').textContent = rupiah(sum.saldo);
    $('#heroSaldo').classList.toggle('neg', sum.saldo < 0);
    $('#heroMasuk').textContent = rupiah(sum.masuk_bulan);
    $('#heroKeluar').textContent = rupiah(sum.keluar_bulan);
    $('#heroUpah').textContent = rupiah(sum.upah_belum_dibayar);
    $('#stKaryawan').textContent = sum.karyawan_aktif;
    $('#stJob').textContent = sum.pekerjaan_berjalan;
    $('#stBon').textContent = rupiah(sum.bon_belum_lunas);
    $('#stSaldoBulan').textContent = rupiah(sum.saldo_akhir_bulan);
    $('#stPartner').textContent = rupiah(sum.partners.total_balance);
    $('#partnerSummaryList').innerHTML = sum.partners.accounts.length ? sum.partners.accounts.map(p => `
      <div class="kv"><span>${p.name} <span class="chip ${p.type === 'owner' ? 'green' : 'amber'}">${p.type === 'owner' ? 'Owner' : 'Partner'}</span><br><small style="color:var(--muted)">Masuk ${rupiah(p.total_in)} • Keluar ${rupiah(p.total_out)}</small></span>
      <b>${rupiah(p.balance)}</b></div>`).join('')
      : '<div class="empty">Belum ada akun owner/partner.</div>';
    // unpaid wages
    const unpaid = assignments.filter(a => !a.paid);
    $('#unpaidList').innerHTML = unpaid.length ? unpaid.map(a => `
      <div class="kv"><span>${a.employee_name} — ${a.job_name}<br><small style="color:var(--muted)">${a.qty} × ${rupiah(a.rate)} (${modeLabel(a.mode)})</small></span>
      <span><b>${rupiah(a.total)}</b> <button class="btn small" onclick="markPaid(${a.id},1)">Tandai lunas</button></span></div>`).join('')
      : '<div class="empty">Tidak ada upah yang belum dibayar. 🎉</div>';
    const unpaidLoans = loans.filter(l => !l.settled);
    $('#unpaidLoanList').innerHTML = unpaidLoans.length ? unpaidLoans.map(l => `
      <div class="kv"><span>${l.employee_name} — ${l.kind === 'bon' ? 'Bon' : 'Utang'}${l.job_name ? ' · ' + l.job_name : ''}<br><small style="color:var(--muted)">${l.date}${l.note ? ' · ' + l.note : ''}</small></span>
      <span><b>${rupiah(l.amount)}</b> <button class="btn small" onclick="settleLoan(${l.id},1)">Tandai lunas</button></span></div>`).join('')
      : '<div class="empty">Tidak ada bon atau utang yang belum lunas.</div>';
    renderEmployees(); renderJobs(); renderLoans(loanData); renderKeuangan(tx); renderPartners();
    fillSelects();
  } catch (e) { toast(e.message); }
}

function fillSelects() {
  const active = employees.filter(e => e.active);
  const empOpts = active.map(e => `<option value="${e.id}">${e.name}</option>`).join('');
  $('#loanEmp').innerHTML = empOpts || '<option value="">— Belum ada karyawan —</option>';
  $('#assignEmp').innerHTML = empOpts || '<option value="">— Belum ada karyawan —</option>';
  $('#loanJob').innerHTML = '<option value="">— Tidak terkait pekerjaan —</option>' + jobs.map(j => `<option value="${j.id}">${j.name}</option>`).join('');
  $('#loanPartner').innerHTML = '<option value="">— Kas biasa (tidak dari saldo partner) —</option>' + partners.map(p => `<option value="${p.id}">${p.name} (${p.type === 'owner' ? 'Owner' : 'Partner'} · ${rupiah(p.balance)})</option>`).join('');
}
// Opsi "dibayar dari saldo partner" di form bon hanya relevan untuk bon.
$('#loanKind').onchange = () => { $('#loanPartnerRow').style.display = $('#loanKind').value === 'bon' ? '' : 'none'; };

// ---------- karyawan ----------
function renderEmployees() {
  $('#empList').innerHTML = employees.length ? employees.map(e => `
    <div class="card"><div class="emp-row">
      <div class="avatar" style="background:${colorFor(e.name)}">${initials(e.name)}</div>
      <div class="meta">
        <div class="name">${e.name} ${e.active ? '' : '<span class="chip grey">Nonaktif</span>'}</div>
        <div class="sub2">${e.jabatan || '—'} ${e.phone ? '• ' + e.phone : ''}</div>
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
$('#empForm').onsubmit = async ev => {
  ev.preventDefault();
  const f = new FormData(ev.target);
  try { await api('/api/employees', { method: 'POST', body: JSON.stringify({ name: f.get('name'), jabatan: f.get('jabatan'), phone: f.get('phone'), active: Number(f.get('active')) }) }); ev.target.reset(); showSuccess('Karyawan disimpan'); loadAll(); }
  catch (e) { toast(e.message); }
};
window.editEmployee = id => {
  const e = employees.find(x => x.id === id); if (!e) return;
  const f = $('#editEmpForm');
  f.id.value = e.id; f.name.value = e.name; f.jabatan.value = e.jabatan || ''; f.phone.value = e.phone || ''; f.active.value = e.active ? '1' : '0';
  $('#editEmpDlg').showModal();
};
$('#editEmpCancel').onclick = () => $('#editEmpDlg').close();
$('#editEmpForm').onsubmit = async ev => {
  ev.preventDefault();
  const f = new FormData(ev.target);
  try { await api('/api/employees/' + f.get('id'), { method: 'PUT', body: JSON.stringify({ name: f.get('name'), jabatan: f.get('jabatan'), phone: f.get('phone'), active: Number(f.get('active')) }) }); $('#editEmpDlg').close(); showSuccess('Karyawan diperbarui'); loadAll(); }
  catch (e) { toast(e.message); }
};
window.deleteEmployee = async id => {
  const e = employees.find(x => x.id === id);
  if (!confirmDlg(`Hapus karyawan ${e ? e.name : ''}? Penugasan, bon/utang, dan upahnya ikut terhapus.`)) return;
  try { await api('/api/employees/' + id, { method: 'DELETE' }); showSuccess('Karyawan dihapus'); loadAll(); } catch (e2) { toast(e2.message); }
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
        <div><b style="font-size:16px">${j.name}</b>
          <div class="sub2" style="color:var(--muted);font-size:13px">${j.client ? 'Klien: ' + j.client + ' • ' : ''}${j.date} • <span class="chip ${j.status === 'selesai' ? 'green' : 'amber'}">${j.status}</span>${target ? ` • 🎯 Target ${target} item` : ''}</div>
          ${j.description ? `<div style="font-size:13px;color:var(--muted);margin-top:4px">${j.description}</div>` : ''}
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
        <div class="kv"><span><b>${a.employee_name}</b> — ${a.qty} × ${rupiah(a.rate)} ${modeLabel(a.mode)}<br><small style="color:var(--muted)">Total ${rupiah(a.total)}</small></span>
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
$('#jobForm').onsubmit = async ev => {
  ev.preventDefault();
  const f = new FormData(ev.target);
  try { await api('/api/jobs', { method: 'POST', body: JSON.stringify({ name: f.get('name'), client: f.get('client'), description: f.get('description'), date: f.get('date') || todayStr(), status: f.get('status'), target_quantity: f.get('target_quantity') ? Number(f.get('target_quantity')) : null }) }); ev.target.reset(); showSuccess('Pekerjaan disimpan'); loadAll(); }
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
$('#editJobForm').onsubmit = async ev => {
  ev.preventDefault();
  const f = new FormData(ev.target);
  try {
    await api('/api/jobs/' + f.get('id'), { method: 'PUT', body: JSON.stringify({ name: f.get('name'), client: f.get('client'), description: f.get('description'), date: f.get('date'), status: f.get('status'), target_quantity: f.get('target_quantity') ? Number(f.get('target_quantity')) : null }) });
    $('#editJobDlg').close(); showSuccess('Pekerjaan diperbarui'); loadAll();
  } catch (e) { toast(e.message); }
};
window.toggleJobStatus = async id => {
  const j = jobs.find(x => x.id === id);
  try { await api('/api/jobs/' + id, { method: 'PUT', body: JSON.stringify({ status: j.status === 'selesai' ? 'berjalan' : 'selesai' }) }); showSuccess(j.status === 'selesai' ? 'Pekerjaan dibuka lagi' : 'Pekerjaan ditandai selesai'); loadAll(); } catch (e) { toast(e.message); }
};
window.deleteJob = async id => {
  const j = jobs.find(x => x.id === id);
  if (!confirmDlg(`Hapus pekerjaan "${j ? j.name : ''}"? Penugasan dan upahnya ikut terhapus.`)) return;
  try { await api('/api/jobs/' + id, { method: 'DELETE' }); showSuccess('Pekerjaan dihapus'); loadAll(); } catch (e) { toast(e.message); }
};
window.markPaid = async (id, paid) => {
  try { await api('/api/assignments/' + id, { method: 'PUT', body: JSON.stringify({ paid: !!paid }) }); showSuccess(paid ? 'Upah ditandai lunas — tercatat sebagai pengeluaran' : 'Status lunas dibatalkan'); loadAll(); }
  catch (e) { toast(e.message); }
};
window.deleteAssign = async id => {
  if (!confirmDlg('Hapus penugasan ini?')) return;
  try { await api('/api/assignments/' + id, { method: 'DELETE' }); showSuccess('Penugasan dihapus'); loadAll(); } catch (e) { toast(e.message); }
};

// ---------- progres harian ----------
async function refreshProgressDialog(assignmentId) {
  try {
    const p = await api('/api/assignments/' + assignmentId + '/progress');
    const a = assignments.find(x => x.id === assignmentId);
    $('#progressSummary').innerHTML = `<div style="font-size:13px">📦 Diambil <b>${a ? a.qty : ''}</b> • Selesai <b>${p.selesai}</b> • Sisa <b>${p.sisa}</b> (${p.persen}%)</div>
      <div class="progress"><div style="width:${p.persen}%"></div></div>`;
    $('#progressHistory').innerHTML = p.entries.length ? p.entries.map(e => `
      <div class="kv"><span>${e.date}<br><small style="color:var(--muted)">Selesai ${e.qty} item</small></span>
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
$('#progressForm').onsubmit = async ev => {
  ev.preventDefault();
  const f = new FormData(ev.target);
  const assignmentId = Number(f.get('assignment_id'));
  const qty = parseDecimal(f.get('qty'));
  if (!Number.isFinite(qty) || qty <= 0) { toast('Jumlah selesai harus lebih dari 0 (boleh pakai koma, contoh: 10,5)'); return; }
  try {
    await api('/api/assignments/' + assignmentId + '/progress', { method: 'POST', body: JSON.stringify({ date: f.get('date') || todayStr(), qty }) });
    f.qty.value = ''; showSuccess('Progres dicatat'); refreshProgressDialog(assignmentId); loadAll();
  } catch (e) { toast(e.message); }
};
window.deleteProgress = async (id, assignmentId) => {
  if (!confirmDlg('Hapus catatan progres ini?')) return;
  try { await api('/api/progress/' + id, { method: 'DELETE' }); showSuccess('Catatan progres dihapus'); refreshProgressDialog(assignmentId); loadAll(); }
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
$('#assignForm').onsubmit = async ev => {
  ev.preventDefault();
  const f = new FormData(ev.target);
  try {
    await api('/api/assignments', { method: 'POST', body: JSON.stringify({ job_id: Number(f.get('job_id')), employee_id: Number(f.get('employee_id')), mode: f.get('mode'), qty: Number(f.get('qty')), rate: Number(f.get('rate')) }) });
    $('#assignDlg').close(); showSuccess('Penugasan disimpan'); loadAll();
  } catch (e) { toast(e.message); }
};

// ---------- bon & utang ----------
function renderLoans(data) {
  $('#loanTotal').textContent = rupiah(data.total_belum_lunas);
  $('#loanBon').textContent = rupiah(data.bon_belum);
  $('#loanUtang').textContent = rupiah(data.utang_belum);
  $('#loanList').innerHTML = loans.length ? loans.map(l => `
    <div class="kv"><span><b>${l.employee_name}</b> — ${l.kind === 'bon' ? 'Bon' : 'Utang'}${l.job_name ? ' · ' + l.job_name : ''}<br>
    <small style="color:var(--muted)">${l.date}${l.note ? ' · ' + l.note : ''}</small></span>
    <span><b>${rupiah(l.amount)}</b> <span class="chip ${l.settled ? 'green' : 'red'}">${l.settled ? 'Lunas' : 'Belum lunas'}</span>
    ${l.settled ? `<button class="btn ghost small" onclick="settleLoan(${l.id},0)">Batalkan</button>` : `<button class="btn small" onclick="settleLoan(${l.id},1)">Tandai lunas</button>`}
    <button class="btn danger small" onclick="deleteLoan(${l.id})">✕</button></span></div>`).join('')
    : '<div class="empty">Belum ada catatan bon atau utang.</div>';
}
$$('#loanFilters button').forEach(b => b.onclick = () => {
  $$('#loanFilters button').forEach(x => x.classList.toggle('active', x === b));
  loanFilter = b.dataset.f; loadAll();
});
$('#loanForm').onsubmit = async ev => {
  ev.preventDefault();
  const f = new FormData(ev.target);
  try {
    await api('/api/loans', { method: 'POST', body: JSON.stringify({ employee_id: Number(f.get('employee_id')), kind: f.get('kind'), amount: Number(f.get('amount')), date: f.get('date') || todayStr(), job_id: f.get('job_id') ? Number(f.get('job_id')) : null, note: f.get('note'), partner_id: f.get('partner_id') ? Number(f.get('partner_id')) : null }) });
    ev.target.reset(); showSuccess('Catatan disimpan'); loadAll();
  } catch (e) { toast(e.message); }
};
window.settleLoan = async (id, settled) => {
  try { await api('/api/loans/' + id, { method: 'PUT', body: JSON.stringify({ settled: !!settled }) }); showSuccess(settled ? 'Ditandai lunas' : 'Status lunas dibatalkan'); loadAll(); } catch (e) { toast(e.message); }
};
window.deleteLoan = async id => {
  if (!confirmDlg('Hapus catatan ini?')) return;
  try { await api('/api/loans/' + id, { method: 'DELETE' }); showSuccess('Catatan dihapus'); loadAll(); } catch (e) { toast(e.message); }
};

// ---------- saldo owner & partner ----------
function renderPartners() {
  const totalIn = partners.reduce((s, p) => s + p.total_in, 0);
  const totalOut = partners.reduce((s, p) => s + p.total_out, 0);
  $('#partnerTotal').textContent = rupiah(totalIn - totalOut);
  $('#partnerIn').textContent = rupiah(totalIn);
  $('#partnerOut').textContent = rupiah(totalOut);
  const active = employees.filter(e => e.active);
  const empOpts = active.map(e => `<option value="${e.id}">${e.name}</option>`).join('') || '<option value="">— Belum ada karyawan —</option>';
  const jobOpts = jobs.map(j => `<option value="${j.id}">${j.name}</option>`).join('');
  $('#partnerList').innerHTML = partners.length ? partners.map(p => {
    const mvs = movements.filter(m => m.partner_id === p.id);
    return `<div class="card">
      <div class="job-head">
        <div><b style="font-size:16px">${p.name}</b>
          <div class="sub2" style="color:var(--muted);font-size:13px"><span class="chip ${p.type === 'owner' ? 'green' : 'amber'}">${p.type === 'owner' ? 'Owner' : 'Partner'}</span> • Masuk ${rupiah(p.total_in)} • Keluar ${rupiah(p.total_out)}</div>
        </div>
        <div style="display:flex;gap:6px;align-items:center">
          <b style="font-size:18px">${rupiah(p.balance)}</b>
          <button class="btn ghost small" onclick="editPartner(${p.id})">Edit</button>
          <button class="btn danger small" onclick="deletePartner(${p.id})">Hapus</button>
        </div>
      </div>
      <form onsubmit="return submitMovement(event, ${p.id})" style="margin-top:12px">
        <div class="form-row">
          <div><label>Jenis *</label><select name="kind"><option value="in">Tambah saldo (+)</option><option value="out">Kurangi saldo (−)</option></select></div>
          <div><label>Jumlah (Rp) *</label><input name="amount" inputmode="decimal" required placeholder="cth: 1000000 (boleh pakai koma, 10,5)"></div>
        </div>
        <div class="form-row">
          <div><label>Tanggal</label><input type="date" name="date" value="${todayStr()}"></div>
          <div><label>Tautkan ke</label><select name="link_type" onchange="toggleMvLink(this)"><option value="">— Tidak ditautkan —</option><option value="bon">Bon karyawan</option><option value="job">Pekerjaan</option></select></div>
        </div>
        <div class="form-row mv-link-bon" style="display:none">
          <div><label>Karyawan *</label><select name="employee_id">${empOpts}</select></div>
          <div><label>Pekerjaan (opsional)</label><select name="bon_job_id"><option value="">— Tidak terkait pekerjaan —</option>${jobOpts}</select></div>
        </div>
        <div class="form-row mv-link-job" style="display:none">
          <div><label>Pekerjaan *</label><select name="job_job_id">${jobOpts || '<option value="">— Belum ada pekerjaan —</option>'}</select></div>
          <div></div>
        </div>
        <label>Keterangan</label><input name="note" placeholder="cth: Setoran modal awal">
        <div class="dlg-actions"><button class="btn small" type="submit">+ Catat pergerakan</button></div>
      </form>
      <h2 style="margin-top:16px">Pergerakan saldo</h2>
      ${mvs.length ? mvs.map(m => `
        <div class="kv"><span><b style="color:${m.kind === 'in' ? 'var(--green2)' : 'var(--red)'}">${m.kind === 'in' ? '+' : '−'} ${rupiah(m.amount)}</b>${m.link_label ? ' · ' + m.link_label : ''}<br><small style="color:var(--muted)">${m.date}${m.note ? ' · ' + m.note : ''}</small></span>
        <span><button class="btn ghost small" onclick="openEditMovement(${m.id})">Edit</button>
        <button class="btn danger small" onclick="deleteMovement(${m.id})">✕</button></span></div>`).join('')
        : '<div class="empty">Belum ada pergerakan saldo di akun ini.</div>'}
    </div>`;
  }).join('') : '<div class="card"><div class="empty">Belum ada akun. Buat akun owner atau partner di atas.</div></div>';
}
window.toggleMvLink = sel => {
  const form = sel.closest('form'); if (!form) return;
  const v = sel.value;
  const bon = form.querySelector('.mv-link-bon'), job = form.querySelector('.mv-link-job');
  if (bon) bon.style.display = v === 'bon' ? '' : 'none';
  if (job) job.style.display = v === 'job' ? '' : 'none';
};
window.submitMovement = async (ev, partnerId) => {
  ev.preventDefault();
  const f = new FormData(ev.target);
  const amount = parseDecimal(f.get('amount'));
  if (!Number.isFinite(amount) || amount <= 0) { toast('Jumlah harus lebih dari 0 (boleh pakai koma, contoh: 10,5)'); return false; }
  const linkType = f.get('link_type') || '';
  const body = { kind: f.get('kind'), amount, date: f.get('date') || todayStr(), note: f.get('note') || '', link_type: linkType || null };
  if (linkType === 'bon') {
    body.employee_id = Number(f.get('employee_id'));
    if (f.get('bon_job_id')) body.job_id = Number(f.get('bon_job_id'));
  } else if (linkType === 'job') {
    body.job_id = Number(f.get('job_job_id'));
  }
  try {
    await api('/api/partners/' + partnerId + '/movements', { method: 'POST', body: JSON.stringify(body) });
    showSuccess(linkType === 'bon' ? 'Saldo dikurangi — bon karyawan tercatat' : 'Pergerakan saldo dicatat');
    loadAll();
  } catch (e) { toast(e.message); }
  return false;
};
$('#partnerForm').onsubmit = async ev => {
  ev.preventDefault();
  const f = new FormData(ev.target);
  try { await api('/api/partners', { method: 'POST', body: JSON.stringify({ name: f.get('name'), type: f.get('type') }) }); ev.target.reset(); showSuccess('Akun saldo disimpan'); loadAll(); }
  catch (e) { toast(e.message); }
};
window.editPartner = id => {
  const p = partners.find(x => x.id === id); if (!p) return;
  const f = $('#editPartnerForm');
  f.id.value = p.id; f.name.value = p.name; f.type.value = p.type;
  $('#editPartnerDlg').showModal();
};
$('#editPartnerCancel').onclick = () => $('#editPartnerDlg').close();
$('#editPartnerForm').onsubmit = async ev => {
  ev.preventDefault();
  const f = new FormData(ev.target);
  try { await api('/api/partners/' + f.get('id'), { method: 'PUT', body: JSON.stringify({ name: f.get('name'), type: f.get('type') }) }); $('#editPartnerDlg').close(); showSuccess('Akun saldo diperbarui'); loadAll(); }
  catch (e) { toast(e.message); }
};
window.deletePartner = async id => {
  const p = partners.find(x => x.id === id);
  if (!confirmDlg(`Hapus akun "${p ? p.name : ''}"? Semua pergerakan saldonya dan bon yang dibayar dari akun ini ikut terhapus.`)) return;
  try { await api('/api/partners/' + id, { method: 'DELETE' }); showSuccess('Akun saldo dihapus'); loadAll(); } catch (e) { toast(e.message); }
};
function toggleEditMvLink() {
  const v = $('#editMvLink').value;
  $('#editMvBonRow').style.display = v === 'bon' ? '' : 'none';
  $('#editMvJobRow').style.display = v === 'job' ? '' : 'none';
}
$('#editMvLink').onchange = toggleEditMvLink;
window.openEditMovement = id => {
  const m = movements.find(x => x.id === id); if (!m) return;
  const p = partners.find(x => x.id === m.partner_id);
  const f = $('#editMvForm');
  f.id.value = m.id; f.kind.value = m.kind; f.amount.value = m.amount;
  f.date.value = m.date || ''; f.note.value = m.note || '';
  $('#editMvPartner').textContent = p ? `Akun: ${p.name} (${p.type === 'owner' ? 'Owner' : 'Partner'})` : '';
  const active = employees.filter(e => e.active);
  $('#editMvEmp').innerHTML = active.map(e => `<option value="${e.id}">${e.name}</option>`).join('') || '<option value="">— Belum ada karyawan —</option>';
  $('#editMvBonJob').innerHTML = '<option value="">— Tidak terkait pekerjaan —</option>' + jobs.map(j => `<option value="${j.id}">${j.name}</option>`).join('');
  $('#editMvJob').innerHTML = jobs.map(j => `<option value="${j.id}">${j.name}</option>`).join('') || '<option value="">— Belum ada pekerjaan —</option>';
  $('#editMvLink').value = m.link_type || '';
  if (m.employee_id) $('#editMvEmp').value = String(m.employee_id);
  if (m.job_id) { $('#editMvBonJob').value = String(m.job_id); $('#editMvJob').value = String(m.job_id); }
  toggleEditMvLink();
  $('#editMvDlg').showModal();
};
$('#editMvCancel').onclick = () => $('#editMvDlg').close();
$('#editMvForm').onsubmit = async ev => {
  ev.preventDefault();
  const f = new FormData(ev.target);
  const amount = parseDecimal(f.get('amount'));
  if (!Number.isFinite(amount) || amount <= 0) { toast('Jumlah harus lebih dari 0 (boleh pakai koma, contoh: 10,5)'); return; }
  const linkType = $('#editMvLink').value;
  const body = { kind: f.get('kind'), amount, date: f.get('date') || todayStr(), note: f.get('note') || '', link_type: linkType || null, employee_id: null, job_id: null };
  if (linkType === 'bon') {
    body.employee_id = Number($('#editMvEmp').value);
    const bj = $('#editMvBonJob').value; if (bj) body.job_id = Number(bj);
  } else if (linkType === 'job') {
    body.job_id = Number($('#editMvJob').value);
  }
  try {
    await api('/api/partner-movements/' + f.get('id'), { method: 'PUT', body: JSON.stringify(body) });
    $('#editMvDlg').close(); showSuccess('Pergerakan saldo diperbarui'); loadAll();
  } catch (e) { toast(e.message); }
};
window.deleteMovement = async id => {
  if (!confirmDlg('Hapus pergerakan ini? Bon yang tertaut (kalau ada) ikut terhapus.')) return;
  try { await api('/api/partner-movements/' + id, { method: 'DELETE' }); showSuccess('Pergerakan saldo dihapus'); loadAll(); } catch (e) { toast(e.message); }
};

// ---------- keuangan ----------
function renderKeuangan(tx) {
  $('#bkAwal').textContent = rupiah(tx.saldo_awal);
  $('#bkMasuk').textContent = rupiah(tx.masuk);
  $('#bkKeluar').textContent = rupiah(tx.keluar);
  $('#bkAkhir').textContent = rupiah(tx.saldo_akhir);
  $('#txBody').innerHTML = tx.kas.length ? tx.kas.map(t => `
    <tr><td>${t.date}</td><td>${t.description}<br><small style="color:var(--muted)">${t.category || ''}${t.source === 'upah' ? ' • Upah otomatis' : ''}</small></td>
    <td style="color:var(--green2);font-weight:700">${t.type === 'masuk' ? rupiah(t.amount) : '—'}</td>
    <td style="color:var(--red);font-weight:700">${t.type === 'keluar' ? rupiah(t.amount) : '—'}</td>
    <td><b>${rupiah(t.saldo_berjalan)}</b></td>
    <td>${t.source === 'manual' ? `<button class="btn danger small" onclick="deleteTx(${t.id})">✕</button>` : ''}</td></tr>`).join('')
    : '<tr><td colspan="6" style="text-align:center;color:var(--muted)">Belum ada transaksi bulan ini.</td></tr>';
}
$('#txForm').onsubmit = async ev => {
  ev.preventDefault();
  const f = new FormData(ev.target);
  try {
    await api('/api/transactions', { method: 'POST', body: JSON.stringify({ date: f.get('date') || todayStr(), type: f.get('type'), category: f.get('category'), description: f.get('description'), amount: Number(f.get('amount')) }) });
    ev.target.reset(); showSuccess('Transaksi disimpan'); loadAll();
  } catch (e) { toast(e.message); }
};
window.deleteTx = async id => {
  if (!confirmDlg('Hapus transaksi ini?')) return;
  try { await api('/api/transactions/' + id, { method: 'DELETE' }); showSuccess('Transaksi dihapus'); loadAll(); } catch (e) { toast(e.message); }
};

// ---------- data & cadangan database ----------
function downloadBlob(blob, filename) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = filename;
  document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
function dbSummary(d) {
  const n = k => (Array.isArray(d[k]) ? d[k].length : 0);
  return `Karyawan: ${n('employees')}\nPekerjaan: ${n('jobs')}\nPenugasan: ${n('assignments')}\nCatatan progres: ${n('progress_entries')}\nBon/utang: ${n('loans')}\nTransaksi: ${n('transactions')}\nAkun partner: ${n('partners')}\nPergerakan saldo: ${n('partner_movements')}`;
}
$('#btnDbExport').onclick = async () => {
  try {
    const r = await fetch('/api/database/export');
    if (!r.ok) throw new Error('Gagal mengunduh cadangan');
    const blob = await r.blob();
    const stamp = new Date().toISOString().slice(0, 10);
    downloadBlob(blob, `keuangan-database-${stamp}.json`);
    showSuccess('Cadangan database diunduh — simpan file JSON ini baik-baik');
  } catch (e) { toast(e.message); }
};
$('#dbImportFile').onchange = ev => {
  const file = ev.target.files[0]; if (!file) return;
  const rd = new FileReader();
  rd.onload = async () => {
    try {
      const d = JSON.parse(rd.result);
      if (!confirmDlg(`Impor database dari file ini? SEMUA data yang ada sekarang akan diganti dengan isi file:\n\n${dbSummary(d)}\n\nLanjutkan?`)) return;
      const res = await api('/api/database/import', { method: 'POST', body: JSON.stringify(d) });
      showSuccess('Database dipulihkan'); loadAll();
    } catch (e) { toast('Gagal memulihkan: ' + e.message); }
    ev.target.value = '';
  };
  rd.readAsText(file);
};
$('#btnDbClear').onclick = async () => {
  // Konfirmasi dua langkah: dua kali confirm() berurutan.
  if (!confirmDlg('Hapus SEMUA data (karyawan, pekerjaan, penugasan, progres, bon/utang, dan buku kas)? Sebaiknya ekspor cadangan database dulu.')) return;
  if (!confirmDlg('Yakin? Semua data akan hilang dan TIDAK bisa dikembalikan tanpa file cadangan.')) return;
  try { await api('/api/database/clear', { method: 'POST' }); showSuccess('Semua data dihapus'); loadAll(); }
  catch (e) { toast(e.message); }
};

// ---------- init ----------
document.querySelectorAll('input[type="date"]').forEach(i => { if (!i.value) i.value = todayStr(); });
renderMonth();
loadAll();
