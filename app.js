// ============ STATE ============
const STORAGE_KEY = 'trip-splitter-v1';
const SETTINGS_KEY = 'trip-settings-v1';

let state = { trips: [] };
let screen = { name: 'list', tripId: null, tab: 'summary' };
let settings = { fontSize: 'medium' };

const FONT_SIZES = { small: '16px', medium: '18px', large: '22px' };

const DEFAULT_CATEGORIES = [
  { id: 'food', name: 'Ăn uống', type: 'shared' },
  { id: 'stay', name: 'Ở', type: 'shared' },
  { id: 'transport', name: 'Đi lại', type: 'shared' },
  { id: 'fun', name: 'Giải trí', type: 'shared' },
  { id: 'shop', name: 'Mua sắm chung', type: 'shared' },
  { id: 'personal', name: 'Cá nhân / Quà', type: 'personal' },
];

// ============ HELPERS ============
const uid = () => Math.random().toString(36).slice(2, 10);
const fmt = (n) => Math.round(n).toLocaleString('vi-VN') + 'đ';
const esc = (s) => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

function save() { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); }
function load() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) state = JSON.parse(raw);
  } catch (e) { console.error(e); }
}
function saveSettings() {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  document.documentElement.style.setProperty('--font-size', FONT_SIZES[settings.fontSize]);
}
function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) settings = JSON.parse(raw);
  } catch (e) {}
  document.documentElement.style.setProperty('--font-size', FONT_SIZES[settings.fontSize]);
}

const getTrip = (id) => state.trips.find(t => t.id === id);

// ============ DOMAIN LOGIC ============
function totalShared(trip) {
  return trip.expenses.filter(e => e.splitType === 'shared').reduce((s, e) => s + e.amountInBase, 0);
}
function avgPerPerson(trip) {
  return trip.totalPeople ? totalShared(trip) / trip.totalPeople : 0;
}
function categorySummary(trip) {
  const shared = trip.expenses.filter(e => e.splitType === 'shared');
  const map = {};
  shared.forEach(e => { map[e.categoryId] = (map[e.categoryId] || 0) + e.amountInBase; });
  return trip.categories
    .filter(c => c.type === 'shared')
    .map(c => {
      const total = map[c.id] || 0;
      return { categoryId: c.id, categoryName: c.name, total, perPerson: trip.totalPeople ? total / trip.totalPeople : 0 };
    })
    .filter(r => r.total > 0);
}
function personalExpenses(trip) {
  return trip.expenses.filter(e => e.splitType === 'personal');
}
function computeBalances(trip) {
  const avg = avgPerPerson(trip);
  const paidMap = {};
  trip.expenses.filter(e => e.splitType === 'shared').forEach(e => {
    paidMap[e.paidByRepId] = (paidMap[e.paidByRepId] || 0) + e.amountInBase;
  });
  const rows = trip.representatives.map(r => {
    const paid = paidMap[r.id] || 0;
    const owed = r.memberCount * avg;
    return { repId: r.id, name: r.name, memberCount: r.memberCount, paid, owed, balance: paid - owed };
  });
  const declared = trip.representatives.reduce((s, r) => s + r.memberCount, 0);
  const remaining = trip.totalPeople - declared;
  if (remaining > 0) {
    const owed = remaining * avg;
    rows.push({ repId: 'remaining', name: 'Người còn lại', memberCount: remaining, paid: 0, owed, balance: -owed, isVirtual: true });
  }
  return rows;
}
function settle(balances) {
  const creditors = balances.filter(b => b.balance > 0.5).map(b => ({ name: b.name, amt: b.balance })).sort((a, b) => b.amt - a.amt);
  const debtors = balances.filter(b => b.balance < -0.5).map(b => ({ name: b.name, amt: -b.balance })).sort((a, b) => b.amt - a.amt);
  const txs = [];
  let i = 0, j = 0;
  while (i < creditors.length && j < debtors.length) {
    const pay = Math.min(creditors[i].amt, debtors[j].amt);
    txs.push({ from: debtors[j].name, to: creditors[i].name, amount: pay });
    creditors[i].amt -= pay;
    debtors[j].amt -= pay;
    if (creditors[i].amt < 0.5) i++;
    if (debtors[j].amt < 0.5) j++;
  }
  return txs;
}

// ============ SCREENS ============
function render() {
  const app = document.getElementById('app');
  app.innerHTML = renderSettingsButton() + (screen.name === 'list' ? renderList()
    : screen.name === 'detail' ? renderDetail()
    : renderSummary());
  bindEvents();
}

function renderSettingsButton() {
  return `<button class="settings-btn" data-action="open-settings" aria-label="Cài đặt">⚙️</button>`;
}

function renderSettingsModal() {
  const modal = document.createElement('div');
  modal.className = 'modal-overlay';
  modal.innerHTML = `
    <div class="modal" onclick="event.stopPropagation()">
      <h2>Cài đặt</h2>
      <p style="font-weight:600;margin-top:12px">Cỡ chữ</p>
      <div class="size-options">
        ${['small', 'medium', 'large'].map(s => `
          <button class="size-opt ${settings.fontSize === s ? 'active' : ''}" data-action="set-size" data-size="${s}">
            ${s === 'small' ? 'Nhỏ' : s === 'medium' ? 'Vừa' : 'To'}
          </button>
        `).join('')}
      </div>
      <p class="sub">Xem trước: Đây là chữ cỡ ${settings.fontSize === 'small' ? 'nhỏ' : settings.fontSize === 'medium' ? 'vừa' : 'to'}</p>
      <button class="btn mt" data-action="close-settings">Đóng</button>
    </div>`;
  modal.onclick = () => modal.remove();
  document.body.appendChild(modal);
}

// ---------- LIST SCREEN ----------
function renderList() {
  return `
    <div class="app">
      <h1>🧳 Trip Splitter</h1>
      <div class="card">
        <h2>Chuyến đi mới</h2>
        <input id="new-name" placeholder="Tên chuyến đi" />
        <div class="row mt">
          <input id="new-people" type="number" inputmode="numeric" placeholder="Số người" />
          <input id="new-cur" placeholder="Tiền tệ" value="VND" />
        </div>
        <button class="btn mt" data-action="create-trip">Tạo chuyến đi</button>
      </div>
      ${state.trips.length === 0 ? '<p class="empty">Chưa có chuyến đi nào</p>' : state.trips.map(t => `
        <div class="item">
          <div style="cursor:pointer" data-action="open-trip" data-id="${t.id}">
            <div style="font-weight:700;color:var(--p700)">${esc(t.name)}</div>
            <div class="sub">${t.totalPeople} người · ${esc(t.baseCurrency)}</div>
          </div>
          <button class="icon-btn" data-action="delete-trip" data-id="${t.id}" aria-label="Xóa">🗑️</button>
        </div>
      `).join('')}
    </div>`;
}

// ---------- DETAIL SCREEN ----------
function renderDetail() {
  const trip = getTrip(screen.tripId);
  if (!trip) return '<div class="app"><p>Không tìm thấy</p></div>';
  const declared = trip.representatives.reduce((s, r) => s + r.memberCount, 0);
  const remaining = trip.totalPeople - declared;

  return `
    <div class="app">
      <button class="back" data-action="go-list">← Danh sách</button>
      <h1>${esc(trip.name)}</h1>
      <p style="text-align:center;color:var(--p500);margin-bottom:16px">${trip.totalPeople} người · ${esc(trip.baseCurrency)} · Chưa khai: ${remaining}</p>

      <div class="card">
        <h2>Đại diện chi tiêu</h2>
        <input id="rep-name" placeholder="Tên đại diện (vd: Mẹ An)" />
        <div class="row mt">
          <input id="rep-count" type="number" inputmode="numeric" min="1" value="1" placeholder="Số người" />
          <button class="btn" data-action="add-rep">Thêm</button>
        </div>
        <div class="mt">
          ${trip.representatives.length === 0 ? '<p class="empty">Chưa có đại diện</p>' : trip.representatives.map(r => `
            <div class="item">
              <div>
                <span style="font-weight:600">${esc(r.name)}</span>
                <span class="sub"> · ${r.memberCount} người (${r.type === 'subgroup' ? 'đoàn nhỏ' : 'cá nhân'})</span>
              </div>
              <button class="icon-btn" data-action="delete-rep" data-rep-id="${r.id}" aria-label="Xóa">✕</button>
            </div>
          `).join('')}
        </div>
      </div>

      ${trip.representatives.length > 0 ? renderExpenseForm(trip) : ''}

      <div class="card">
        <h2>Lịch sử chi tiêu (${trip.expenses.length})</h2>
        ${trip.expenses.length === 0 ? '<p class="empty">Chưa có khoản chi nào</p>' : trip.expenses.map(e => {
          const rep = trip.representatives.find(r => r.id === e.paidByRepId);
          const cat = trip.categories.find(c => c.id === e.categoryId);
          return `
            <div class="item">
              <div style="flex:1">
                <div style="font-weight:600">${cat?.name || '?'} · ${fmt(e.amountInBase)}</div>
                <div class="sub">${e.date} · ${esc(rep?.name || '?')}${e.splitType === 'personal' ? ' · cá nhân' : ''}${e.note ? ' · ' + esc(e.note) : ''}</div>
              </div>
              <button class="icon-btn" data-action="delete-expense" data-exp-id="${e.id}" aria-label="Xóa">✕</button>
            </div>
          `;
        }).join('')}
      </div>

      <button class="btn" style="font-size:1.1rem;padding:16px" data-action="go-summary">Xem tổng kết →</button>
    </div>`;
}

function renderExpenseForm(trip) {
  const firstCat = trip.categories[0];
  return `
    <div class="card">
      <h2>Thêm khoản chi</h2>
      <input id="exp-amount" type="number" inputmode="decimal" placeholder="Số tiền" />
      <div class="row mt">
        <input id="exp-cur" value="${esc(trip.baseCurrency)}" placeholder="Tiền tệ" />
        <input id="exp-rate" type="number" inputmode="decimal" value="1" placeholder="Tỷ giá" />
      </div>
      <select id="exp-cat" class="mt">
        ${trip.categories.map(c => `<option value="${c.id}">${esc(c.name)}${c.type === 'personal' ? ' (cá nhân)' : ''}</option>`).join('')}
      </select>
      <select id="exp-paidby" class="mt">
        ${trip.representatives.map(r => `<option value="${r.id}">${esc(r.name)} (${r.memberCount} người)</option>`).join('')}
      </select>
      <input id="exp-date" type="date" class="mt" value="${new Date().toISOString().slice(0, 10)}" />
      <input id="exp-note" placeholder="Ghi chú (tùy chọn)" class="mt" />
      <button class="btn mt" data-action="add-expense">Thêm khoản chi</button>
    </div>`;
}

// ---------- SUMMARY SCREEN ----------
function renderSummary() {
  const trip = getTrip(screen.tripId);
  if (!trip) return '<div class="app"><p>Không tìm thấy</p></div>';

  return `
    <div class="app">
      <button class="back" data-action="go-detail">← Quay lại</button>
      <h1>Tổng kết</h1>
      <p style="text-align:center;color:var(--p500);margin-bottom:16px">${esc(trip.name)}</p>

      <div class="tabs">
        <button class="tab ${screen.tab === 'summary' ? 'active' : ''}" data-action="set-tab" data-tab="summary">Tổng quan</button>
        <button class="tab ${screen.tab === 'settle' ? 'active' : ''}" data-action="set-tab" data-tab="settle">Ai trả ai</button>
        <button class="tab ${screen.tab === 'personal' ? 'active' : ''}" data-action="set-tab" data-tab="personal">Cá nhân</button>
      </div>

      ${screen.tab === 'summary' ? renderSummaryTab(trip)
        : screen.tab === 'settle' ? renderSettleTab(trip)
        : renderPersonalTab(trip)}
    </div>`;
}

function renderSummaryTab(trip) {
  const rows = categorySummary(trip);
  const total = totalShared(trip);
  const avg = avgPerPerson(trip);
  return `
    <h3>Chi phí theo hạng mục</h3>
    <div class="tbl-wrap">
      <table>
        <thead><tr><th>Hạng mục</th><th class="right">Tổng chi</th><th class="right">/người</th></tr></thead>
        <tbody>
          ${rows.map(r => `<tr><td>${esc(r.categoryName)}</td><td class="right">${fmt(r.total)}</td><td class="right" style="color:var(--p700);font-weight:600">${fmt(r.perPerson)}</td></tr>`).join('')}
          <tr class="total-row"><td>TỔNG</td><td class="right">${fmt(total)}</td><td class="right" style="font-size:1.1rem">${fmt(avg)}</td></tr>
        </tbody>
      </table>
    </div>
    <p style="text-align:center;margin-top:12px;color:var(--p600);font-size:1.1rem"><strong>Trung bình mỗi người: ${fmt(avg)}</strong></p>`;
}

function renderSettleTab(trip) {
  const balances = computeBalances(trip);
  const txs = settle(balances);
  return `
    <h3>Công nợ theo đại diện</h3>
    <div class="tbl-wrap">
      <table>
        <thead><tr><th>Đại diện</th><th class="right">Ng</th><th class="right">Đã trả</th><th class="right">Chịu</th><th class="right">Balance</th></tr></thead>
        <tbody>
          ${balances.map(b => `<tr class="${b.isVirtual ? 'muted' : ''}">
            <td>${esc(b.name)}</td>
            <td class="right">${b.memberCount}</td>
            <td class="right">${fmt(b.paid)}</td>
            <td class="right">${fmt(b.owed)}</td>
            <td class="right ${b.balance >= 0 ? 'pos' : 'neg'}">${b.balance >= 0 ? '+' : ''}${fmt(b.balance)}</td>
          </tr>`).join('')}
        </tbody>
      </table>
    </div>

    <h3 class="mt">Ai trả ai</h3>
    ${txs.length === 0 ? '<p class="empty">Không có giao dịch cần settle 🎉</p>' : `
    <div class="tbl-wrap">
      <table>
        <thead><tr><th>Từ</th><th>Đến</th><th class="right">Số tiền</th></tr></thead>
        <tbody>
          ${txs.map(tx => `<tr><td>${esc(tx.from)}</td><td>${esc(tx.to)}</td><td class="right pos">${fmt(tx.amount)}</td></tr>`).join('')}
        </tbody>
      </table>
    </div>`}`;
}

function renderPersonalTab(trip) {
  const list = personalExpenses(trip);
  const repMap = Object.fromEntries(trip.representatives.map(r => [r.id, r.name]));
  return `
    <h3>Chi cá nhân / Mua quà</h3>
    ${list.length === 0 ? '<p class="empty">Chưa có khoản nào</p>' : `
    <div class="tbl-wrap">
      <table>
        <thead><tr><th>Người</th><th>Ngày</th><th class="right">Số tiền</th><th>Ghi chú</th></tr></thead>
        <tbody>
          ${list.map(e => `<tr>
            <td>${esc(repMap[e.paidByRepId] || '—')}</td>
            <td>${e.date}</td>
            <td class="right">${fmt(e.amountInBase)}</td>
            <td>${esc(e.note || '')}</td>
          </tr>`).join('')}
        </tbody>
      </table>
    </div>`}`;
}

// ============ ACTIONS ============
function createTrip() {
  const name = document.getElementById('new-name').value.trim();
  const people = parseInt(document.getElementById('new-people').value) || 0;
  const cur = document.getElementById('new-cur').value.trim().toUpperCase() || 'VND';
  if (!name || people < 1) return alert('Nhập tên và số người');
  state.trips.push({
    id: uid(), name, totalPeople: people, baseCurrency: cur,
    representatives: [], categories: [...DEFAULT_CATEGORIES], expenses: [],
  });
  save(); render();
}

function addRep() {
  const trip = getTrip(screen.tripId);
  const name = document.getElementById('rep-name').value.trim();
  const count = parseInt(document.getElementById('rep-count').value) || 1;
  if (!name) return alert('Nhập tên đại diện');
  trip.representatives.push({
    id: uid(), name, memberCount: count,
    type: count > 1 ? 'subgroup' : 'solo',
  });
  save(); render();
}

function addExpense() {
  const trip = getTrip(screen.tripId);
  const amount = parseFloat(document.getElementById('exp-amount').value);
  const cur = document.getElementById('exp-cur').value.trim().toUpperCase() || trip.baseCurrency;
  const rate = parseFloat(document.getElementById('exp-rate').value) || 1;
  const categoryId = document.getElementById('exp-cat').value;
  const paidByRepId = document.getElementById('exp-paidby').value;
  const date = document.getElementById('exp-date').value;
  const note = document.getElementById('exp-note').value.trim();
  if (!amount || !paidByRepId) return alert('Nhập số tiền và chọn người trả');
  const cat = trip.categories.find(c => c.id === categoryId);
  const isPersonal = cat?.type === 'personal';
  const exRate = cur === trip.baseCurrency ? 1 : rate;
  trip.expenses.push({
    id: uid(), amount, currency: cur, exchangeRate: exRate,
    amountInBase: amount * exRate, categoryId, date,
    paidByRepId, splitType: isPersonal ? 'personal' : 'shared',
    note: note || undefined,
  });
  save(); render();
}

function bindEvents() {
  document.querySelectorAll('[data-action]').forEach(el => {
    el.onclick = (e) => {
      e.stopPropagation();
      const action = el.dataset.action;
      if (action === 'open-settings') return renderSettingsModal();
      if (action === 'close-settings') return document.querySelector('.modal-overlay')?.remove();
      if (action === 'set-size') {
        settings.fontSize = el.dataset.size;
        saveSettings();
        document.querySelector('.modal-overlay')?.remove();
        return renderSettingsModal();
      }
      if (action === 'create-trip') return createTrip();
      if (action === 'open-trip') { screen = { name: 'detail', tripId: el.dataset.id, tab: 'summary' }; return render(); }
      if (action === 'delete-trip') { if (confirm('Xóa chuyến đi?')) { state.trips = state.trips.filter(t => t.id !== el.dataset.id); save(); render(); } return; }
      if (action === 'go-list') { screen = { name: 'list', tripId: null, tab: 'summary' }; return render(); }
      if (action === 'go-detail') { screen = { name: 'detail', tripId: screen.tripId, tab: 'summary' }; return render(); }
      if (action === 'go-summary') { screen = { name: 'summary', tripId: screen.tripId, tab: 'summary' }; return render(); }
      if (action === 'add-rep') return addRep();
      if (action === 'delete-rep') {
        const trip = getTrip(screen.tripId);
        trip.representatives = trip.representatives.filter(r => r.id !== el.dataset.repId);
        save(); render(); return;
      }
      if (action === 'add-expense') return addExpense();
      if (action === 'delete-expense') {
        const trip = getTrip(screen.tripId);
        trip.expenses = trip.expenses.filter(e => e.id !== el.dataset.expId);
        save(); render(); return;
      }
      if (action === 'set-tab') { screen.tab = el.dataset.tab; return render(); }
    };
  });
}

// ============ INIT ============
load();
loadSettings();
render();