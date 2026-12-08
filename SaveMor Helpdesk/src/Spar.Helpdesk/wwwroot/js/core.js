/* SaveMor Partner Portal – core: API, state, router, events, UI helpers.
   No inline scripts or handlers (strict Content-Security-Policy): every action is an element with data-act="name",
   handled by the ACT registry through one delegated listener. */
'use strict';
const S = { me: null, status: null, cat: null, route: { path: '', parts: [], q: {} } };
const ACT = {}, VIEW = {};
const $ = (sel, root) => (root || document).querySelector(sel);
const $$ = (sel, root) => [...(root || document).querySelectorAll(sel)];
const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const attr = v => esc(v);

/* ---------------------------------------------------------------- API */
class ApiError extends Error { constructor(msg, status) { super(msg); this.status = status; } }
async function api(method, path, body) {
  const off = window.SparOffline; if (off) off.prepare(method, path, body);
  const opt = { method, credentials: 'same-origin', headers: { 'X-Helpdesk-Request': '1' } };
  if (body !== undefined) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
  let r;
  try { r = await fetch('/api/' + path, opt); } catch (e) {
    const saved = off ? await off.failed(method, path, body) : undefined; if (saved !== undefined) return saved;
    throw new ApiError('The helpdesk cannot be reached. Check your internet connection and try again.', 0);
  }
  const j = await r.json().catch(() => null);
  if (r.status === 401 && !path.startsWith('auth/')) { if (off) off.wipeCache(); S.me = null; go('#/signin'); throw new ApiError((j && j.message) || 'Please sign in again.', 401); }
  if (r.status === 503 && j && j.maintenance) { showMaintenance(j.message); throw new ApiError(j.message, 503); }
  if (!r.ok) throw new ApiError((j && j.message) || (r.status === 429 ? 'Too many requests – wait a minute and try again.' : 'Something went wrong (' + r.status + ').'), r.status);
  if (off) off.ok(method, path, j);
  return j;
}

/* ---------------------------------------------------------------- formatting */
const pad = n => String(n).padStart(2, '0');
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const asDate = v => v ? new Date(typeof v === 'string' && !/[zZ+]|[-+]\d\d:\d\d$/.test(v) ? v + 'Z' : v) : null;
const fd = v => { const d = asDate(v); return d ? `${pad(d.getDate())} ${MON[d.getMonth()]} ${d.getFullYear()}` : '—'; };
const fdt = v => { const d = asDate(v); return d ? `${pad(d.getDate())} ${MON[d.getMonth()]} ${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}` : '—'; };
const localDay = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (s, n) => { const d = new Date(s + 'T00:00:00'); d.setDate(d.getDate() + n); return localDay(d); };
function rel(v) {
  const d = asDate(v); if (!d) return '';
  const m = Math.round((d - new Date()) / 60000), a = Math.abs(m);
  const t = a < 60 ? a + ' min' : a < 2880 ? Math.round(a / 60) + ' h' : Math.round(a / 1440) + ' days';
  return m >= 0 ? 'in ' + t : t + ' ago';
}
const initials = n => String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(s => s[0]).join('').toUpperCase();
const STATUS = { NEW: ['New', 'b-blue'], IN_PROGRESS: ['In progress', 'b-blue'], PENDING_CUSTOMER: ['Waiting for store', 'b-amber'], PENDING_VENDOR: ['With vendor', 'b-violet'], PENDING_APPROVAL: ['Waiting for approval', 'b-amber'], RESOLVED: ['Resolved', 'b-green'], CLOSED: ['Closed', ''], CANCELLED: ['Cancelled', ''] };
STATUS.PENDING_REVIEW = ['Pending myPOS review', 'b-amber']; STATUS.ACCEPTED = ['Accepted by myPOS', 'b-blue']; STATUS.REJECTED = ['Rejected by myPOS', 'b-red']; STATUS.PENDING_SPAR = ['Waiting for SPAR input', 'b-violet']; STATUS.PENDING_MD = ['Waiting for Master Data', 'b-violet']; STATUS.ON_HOLD = ['On hold', 'b-amber'];
const STATUS_IR = { PENDING_REVIEW: 'Submitted', PENDING_SPAR: 'In progress', PENDING_MD: 'In progress', PENDING_CUSTOMER: 'Waiting for your reply', PENDING_VENDOR: 'In progress', RESOLVED: 'Resolved – please confirm' };
const statusBadge = s => { const x = STATUS[s] || [s, '']; const l = S.me && S.me.isIr && STATUS_IR[s] ? STATUS_IR[s] : x[0]; return `<span class="badge ${x[1]}">${esc(l)}</span>`; };
// SRS priorities: 1 Critical, 2 High, 3 Medium, 4 Low
const PRIO = ['', 'Critical', 'High', 'Medium', 'Low'];
const PRIO_OPTS = [[1, 'Critical'], [2, 'High'], [3, 'Medium'], [4, 'Low']];
const prio = p => `<span class="badge p${p}">${PRIO[p] || 'P' + p}</span>`;
const provName = p => p === 'MYPOS' ? 'myPOS' : 'SPAR';
const provTeam = p => p === 'MYPOS' ? 'the myPOS helpdesk' : 'SPAR IT';
const VSTATUS = { ASSIGNED: ['Waiting for vendor', 'b-amber'], ACCEPTED: ['Vendor working', 'b-violet'], WORKAROUND: ['Workaround given', 'b-blue'], FIXED: ['Vendor fixed', 'b-green'], RETURNED: ['Returned to SPAR', ''] };
const vstatus = s => s && VSTATUS[s] ? `<span class="badge ${VSTATUS[s][1]}">${esc(VSTATUS[s][0])}</span>` : '';
function dueBadge(due) {
  if (!due) return '';
  const d = asDate(due), m = (d - new Date()) / 60000;
  return `<span class="badge ${m < 0 ? 'b-red' : m < 120 ? 'b-amber' : ''}" title="${attr(fdt(due))}">${m < 0 ? 'overdue ' + rel(due).replace(' ago', '') : 'due ' + rel(due)}</span>`;
}

/* ---------------------------------------------------------------- icons */
const ICONS = {
  pos: 'M6 3h12v8H6zM4 15h16v6H4zM12 11v4M8 18h8M9 7h6', card: 'M3 6h18v12H3zM3 10h18M7 15h4', server: 'M4 4h16v6H4zM4 14h16v6H4zM8 7h1M8 17h1', file: 'M6 2h9l5 5v15H6zM14 2v6h6M9 13h7M9 17h7',
  plug: 'M9 2v6M15 2v6M7 8h10v4a5 5 0 0 1-10 0zM12 17v5', tool: 'M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-2.4z', user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0',
  help: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM9.1 9a3 3 0 0 1 5.8 1c0 2-3 2-3 4M12 17h.01', bell: 'M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0',
  menu: 'M3 6h18M3 12h18M3 18h18', out: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9', swap: 'M7 16V4M3 8l4-4 4 4M17 8v12M21 16l-4 4-4-4', plus: 'M12 5v14M5 12h14',
};
const ic = (k, size) => `<svg viewBox="0 0 24 24" width="${size || 18}" height="${size || 18}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${ICONS[k] || ICONS.help}"/></svg>`;

/* ---------------------------------------------------------------- toasts and modals */
/* Notifications: a pop-up at the top centre over a blurred background. Click anywhere or ✕ to close;
   errors and warnings stay longer. Several messages stack in the same pop-up. */
let popTimer = null;
function toast(msg, kind) {
  const box = $('#toasts');
  const icon = { err: '!', warn: '!', ok: '✓' }[kind] || '✓';
  const el = document.createElement('div');
  el.className = 'pop-msg ' + (kind || 'ok'); el.setAttribute('role', kind === 'err' ? 'alert' : 'status');
  el.innerHTML = `<span class="pop-ic" aria-hidden="true">${icon}</span><span class="pop-tx"></span><button class="pop-x" data-act="pop-close" aria-label="Close">✕</button>`;
  el.querySelector('.pop-tx').textContent = msg;
  box.appendChild(el); box.classList.add('show');
  while (box.children.length > 4) box.firstElementChild.remove();
  clearTimeout(popTimer);
  const wait = [...box.children].some(c => c.classList.contains('err') || c.classList.contains('warn')) ? 7000 : 3500;
  popTimer = setTimeout(closePop, wait);
}
function closePop() { const box = $('#toasts'); if (!box) return; box.classList.remove('show'); setTimeout(() => { if (!box.classList.contains('show')) box.innerHTML = ''; }, 250); }
let MODAL_HANDLERS = {};
function modal(title, body, buttons, size) {
  const ov = document.createElement('div'); ov.className = 'overlay';
  MODAL_HANDLERS = {};
  (buttons || [{ label: 'Close' }]).forEach((b, i) => { MODAL_HANDLERS[i] = b.run; });
  ov.innerHTML = `<div class="modal ${size || ''}" role="dialog" aria-modal="true" aria-label="${attr(title)}"><div class="modal-h"><span>${esc(title)}</span><button class="icon-btn" data-act="modal-close" aria-label="Close">✕</button></div>
    <div class="modal-b">${body}</div><div class="modal-f">${(buttons || [{ label: 'Close' }]).map((b, i) => `<button class="btn ${b.cls || ''}" data-act="modal-btn" data-i="${i}">${esc(b.label)}</button>`).join('')}</div></div>`;
  document.body.appendChild(ov);
  setTimeout(() => { const f = ov.querySelector('.modal-b input, .modal-b textarea, .modal-b select'); if (f) f.focus(); }, 30);
  return ov;
}
function closeModal() { $$('.overlay').forEach(o => o.remove()); MODAL_HANDLERS = {}; }
ACT['modal-close'] = () => closeModal();
ACT['pop-close'] = () => closePop();
ACT['modal-btn'] = async el => {
  const run = MODAL_HANDLERS[el.dataset.i]; const ov = el.closest('.overlay');
  if (!run) { closeModal(); return; }
  el.disabled = true;
  try { const r = await run(ov); if (r !== false) closeModal(); } catch (e) { toast(e.message, 'err'); } finally { el.disabled = false; }
};
function confirmBox(title, text, yes, run, danger) { modal(title, `<p style="margin:0">${text}</p>`, [{ label: 'Cancel' }, { label: yes, cls: danger ? 'dan' : 'pri', run }]); }
const val = (ov, sel) => { const e = ov.querySelector(sel); return e ? (e.type === 'checkbox' ? e.checked : e.value.trim()) : ''; };

/* ---------------------------------------------------------------- tables (filter, sort, Excel) */
const TABLES = new Map(); let tableSeq = 0;
function table(cols, rows, opts) {
  opts = opts || {};
  if (!rows || !rows.length) return `<div class="empty">${esc(opts.empty || 'Nothing to show.')}</div>`;
  const id = 't' + (++tableSeq); TABLES.set(id, { cols, rows, opts, sort: null, filter: '' });
  return `${opts.noTools ? '' : `<div class="tbl-tools"><input class="inp" type="search" placeholder="Filter these rows" aria-label="Filter rows" data-input="tbl-filter" data-t="${id}"><span class="c" id="${id}-c">${rows.length} row${rows.length === 1 ? '' : 's'}</span><button class="btn sm" data-act="tbl-excel" data-t="${id}">Excel</button></div>`}
    <div class="tbl-wrap"><table class="t" id="${id}"><thead><tr>${cols.map((c, i) => `<th class="${c.num ? 'num' : ''}" data-act="tbl-sort" data-t="${id}" data-i="${i}">${esc(c.h)}</th>`).join('')}</tr></thead><tbody>${tableBody(id)}</tbody></table></div>`;
}
function tableBody(id) {
  const T = TABLES.get(id); let rows = T.rows;
  if (T.filter) { const q = T.filter.toLowerCase(); rows = rows.filter(r => T.cols.some(c => String(c.v ? c.v(r) : stripTags(c.f(r))).toLowerCase().includes(q))); }
  if (T.sort) { const c = T.cols[T.sort.i]; const k = r => c.v ? c.v(r) : stripTags(c.f(r)); rows = rows.slice().sort((a, b) => { const x = k(a), y = k(b); const r = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true }); return T.sort.desc ? -r : r; }); }
  T.shown = rows;
  return rows.map(r => `<tr ${T.opts.href ? `class="click" data-act="go" data-href="${attr(T.opts.href(r))}"` : ''}>${T.cols.map(c => `<td class="${c.num ? 'num' : ''}" data-l="${attr(c.h)}">${c.f(r)}</td>`).join('')}</tr>`).join('');
}
const stripTags = s => String(s == null ? '' : s).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
function refreshTable(id) { const t = document.getElementById(id); if (!t) return; t.tBodies[0].innerHTML = tableBody(id); const c = document.getElementById(id + '-c'); if (c) c.textContent = TABLES.get(id).shown.length + ' rows'; }
ACT['tbl-sort'] = el => { const T = TABLES.get(el.dataset.t); const i = +el.dataset.i; T.sort = T.sort && T.sort.i === i ? { i, desc: !T.sort.desc } : { i, desc: false }; refreshTable(el.dataset.t); };
ACT['tbl-excel'] = el => { const T = TABLES.get(el.dataset.t); downloadCsv((S.route.parts[0] || 'helpdesk') + '-' + localDay() + '.csv', T.cols.map(c => c.h), (T.shown || T.rows).map(r => T.cols.map(c => c.v ? c.v(r) : stripTags(c.f(r))))); };
function downloadCsv(name, head, rows) {
  const cell = v => { const s = String(v == null ? '' : v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const csv = '\uFEFF' + [head, ...rows].map(r => r.map(cell).join(',')).join('\r\n');
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/* ---------------------------------------------------------------- charts */
function hbars(rows, color, drill) {
  if (!rows || !rows.length) return '<div class="empty">No data.</div>';
  const max = Math.max(1, ...rows.map(r => r.count));
  return `<div class="hb">${rows.map(r => `<div class="lb" title="${attr(r.label)}">${esc(r.label)}</div><div class="trk" style="--c:${color || 'var(--brand)'}" title="${attr(r.label)}: ${r.count}" ${drill ? `data-act="${drill}" data-v="${attr(r.label)}" style="cursor:pointer;--c:${color || 'var(--brand)'}"` : ''}><i style="width:${Math.max(1.5, r.count / max * 100)}%"></i></div><div class="vl">${r.count}</div>`).join('')}</div>`;
}
function trend(days) {
  if (!days || !days.length) return '<div class="empty">No data.</div>';
  const W = 1000, H = 200, L = 34, B = 24, n = days.length, a = days.map(d => d.created), b = days.map(d => d.resolved);
  const max = Math.max(1, ...a, ...b), x = i => L + (n === 1 ? (W - L - 10) / 2 : i * (W - L - 10) / (n - 1)), y = v => H - B - v / max * (H - B - 12);
  const path = arr => arr.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(''), step = Math.max(1, Math.ceil(n / 8));
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" style="display:block;max-height:230px" preserveAspectRatio="xMinYMid meet" role="img" aria-label="Tickets created and resolved per day" font-size="11">
    ${[0, Math.round(max / 2), max].map(t => `<line x1="${L}" x2="${W - 6}" y1="${y(t)}" y2="${y(t)}" stroke="#DDE2DF"/><text x="${L - 6}" y="${y(t) + 4}" text-anchor="end" fill="#5A6560">${t}</text>`).join('')}
    ${days.map((d, i) => i % step === 0 ? `<text x="${x(i)}" y="${H - 6}" text-anchor="middle" fill="#5A6560">${esc(d.day.slice(5))}</text>` : '').join('')}
    <path d="${path(a)}" fill="none" stroke="#1B5B9E" stroke-width="2"/><path d="${path(b)}" fill="none" stroke="#00843E" stroke-width="2"/>
    ${days.map((d, i) => `<rect x="${x(i) - 6}" y="0" width="12" height="${H - B}" fill="transparent"><title>${esc(d.day)} – created ${a[i]}, resolved ${b[i]}</title></rect>`).join('')}</svg>
    <div class="small" style="display:flex;gap:14px"><span><span style="display:inline-block;width:14px;height:3px;background:#1B5B9E;vertical-align:middle"></span> Created</span><span><span style="display:inline-block;width:14px;height:3px;background:#00843E;vertical-align:middle"></span> Resolved</span></div>`;
}

/* ---------------------------------------------------------------- files */
function readFiles(input, maxMb) {
  const files = [...((input && input.files) || [])];
  return Promise.all(files.map(f => new Promise((ok, bad) => {
    if (f.size > (maxMb || 10) * 1048576) return bad(new Error(f.name + ' is larger than ' + (maxMb || 10) + ' MB.'));
    const r = new FileReader(); r.onerror = () => bad(new Error(f.name + ' could not be read.')); r.onload = () => ok({ name: f.name, data: r.result }); r.readAsDataURL(f);
  })));
}
const filesHtml = (files, msgId) => { const f = files.filter(x => (x.messageId || null) === (msgId || null)); return f.length ? `<div class="files">${f.map(x => `<a href="/api/attachments/${x.id}" target="_blank" rel="noopener">📎 ${esc(x.name)} <span class="muted">${Math.max(1, Math.round(x.size / 1024))} KB</span></a>`).join('')}</div>` : ''; };

/* ---------------------------------------------------------------- router */
function go(hash) { if (location.hash === hash) render(); else location.hash = hash; }
ACT.go = el => go(el.dataset.href);
function parseRoute() {
  const h = location.hash.replace(/^#\/?/, ''); const [path, query] = h.split('?');
  const q = {}; (query || '').split('&').filter(Boolean).forEach(kv => { const [k, v] = kv.split('='); q[decodeURIComponent(k)] = decodeURIComponent(v || ''); });
  return { path: path || '', parts: (path || '').split('/').filter(Boolean), q };
}
const qs = o => Object.entries(o).filter(([, v]) => v !== '' && v != null).map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v)).join('&');
let renderSeq = 0;
async function render() {
  S.route = parseRoute(); const my = ++renderSeq;
  const first = S.route.parts[0] || '';
  if (['signin', 'link', 'setup', 'forgot'].includes(first)) { await VIEW.auth(first); return; }
  if ((first === 'app' || first === 'privacy') && !S.me && !(S.status && S.status.signedIn)) { await VIEW.auth(first); return; } // "Get the app" and the privacy notice also work before signing in
  if (!S.me) { try { await loadMe(); } catch (e) { if (e.status !== 401) showFatal(e.message); return; } }
  if (!S.me) return;
  shell();
  const v = $('#view'); v.innerHTML = '<div class="empty">Loading…</div>';
  try {
    const fn = VIEW[first || 'home'] || VIEW.notfound;
    const html = await fn(S.route);
    if (my === renderSeq && html != null) { v.innerHTML = html; window.scrollTo(0, 0); afterRender(); }
  } catch (e) { if (my === renderSeq && e.status !== 401) v.innerHTML = `<div class="alert err">${esc(e.message)}</div>`; }
}
const AFTER = []; const after = fn => AFTER.push(fn);
function afterRender() { while (AFTER.length) { try { AFTER.shift()(); } catch (e) { console.error(e); } } }
/** Maintenance mode (Admin › General): everybody except SPAR IT administrators sees this page until it is switched off. */
function showMaintenance(msg) {
  S.me = null; const app = $('#app'); app.dataset.ready = '';
  app.innerHTML = authFrame(`<h2>${esc(tr('Under maintenance'))}</h2><div class="alert info" role="status">${esc(msg || '')}</div>
    <p class="small muted">${esc(tr('Please try again later. This page checks again every minute.'))}</p><button class="btn" data-act="signout">${esc(tr('Sign out'))}</button>`);
  clearTimeout(showMaintenance.t); showMaintenance.t = setTimeout(() => location.reload(), 60000);
}
function showFatal(msg) { document.body.innerHTML = `<div style="padding:30px;font:15px Segoe UI,Arial"><h2>The helpdesk is not available</h2><p>${esc(msg)}</p><p><a href="/">Try again</a></p></div>`; }

async function loadMe() {
  const m = await api('GET', 'me');
  const role = m.user.role;
  S.me = Object.assign(m, { role, isIr: /^IR_/.test(role), isVendor: /^VENDOR_/.test(role), isSpar: /^SPAR_/.test(role), isMdRole: /^MD_/.test(role), isAdmin: role === 'SPAR_ADMIN', isSup: role === 'SPAR_SUPERVISOR' || role === 'SPAR_ADMIN' });
  applyBrand(m.brand);
  if (m.user.mustChange) setTimeout(() => ACT['change-password'](null, true), 300);
}
function applyBrand(b) {
  if (!b) return; const r = document.documentElement.style;
  if (window.SparTheme && b.theme) SparTheme.apply(b.theme, SparTheme.cacheKey);
  if (/^#[0-9a-f]{6}$/i.test(b.primary)) r.setProperty('--brand', b.primary);
  if (/^#[0-9a-f]{6}$/i.test(b.dark)) r.setProperty('--brand-d', b.dark);
  if (/^#[0-9a-f]{6}$/i.test(b.accent)) r.setProperty('--accent', b.accent);
  document.title = b.portalTitle || 'SaveMor Partner Portal';
  const fav = document.querySelector('link[rel="icon"]'), href = b.icon ? '/api/brand/icon?v=' + encodeURIComponent(b.icon) : '/icons/favicon-64.png';
  if (fav && fav.getAttribute('href') !== href) fav.setAttribute('href', href);
}

/* ---------------------------------------------------------------- shell (top bar and navigation by role) */
function navItems() {
  const m = S.me;
  if (m.isIr) return [['', 'Home'], ['new', 'Report a problem'], ['tickets', 'Our tickets'], ['md', 'Item requests'], ['kb', 'Self-help']].concat(m.role !== 'IR_STAFF' ? [['reports', 'Reports']] : []).concat(m.role === 'IR_OWNER' ? [['users', 'Our users'], ['stores', 'Our stores']] : []).concat([['guides', 'Guides']]);
  // Master Data processors and approvers: item requests and master files only
  if (m.isMdRole) return [['md', 'Item requests'], ['tickets', 'Shared tickets'], ['mdfiles', 'Master files'], ['guides', 'Guides']];
  if (m.isVendor) return [['', 'Dashboard'], ['tickets', 'Our queue'], ['kb', 'Knowledge']].concat(m.role === 'VENDOR_COORD' ? [['reports', 'UC performance'], ['users', 'Our users']] : []).concat([['guides', 'Guides']]);
  return [['', 'Dashboard'], ['tickets', 'Tickets'], ['new', 'New ticket'], ['kb', 'Knowledge'], ['status', 'Service status'], ['reports', 'Reports'], ['maker', 'Report maker']]
    .concat(m.md && m.md.md ? [['md', 'Item requests'], ['mdfiles', 'Master files']] : []).concat(m.isSup ? [['users', 'Users']] : []).concat(m.isSup ? [['admin', 'Admin']] : []).concat([['guides', 'Guides']]);
}
function shell() {
  const app = $('#app');
  if (!app.dataset.ready) {
    app.dataset.ready = '1';
    app.innerHTML = `${S.status && S.status.site === 'Test' ? '<div class="env">TEST SITE – practice data</div>' : ''}${S.status && S.status.maintenance && S.status.maintenance.on ? '<div class="env">MAINTENANCE MODE – only SPAR IT administrators can use the helpdesk (Admin › General)</div>' : ''}<header class="top"><a href="#/" aria-label="Home"><img class="logo" src="/api/brand/logo" alt="SPAR SaveMor"></a>
      <div class="title" id="topTitle"></div><div class="grow"></div>
      <button class="icon-btn lang-btn" data-act="lang" aria-label="Language" title="Language">${ic('globe', 17)}<span data-no-i18n>${esc(window.SparI18n ? SparI18n.langs[SparI18n.lang].short : 'EN')}</span></button>
      <div style="position:relative"><button class="icon-btn" data-act="notif" aria-label="Notifications" id="bellBtn">${ic('bell')}</button><div class="drop hidden" id="notifDrop"></div></div>
      <div style="position:relative"><button class="icon-btn" data-act="user-menu" aria-label="Account" style="padding:0;border:0"><span class="avatar">${esc(initials(S.me.user.name))}</span></button><div class="drop hidden" id="userDrop" style="width:260px"></div></div></header>
      <nav class="tabs-main" id="nav" aria-label="Main"></nav><main id="view"></main>`;
  }
  const b = S.me.brand || {};
  $('#topTitle').innerHTML = `${esc(b.portalTitle || 'Partner Portal')}<small>${esc(S.me.user.orgName)} · ${esc(S.me.roleLabel)}</small>`;
  const cur = S.route.parts[0] || '';
  $('#nav').innerHTML = navItems().map(([k, l]) => `<a href="#/${k}" ${cur === k || (k === 'tickets' && cur === 'ticket') ? 'aria-current="page"' : ''}>${esc(l)}</a>`).join('');
  $('#bellBtn').innerHTML = ic('bell') + (S.me.unread ? `<span class="dot">${S.me.unread > 99 ? '99+' : S.me.unread}</span>` : '');
}
ACT['user-menu'] = () => {
  const d = $('#userDrop'); if (!d.classList.contains('hidden')) { d.classList.add('hidden'); return; }
  $('#notifDrop').classList.add('hidden');
  d.innerHTML = `<div class="pb"><b>${esc(S.me.user.name)}</b><div class="small muted">${esc(S.me.user.userName)} · ${esc(S.me.roleLabel)}</div><div class="small muted">${esc(S.me.user.orgName)}</div></div>
    <div class="ni" data-act="go" data-href="#/profile">My profile</div><div class="ni" data-act="change-password">Change password</div>
    <a class="ni" style="display:block;color:inherit;text-decoration:none" href="/help/SaveMor_Partner_Helpdesk_Guide.pdf" target="_blank" rel="noopener">User guide (PDF)</a>
    <a class="ni" style="display:block;color:inherit;text-decoration:none" href="/help/SaveMor_Partner_Helpdesk_User_Journey.pdf" target="_blank" rel="noopener">Step-by-step journey (PDF)</a><div class="ni" data-act="signout">Sign out</div>`;
  d.classList.remove('hidden');
};
ACT.notif = async () => {
  const d = $('#notifDrop'); if (!d.classList.contains('hidden')) { d.classList.add('hidden'); return; }
  $('#userDrop').classList.add('hidden');
  const list = await api('GET', 'notifications');
  d.innerHTML = `<div class="panel-h">Notifications <button class="btn sm" data-act="notif-read-all">Mark all as read</button></div>${list.length ? list.map(n => `<div class="ni ${n.readAt ? '' : 'unread'}" data-act="notif-open" data-id="${n.id}" data-t="${n.ticketId || ''}"><b>${esc(n.title)}</b><div class="small">${esc(n.body || '')}</div><div class="small muted">${fdt(n.createdAt)}</div></div>`).join('') : '<div class="empty">No notifications.</div>'}`;
  d.classList.remove('hidden');
};
ACT['notif-open'] = async el => { $('#notifDrop').classList.add('hidden'); await api('POST', 'notifications/read', { id: +el.dataset.id }).catch(() => { }); S.me.unread = Math.max(0, S.me.unread - 1); if (el.dataset.t) go('#/ticket/' + el.dataset.t); else shell(); };
ACT['notif-read-all'] = async () => { await api('POST', 'notifications/read', {}); S.me.unread = 0; $('#notifDrop').classList.add('hidden'); shell(); };
ACT.signout = async () => { await api('POST', 'auth/logout', {}).catch(() => { }); S.me = null; $('#app').dataset.ready = ''; $('#app').innerHTML = ''; go('#/signin'); };
ACT['change-password'] = (el, forced) => {
  $('#userDrop') && $('#userDrop').classList.add('hidden');
  modal(forced ? 'Choose your own password' : 'Change password', `${forced ? '<div class="alert warn">You signed in with a temporary password. Choose your own password to continue.</div>' : ''}
    <label class="f" for="pwC">Current password</label><input class="inp" type="password" id="pwC" autocomplete="current-password">
    <label class="f" for="pwN">New password</label><input class="inp" type="password" id="pwN" autocomplete="new-password"><div class="help">At least 10 characters with letters and numbers; not your user name.</div>
    <label class="f" for="pwR">Repeat new password</label><input class="inp" type="password" id="pwR" autocomplete="new-password">`,
  [{ label: 'Cancel' }, { label: 'Save password', cls: 'pri', run: async ov => { if (val(ov, '#pwN') !== val(ov, '#pwR')) throw new Error('The two new passwords do not match.'); await api('POST', 'me/password', { current: val(ov, '#pwC'), password: val(ov, '#pwN') }); S.me.user.mustChange = false; toast('Password changed.'); } }]);
};

/* ---------------------------------------------------------------- delegated events */
document.addEventListener('click', ev => {
  if (ev.target.id === 'toasts') { closePop(); return; }
  const el = ev.target.closest('[data-act]');
  if (!el) { if (!ev.target.closest('.drop') && !ev.target.closest('[data-act="notif"],[data-act="user-menu"]')) $$('.drop').forEach(d => d.classList.add('hidden')); return; }
  const fn = ACT[el.dataset.act]; if (!fn) return;
  if (el.tagName === 'A' || el.tagName === 'BUTTON' || el.tagName === 'TR' || el.tagName === 'DIV' || el.tagName === 'SPAN') ev.preventDefault();
  Promise.resolve().then(() => fn(el, ev)).catch(e => toast(e.message, 'err'));
});
document.addEventListener('input', ev => { const el = ev.target.closest('[data-input]'); if (el && ACT[el.dataset.input]) ACT[el.dataset.input](el, ev); });
document.addEventListener('change', ev => { const el = ev.target.closest('[data-change]'); if (el && ACT[el.dataset.change]) Promise.resolve().then(() => ACT[el.dataset.change](el, ev)).catch(e => toast(e.message, 'err')); });
document.addEventListener('submit', ev => { const f = ev.target.closest('form[data-submit]'); if (!f) return; ev.preventDefault(); Promise.resolve().then(() => ACT[f.dataset.submit](f, ev)).catch(e => toast(e.message, 'err')); });
document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && $('.overlay')) closeModal(); });
ACT['tbl-filter'] = el => { TABLES.get(el.dataset.t).filter = el.value; refreshTable(el.dataset.t); };
window.addEventListener('hashchange', render);
VIEW.notfound = () => `<div class="empty">This page does not exist. <a href="#/">Go home</a></div>`;

(async function start() {
  try { S.status = await api('GET', 'status'); } catch (e) { showFatal(e.message); return; }
  applyBrand(S.status.brand);
  if (!S.status.initialized) { location.hash = '#/setup'; }
  else if (!S.status.signedIn && !/^#\/(link|forgot|app|privacy)/.test(location.hash)) { location.hash = '#/signin'; }
  render();
  // new notifications and changed screens are picked up by the live-update loop in manage.js
})();
