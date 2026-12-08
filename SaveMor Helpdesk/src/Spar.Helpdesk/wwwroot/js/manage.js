/* SaveMor Partner Portal – privacy (Sri Lanka PDPA No. 9 of 2022), wording and labels, guides and documents,
   report PDF / Excel, areas on the New ticket page and the test site. Loaded after mobile.js; it wraps loadMe(),
   applyBrand(), nfRender() and some views from the other scripts. */
'use strict';
Object.assign(ICONS, {
  shield: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10zM9 12l2 2 4-4', text: 'M4 7V4h16v3M9 20h6M12 4v16', flask: 'M9 2h6M10 2v7L4 20a1 1 0 0 0 1 2h14a1 1 0 0 0 1-2l-6-11V2M7 15h10',
  link: 'M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7', xls: 'M6 2h9l5 5v15H6zM14 2v6h6M9 12l5 6M14 12l-5 6',
});
const LANG = () => (window.SparI18n ? SparI18n.lang : 'en');
const tr = s => (window.SparI18n ? SparI18n.t(s) : s);

/* ---------------------------------------------------------------- wording and labels (administrator changes) */
let TEXTS_SEEN = false;
function applyTexts(items) {
  if (!window.SparI18n || !SparI18n.setOverrides) return;
  const changed = SparI18n.setOverrides(items || []);
  // a later change (another administrator, or this one) redraws the screen in the new wording
  if (changed && TEXTS_SEEN && S.me && !$('.overlay') && !document.activeElement.matches('input,textarea,select')) render();
  TEXTS_SEEN = true;
}
const baseApplyBrand = applyBrand;
applyBrand = function (b) { baseApplyBrand(b); if (b) applyTexts(b.texts); };
if (S.status && S.status.brand) applyTexts(S.status.brand.texts);

/* ---------------------------------------------------------------- privacy notice */
let PRIVACY = null;
async function privacy(force) { if (!PRIVACY || force) PRIVACY = await api('GET', 'privacy'); return PRIVACY; }
function noticeHtml(p) {
  const l = LANG(), raw = (l === 'si' && p.noticeSi) || (l === 'ta' && p.noticeTa) || p.notice || '';
  const dpo = [p.dpoName, p.dpoEmail, p.dpoPhone].filter(Boolean).join(' · ');
  const txt = raw.replace(/\{controller\}/g, p.controller || 'SPAR Sri Lanka').replace(/\{retention\}/g, p.retentionYears || 7).replace(/\{dpo\}/g, dpo || 'SPAR IT');
  let html = '', list = false;
  for (const line of txt.split(/\r?\n/)) {
    const s = line.trim();
    if (/^- /.test(s)) { if (!list) { html += '<ul>'; list = true; } html += `<li>${esc(s.slice(2))}</li>`; continue; }
    if (list) { html += '</ul>'; list = false; }
    if (!s) continue;
    html += /^#{1,3} /.test(s) ? `<h3>${esc(s.replace(/^#+ /, ''))}</h3>` : `<p>${esc(s)}</p>`;
  }
  if (list) html += '</ul>';
  return `<div class="notice" data-no-i18n>${html}</div><p class="small muted notice-foot">Data Protection Officer: <b data-no-i18n>${esc(dpo || '—')}</b> · Version ${esc(p.version || 1)}</p>`;
}
// first sign-in, and again after the notice changes: nothing else can be used until it is accepted
async function privacyGate() {
  if (!S.me || !(S.me.privacyVersion > (S.me.user.privacyVersion || 0)) || $('#pgate')) return;
  const p = await privacy(true);
  const g = document.createElement('div'); g.id = 'pgate'; g.className = 'pgate';
  g.innerHTML = `<div class="pgate-box" role="dialog" aria-modal="true" aria-labelledby="pgT"><div class="pgate-h"><span class="pgate-ic">${ic('shield', 26)}</span><div><h2 id="pgT">Privacy notice</h2>
      <p class="small muted">Please read how your personal data is used in this helpdesk (Personal Data Protection Act No. 9 of 2022).</p></div></div>
    <div class="pgate-lang">${window.SparI18n ? SparI18n.pickerHtml() : ''}</div>
    <div class="pgate-b">${noticeHtml(p)}</div>
    <div class="pgate-f"><button class="btn pri" data-act="privacy-accept" data-v="${attr(p.version || 1)}">I have read and understood</button><button class="btn" data-act="signout">Sign out</button></div></div>`;
  document.body.appendChild(g); document.documentElement.classList.add('gated');
  setTimeout(() => { const b = g.querySelector('[data-act="privacy-accept"]'); if (b) b.focus(); }, 30);
}
ACT['privacy-accept'] = async el => {
  el.disabled = true;
  try { await api('POST', 'me/privacy/accept', { version: +el.dataset.v }); } catch (e) { el.disabled = false; PRIVACY = null; $('#pgate').remove(); await privacyGate(); throw e; }
  S.me.user.privacyVersion = +el.dataset.v; S.me.user.privacyAcceptedAt = new Date().toISOString();
  $('#pgate').remove(); document.documentElement.classList.remove('gated'); toast('Thank you.');
};
const baseSignout = ACT.signout;
ACT.signout = async (...a) => { const g = $('#pgate'); if (g) g.remove(); document.documentElement.classList.remove('gated'); return baseSignout(...a); };
const baseLoadMe = loadMe;
loadMe = async function () { await baseLoadMe.apply(this, arguments); privacyGate().catch(e => toast(e.message, 'err')); };
ACT['privacy-show'] = async () => { const p = await privacy(); modal('Privacy notice', noticeHtml(p), [{ label: 'Close' }], 'wide'); };
// public page #/privacy (also before signing in) and the same page inside the helpdesk
VIEW.privacy = async () => `<div class="page-h"><div><h1>Privacy notice</h1><p>How the SaveMor Partner Portal uses personal data.</p></div><div class="actions no-print"><button class="btn" data-act="print">Print</button></div></div>
  <div class="panel"><div class="pb">${noticeHtml(await privacy())}</div></div>`;

/* ---------------------------------------------------------------- my profile: privacy and my data */
const PR_KINDS = [['COPY', 'A copy of my personal data'], ['CORRECT', 'Correct my details'], ['DELETE', 'Delete my data'], ['OBJECT', 'Stop or limit the use of my data'], ['OTHER', 'Something else']];
const PR_KIND = k => (PR_KINDS.find(x => x[0] === k) || [k, k])[1];
const PR_STATUS = s => `<span class="badge ${s === 'DONE' ? 'b-green' : s === 'REJECTED' ? 'b-red' : 'b-amber'}">${esc({ OPEN: 'Open', DONE: 'Done', REJECTED: 'Not possible' }[s] || s)}</span>`;
const profileBase = VIEW.profile;
VIEW.profile = (...a) => {
  const u = S.me.user;
  after(async () => {
    const box = $('#myPrivReq'); if (!box) return;
    const rows = await api('GET', 'me/privacy/requests').catch(() => []);
    box.innerHTML = rows.length ? table([{ h: 'Asked', f: x => fdt(x.createdAt), v: x => x.createdAt }, { h: 'Request', f: x => `<b>${esc(PR_KIND(x.kind))}</b><div class="small">${esc(x.details || '')}</div>` }, { h: 'Status', f: x => PR_STATUS(x.status) }, { h: 'Answer', f: x => `<span class="small">${esc(x.note || '')}</span>${x.closedAt ? `<div class="small muted">${fdt(x.closedAt)}</div>` : ''}` }], rows, { noTools: true }) : '<p class="small muted" style="margin:0">No requests.</p>';
    await consentsBox();
  });
  return profileBase(...a) + `<div class="panel" id="privacy"><h3>${ic('shield', 17)} Privacy and my data</h3><div class="pb">
    <p style="margin-top:0">Your personal data is used only to run this helpdesk (Personal Data Protection Act No. 9 of 2022). ${u.privacyAcceptedAt ? `You accepted the privacy notice on ${fdt(u.privacyAcceptedAt)}.` : ''}</p>
    <div class="actions"><button class="btn" data-act="privacy-show">Read the privacy notice</button><button class="btn" data-act="my-data">${ic('download', 15)} Download my data</button><button class="btn" data-act="privacy-request">Make a request</button></div>
    <h4 style="margin:14px 0 6px">My consents</h4><div id="myConsents"><div class="small muted">Loading…</div></div>
    <h4 style="margin:14px 0 6px">My requests</h4><div id="myPrivReq"><div class="small muted">Loading…</div></div></div></div>`;
};
/* consent per purpose: switch on or off at any time; every change is kept (Profile › Privacy and my data) */
const CONSENTS = [['EMAIL', 'Ticket updates by e-mail', 'Replies, questions and results of your tickets are also sent to your e-mail address.'],
  ['PUSH', 'Notifications on my phone or computer', 'Switching this off removes the notifications from all your devices. You can switch them on again in My profile.'],
  ['SURVEY', 'Satisfaction questions', 'A short rating question after a ticket is solved.']];
async function consentsBox() {
  const box = $('#myConsents'); if (!box) return;
  const r = await api('GET', 'me/consents').catch(() => null); if (!r) { box.innerHTML = ''; return; }
  const cur = p => r.current.find(x => x.purpose === p) || {};
  box.innerHTML = CONSENTS.map(([p, l, h]) => `<label class="chk" style="align-items:flex-start"><input type="checkbox" data-change="consent" data-p="${p}" ${cur(p).given ? 'checked' : ''}>
      <span><b>${esc(l)}</b><span class="small muted" style="display:block">${esc(h)}${cur(p).at ? ' · ' + esc(fdt(cur(p).at)) : ''}</span></span></label>`).join('') +
    (r.history.length ? `<details style="margin-top:8px"><summary class="small">History (${r.history.length})</summary>${table([{ h: 'When', f: x => fdt(x.at), v: x => x.at }, { h: 'Purpose', f: x => esc((CONSENTS.find(c => c[0] === x.purpose) || [, x.purpose])[1]) }, { h: 'Answer', f: x => x.given ? `<span class="badge b-green">${esc(tr('Given'))}</span>` : `<span class="badge b-red">${esc(tr('Withdrawn'))}</span>` }], r.history, { noTools: true })}</details>` : '');
}
ACT['consent'] = async el => {
  await api('POST', 'me/consents', { purpose: el.dataset.p, given: el.checked, lang: LANG() });
  toast(el.checked ? 'Thank you – saved.' : 'Saved. You can switch it on again at any time.');
  // the profile form above shows the e-mail choice too: draw the page again so both agree
  S.me = null; render();
};
ACT['my-data'] = async () => {
  const d = await api('GET', 'me/data');
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(d, null, 2)], { type: 'application/json' }));
  a.download = 'my-data-' + S.me.user.userName + '-' + localDay() + '.json'; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  toast('Your data is downloaded.');
};
ACT['privacy-request'] = () => modal('Make a privacy request', `<p class="small muted" style="margin-top:0">An administrator answers within the time the law allows. You get a notification with the answer.</p>
  <label class="f req" for="prK">What are you asking for?</label><select class="inp" id="prK">${PR_KINDS.map(k => `<option value="${k[0]}">${esc(k[1])}</option>`).join('')}</select>
  <label class="f" for="prD">Details</label><textarea class="inp" id="prD" rows="4" maxlength="2000" placeholder="e.g. my mobile number is now 077 …"></textarea>`,
[{ label: 'Cancel' }, { label: 'Send request', cls: 'pri', run: async ov => { await api('POST', 'me/privacy/request', { kind: val(ov, '#prK'), details: val(ov, '#prD') }); toast('Request sent.'); render(); } }]);

/* ---------------------------------------------------------------- guides and documents */
const GUIDE_AUD = [['ALL', 'Everyone'], ['IR', 'Stores (and SPAR IT)'], ['VENDOR', 'Vendor (and SPAR IT)'], ['SPAR', 'SPAR IT only']];
const guideHref = g => g.fileId ? '/api/guides/file/' + g.fileId : g.url;
const guidesBase = VIEW.guides;
VIEW.guides = async (...a) => {
  const items = await api('GET', 'guides').catch(() => []);
  const card = g => { const href = guideHref(g), blank = !String(href).startsWith('#/'); return `<div class="panel guide"><div class="pb"><div class="guide-ic">${ic(g.fileId ? 'pdf' : blank ? 'link' : 'book', 26)}</div><div class="guide-tx"><h3 data-no-i18n>${esc(g.title)}</h3><p data-no-i18n>${esc(g.text || '')}</p>
    <a class="btn ${blank ? 'pri' : ''}" href="${attr(href)}" ${blank ? 'target="_blank" rel="noopener"' : ''}>${g.fileId ? 'Open PDF' : 'Open'}</a></div></div></div>`; };
  const privacyCard = `<div class="panel guide"><div class="pb"><div class="guide-ic">${ic('shield', 26)}</div><div class="guide-tx"><h3>Privacy notice</h3><p>How your personal data is used and your rights under the PDPA (No. 9 of 2022).</p><a class="btn" href="#/privacy">Open page</a></div></div></div>`;
  let html = await guidesBase(...a);
  html = html.replace('<div class="guides">', '<div class="guides">' + items.map(card).join('') + privacyCard);
  if (S.me.isAdmin) html = html.replace('</p></div></div>', '</p></div><div class="actions"><a class="btn" href="#/admin/guides">' + ic('plus', 15) + ' Add or change guides</a></div></div>');
  return html;
};

/* ---------------------------------------------------------------- New ticket: administrators change the areas and choices */
const newBase = VIEW.new;
VIEW.new = async r => {
  const html = await newBase(r);
  if (!S.me.isSup || typeof html !== 'string') return html;
  if (!r.parts[1]) return html.replace(/<\/div>$/, `<a class="tile tile-add" href="#/admin/services">${ic('plus', 28)}<b>Add or change areas</b><span>Admin › Services – the tiles on this page</span></a></div>
    <p class="small muted">The choices under "What is it about?" are in <a href="#/admin/types">Admin › Issue types and forms</a>. Labels and texts: <a href="#/admin/texts">Admin › Wording and labels</a>.</p>`);
  return html;
};
const nfBase = nfRender;
nfRender = function () {
  nfBase.apply(this, arguments);
  const box = $('#nfBox'); if (!box) return;
  const d = $('#nfDesc'); if (d && !$('#nfPdpa')) d.insertAdjacentHTML('afterend', `<div class="help pdpa-hint" id="nfPdpa">${ic('shield', 14)} Do not type card numbers, PINs, passwords or customers' personal details. Photos must not show customers' faces or card details.</div>`);
  if (S.me.isSup) { const chips = box.querySelector('.chips'); if (chips && !$('#nfAdm')) chips.insertAdjacentHTML('afterend', `<div class="small" id="nfAdm" style="margin-top:4px"><a href="#/admin/types">Add or change these choices</a></div>`); }
};

/* ---------------------------------------------------------------- report header: logo, title, period, stores, filters */
function scopeInfo() {
  const cat = S.cat || { sites: [], services: [] }, m = S.me;
  let sites = cat.sites;
  if (RF.site) sites = sites.filter(s => String(s.id) === String(RF.site));
  else if (RF.org) sites = sites.filter(s => String(s.orgId) === String(RF.org));
  const name = (arr, id) => { const x = (arr || []).find(o => String(o.id) === String(id)); return x ? x.name : id; };
  const f = [];
  if (RF.org) f.push('IR organisation: ' + ((cat.sites.find(s => String(s.orgId) === String(RF.org)) || {}).org || RF.org));
  if (RF.service) f.push('Service: ' + name(cat.services, RF.service));
  if (RF.priority) f.push('Priority: ' + PRIO[RF.priority]);
  if (RF.kind) f.push('Type: ' + (RF.kind === 'INCIDENT' ? 'Incidents' : 'Requests'));
  if (RF.team) f.push('Team: ' + name(m.teams, RF.team));
  if (RF.vendor) f.push('Vendor: ' + name(m.vendors, RF.vendor));
  if (RF.state) f.push('Status: ' + (RF.state === 'OPEN' ? 'Open' : 'Resolved / closed'));
  const all = !RF.site && !RF.org && m.isSpar;
  return {
    period: (RF.from ? fd(RF.from) : 'Start') + ' – ' + (RF.to ? fd(RF.to) : 'today'),
    storeLine: (all ? 'All SaveMor stores' : m.isVendor ? 'Stores with tickets passed to ' + m.user.orgName : sites.length === 1 ? 'Store' : 'Stores') + ' (' + sites.length + '): ' + sites.map(s => s.name).join(', '),
    filters: f.length ? f.join(' · ') : 'No other filters',
    by: 'Generated ' + fdt(new Date().toISOString()) + ' by ' + m.user.name + ' (' + m.user.orgName + ')',
  };
}
const brandName = () => ((S.me && S.me.brand) || (S.status && S.status.brand) || {}).name || 'SPAR SaveMor';
/* ---------------------------------------------------------------- Excel (.xlsx) with logo, title, period, stores */
let LOGO_IMG;
async function logoImg() { if (LOGO_IMG === undefined) LOGO_IMG = window.SparXlsx ? await SparXlsx.image('/api/brand/logo', 46) : null; return LOGO_IMG; }
const brandHex = () => (getComputedStyle(document.documentElement).getPropertyValue('--brand').trim() || '#EC303F');
/** One sheet: logo, title and the report details, then a table (head + rows). */
function sheet(name, title, info, head, rows, opts) {
  opts = opts || {};
  const n = Math.max(4, head.length), last = SparXlsx.colName(n - 1), out = [], merges = [], heights = {};
  if (opts.logo) { out.push([], [], []); heights[0] = heights[1] = heights[2] = 18; }
  const add = (v, s, h) => { const r = out.length; out.push([{ v, s }]); merges.push(`A${r + 1}:${last}${r + 1}`); if (h) heights[r] = h; };
  add(title, 'title', 24);
  if (info) { add(tr('Period') + ': ' + info.period, 'sub'); add(info.storeLine, 'sub', Math.min(120, 15 * Math.ceil(info.storeLine.length / (n * 16)))); add(tr('Filters') + ': ' + info.filters, 'sub'); add(info.by, 'sub'); }
  out.push([]);
  const hr = out.length; out.push(head.map(h => ({ v: h, s: 'head' })));
  for (const r of rows) out.push(r.map(v => (v && typeof v === 'object') ? v : { v: v == null ? '' : (typeof v === 'number' ? v : String(v)), s: typeof v === 'number' ? 'num' : 'cell' }));
  const cols = opts.cols || head.map((h, i) => Math.min(60, Math.max(10, String(h).length + 2, ...rows.slice(0, 300).map(r => String(r[i] == null ? '' : (r[i].v != null ? r[i].v : r[i])).length * 1.05 + 2))));
  while (cols.length < n) cols.push(14);
  return { name, rows: out, merges, heights, cols, freeze: hr + 1, autoFilter: rows.length ? `A${hr + 1}:${SparXlsx.colName(head.length - 1)}${hr + rows.length + 1}` : null, image: opts.logo || null };
}
async function saveXlsx(base, sheets) {
  SparXlsx.download((base + ' ' + localDay()).replace(/[\\/:*?"<>|]+/g, ' ') + '.xlsx', sheets, { brand: brandHex(), title: base, author: S.me.user.name });
  toast('Excel file saved.');
}

/* ---------------------------------------------------------------- admin: privacy, wording, guides, test site */
ADM_TABS.push(['texts', 'Wording and labels'], ['guides', 'Guides and documents'], ['privacy', 'Privacy (PDPA)']);
const MY_TABS = ['texts', 'guides', 'privacy', 'testsite'];
const adminBase = VIEW.admin;
let ADM_PRIV = null, ADM_TEXTS = [], ADM_GUIDES = [];
function admHead(tab, t, h) {
  const tabs = `<nav class="chips">${ADM_TABS.filter(x => S.me.isAdmin || ['orgs', 'sites', 'items', 'services', 'types', 'audit'].includes(x[0])).map(([k, l]) => `<button data-act="go" data-href="#/admin/${k}" aria-pressed="${tab === k}">${esc(l)}</button>`).join('')}</nav>`;
  return `<div class="page-h"><div><h1>${esc(t)}</h1><p>${esc(h || '')}</p></div></div>${tabs}`;
}
VIEW.admin = async r => {
  const tab = r.parts[1] || 'orgs';
  // the test site tab exists only on the test site (the status arrives after the scripts load)
  if (S.status && S.status.site === 'Test' && !ADM_TABS.some(x => x[0] === 'testsite')) ADM_TABS.push(['testsite', 'Test site']);
  if (!MY_TABS.includes(tab) || !S.me.isSup) return adminBase(r);
  if (!S.me.isAdmin) return admHead(tab, 'Admin') + '<div class="alert info">Only SPAR IT administrators can change this.</div>';
  if (tab === 'texts') return admTexts();
  if (tab === 'guides') return admGuides();
  if (tab === 'privacy') return admPrivacy();
  if (tab === 'testsite') return admTestSite();
};

/* wording and labels */
const SUGGEST = ['What is it about?', 'Report a problem', 'Report a problem or request', 'New ticket for a store', 'Short title', 'What happened?', 'How is the store affected?', 'Call-back number', 'Send to SPAR IT', 'Photos / screenshots / files',
  'Home', 'Dashboard', 'Our tickets', 'Tickets', 'New ticket', 'Self-help', 'Knowledge', 'Service status', 'Reports', 'Report maker', 'Our users', 'Our stores', 'Users', 'Admin', 'Guides', 'Our queue', 'UC performance',
  'The store cannot trade', 'Part of the store is affected', 'Slow, or there is a workaround', 'Request or question', 'Before you send', 'Waiting for your reply', 'Resolved – please confirm', 'Sign in', 'My profile'];
async function admTexts() {
  const [t, cat] = await Promise.all([api('GET', 'admin/settings/texts'), catalogue()]);
  ADM_TEXTS = (t.items || []).slice();
  const sug = [...new Set(SUGGEST.concat(cat.services.map(s => s.name), cat.types.map(x => x.name)))];
  return admHead('texts', 'Wording and labels', 'Change any text on the screens – menu names, field names such as "What is it about?", buttons – in English, Sinhala and Tamil. Leave a language empty to keep its standard wording.') + `
    <div class="alert info">The areas (tiles) on the New ticket page are in <a href="#/admin/services">Services</a>, and the choices under "What is it about?" in <a href="#/admin/types">Issue types and forms</a> – add, rename or switch them off there.</div>
    <div class="actions" style="margin-bottom:10px"><button class="btn pri" data-act="tx-edit">${ic('plus', 15)} Change a text</button></div>
    <div class="panel">${table([{ h: 'Text on the screen', f: x => `<span data-no-i18n>${esc(x.from)}</span>`, v: x => x.from }, { h: 'English', f: x => `<span data-no-i18n>${esc(x.en || '')}</span>`, v: x => x.en || '' }, { h: 'සිංහල', f: x => `<span data-no-i18n>${esc(x.si || '')}</span>`, v: x => x.si || '' }, { h: 'தமிழ்', f: x => `<span data-no-i18n>${esc(x.ta || '')}</span>`, v: x => x.ta || '' },
      { h: '', f: x => `<button class="btn sm" data-act="tx-edit" data-i="${ADM_TEXTS.indexOf(x)}">Edit</button> <button class="btn sm" data-act="tx-del" data-i="${ADM_TEXTS.indexOf(x)}">Remove</button>` }], ADM_TEXTS, { empty: 'No changes yet – every screen uses the standard wording.' })}</div>
    <datalist id="txSug" data-no-i18n>${sug.map(s => `<option value="${attr(s)}"></option>`).join('')}</datalist>`;
}
async function txSave(items) { await api('PUT', 'admin/settings/texts', { items }); toast('Saved. Everyone sees the new wording within about 20 seconds.'); if (S.me.brand) S.me.brand.texts = items; applyTexts(items); setTimeout(() => location.reload(), 900); }
ACT['tx-edit'] = el => {
  const i = el.dataset.i != null ? +el.dataset.i : -1, x = i >= 0 ? ADM_TEXTS[i] : { from: '', en: '', si: '', ta: '' };
  modal(i >= 0 ? 'Change a text' : 'Change a text', `<div data-no-i18n><label class="f req" for="txF">Text on the screen now (in English, exactly as shown)</label><input class="inp" id="txF" list="txSug" maxlength="500" value="${attr(x.from)}" placeholder="e.g. What is it about?">
    <div class="help">Start typing to see suggestions. Write the English text even when you change only Sinhala or Tamil.</div>
    <label class="f" for="txE">New English wording</label><input class="inp" id="txE" maxlength="500" value="${attr(x.en || '')}">
    <label class="f" for="txS">සිංහල (Sinhala)</label><input class="inp" id="txS" maxlength="500" value="${attr(x.si || '')}" lang="si">
    <label class="f" for="txT">தமிழ் (Tamil)</label><input class="inp" id="txT" maxlength="500" value="${attr(x.ta || '')}" lang="ta"></div>`,
  [{ label: 'Cancel' }, { label: 'Save', cls: 'pri', run: async ov => {
    const n = { from: val(ov, '#txF'), en: val(ov, '#txE'), si: val(ov, '#txS'), ta: val(ov, '#txT') };
    if (!n.from) throw new Error('Write the text that is on the screen now.');
    if (!n.en && !n.si && !n.ta) throw new Error('Write the new wording in at least one language.');
    const items = ADM_TEXTS.filter((y, j) => j !== i && y.from.trim().toLowerCase() !== n.from.toLowerCase()); items.push(n);
    await txSave(items);
  } }]);
};
ACT['tx-del'] = el => confirmBox('Remove the change', 'The standard wording comes back for everyone.', 'Remove', async () => { await txSave(ADM_TEXTS.filter((y, j) => j !== +el.dataset.i)); }, true);

/* guides and documents */
async function admGuides() {
  const g = await api('GET', 'admin/settings/guides'); ADM_GUIDES = (g.items || []).slice();
  const aud = a => (GUIDE_AUD.find(x => x[0] === a) || ['', a])[1];
  return admHead('guides', 'Guides and documents', 'Add your own guides, procedures and forms to the Guides page – a PDF file or a link – and choose who sees them. The built-in user guide and journey stay.') + `
    <div class="actions" style="margin-bottom:10px"><button class="btn pri" data-act="gd-edit">${ic('plus', 15)} Add a guide</button><a class="btn" href="#/guides">See the Guides page</a></div>
    <div class="panel">${table([{ h: 'Order', f: x => `<button class="btn sm" data-act="gd-move" data-i="${ADM_GUIDES.indexOf(x)}" data-d="-1" aria-label="Up">↑</button> <button class="btn sm" data-act="gd-move" data-i="${ADM_GUIDES.indexOf(x)}" data-d="1" aria-label="Down">↓</button>` },
      { h: 'Guide', f: x => `<b data-no-i18n>${esc(x.title)}</b><div class="small muted" data-no-i18n>${esc(x.text || '')}</div>`, v: x => x.title }, { h: 'Who sees it', f: x => esc(aud(x.audience)), v: x => aud(x.audience) },
      { h: 'Document', f: x => x.fileId ? `<a href="/api/guides/file/${attr(x.fileId)}" target="_blank" rel="noopener">📄 ${esc(x.fileName || 'PDF')}</a>` : `<a href="${attr(x.url)}" ${x.url.startsWith('#/') ? '' : 'target="_blank" rel="noopener"'} class="small mono">${esc(x.url)}</a>` },
      { h: '', f: x => `<button class="btn sm" data-act="gd-edit" data-i="${ADM_GUIDES.indexOf(x)}">Edit</button> <button class="btn sm" data-act="gd-del" data-i="${ADM_GUIDES.indexOf(x)}">Remove</button>` }], ADM_GUIDES, { noTools: true, empty: 'No guides added yet.' })}</div>`;
}
async function gdSave(items) { await api('PUT', 'admin/settings/guides', { items }); toast('Guides saved.'); render(); }
ACT['gd-edit'] = el => {
  const i = el.dataset.i != null ? +el.dataset.i : -1, x = i >= 0 ? ADM_GUIDES[i] : { title: '', text: '', audience: 'ALL', url: '', fileId: '' };
  modal(i >= 0 ? 'Edit guide' : 'Add a guide', `<label class="f req" for="gdT">Title</label><input class="inp" id="gdT" maxlength="150" value="${attr(x.title)}">
    <label class="f" for="gdX">Short description</label><textarea class="inp" id="gdX" rows="2" maxlength="500">${esc(x.text || '')}</textarea>
    <label class="f req" for="gdA">Who sees it</label><select class="inp" id="gdA">${GUIDE_AUD.map(a => `<option value="${a[0]}" ${x.audience === a[0] ? 'selected' : ''}>${esc(a[1])}</option>`).join('')}</select>
    <label class="f" for="gdF">PDF file (max 20 MB)</label><input class="inp" type="file" id="gdF" accept="application/pdf,.pdf">${x.fileId ? `<div class="help">Now: ${esc(x.fileName || 'PDF')} – choose a file only to replace it.</div>` : ''}
    <label class="f" for="gdU">…or a link</label><input class="inp" id="gdU" value="${attr(x.url || '')}" placeholder="https://… or #/kb"><div class="help">Use a link instead of a file, e.g. a SharePoint page (https://…) or a helpdesk page (#/kb).</div>`,
  [{ label: 'Cancel' }, { label: 'Save', cls: 'pri', run: async ov => {
    const n = { id: x.id || Math.random().toString(36).slice(2, 10), title: val(ov, '#gdT'), text: val(ov, '#gdX'), audience: val(ov, '#gdA'), url: val(ov, '#gdU'), fileId: x.fileId || '', fileName: x.fileName || '', addedAt: x.addedAt || new Date().toISOString() };
    const f = ov.querySelector('#gdF').files[0];
    if (f) {
      if (f.size > 20 * 1048576) throw new Error('The PDF is larger than 20 MB.');
      const data = await new Promise((ok, bad) => { const r = new FileReader(); r.onerror = () => bad(new Error('The file could not be read.')); r.onload = () => ok(r.result); r.readAsDataURL(f); });
      const up = await api('POST', 'admin/guides/file', { name: f.name, data: String(data).replace(/^data:[^;]*;/, 'data:application/pdf;') });
      n.fileId = up.fileId; n.fileName = f.name; n.url = '';
    } else if (n.url) { n.fileId = ''; n.fileName = ''; }
    if (n.title.length < 3) throw new Error('Write a title (at least 3 letters).');
    if (!n.url && !n.fileId) throw new Error('Choose a PDF file or write a link.');
    const items = ADM_GUIDES.slice(); if (i >= 0) items[i] = n; else items.push(n);
    await gdSave(items);
  } }]);
};
ACT['gd-del'] = el => confirmBox('Remove guide', 'Remove this guide from the Guides page?', 'Remove', async () => { await gdSave(ADM_GUIDES.filter((y, j) => j !== +el.dataset.i)); }, true);
ACT['gd-move'] = async el => { const i = +el.dataset.i, j = i + +el.dataset.d; if (j < 0 || j >= ADM_GUIDES.length) return; const a = ADM_GUIDES.slice(); [a[i], a[j]] = [a[j], a[i]]; await gdSave(a); };

/* privacy (PDPA) */
async function admPrivacy() {
  const [p, st] = await Promise.all([api('GET', 'admin/settings/privacy'), api('GET', 'admin/privacy')]);
  ADM_PRIV = p; const open = st.requests.filter(x => x.status === 'OPEN').length;
  const f = (k, l, t) => `<div><label class="f" for="pv_${k}">${esc(l)}</label><input class="inp" id="pv_${k}" ${t ? `type="${t}"` : ''} value="${attr(p[k] == null ? '' : p[k])}"></div>`;
  const area = (k, l, lang) => `<div class="full"><label class="f ${k === 'notice' ? 'req' : ''}" for="pv_${k}">${esc(l)}</label><textarea class="inp notice-src" id="pv_${k}" rows="10" ${lang ? `lang="${lang}"` : ''} data-no-i18n>${esc(p[k] || '')}</textarea></div>`;
  return admHead('privacy', 'Privacy (PDPA)', 'Sri Lanka Personal Data Protection Act No. 9 of 2022: the privacy notice every user accepts, the Data Protection Officer, how long records are kept, and requests from people about their data.') + `
    <div class="kpis"><div class="kpi"><span>Notice version</span><b>${esc(st.version)}</b></div><div class="kpi"><span>Accepted</span><b>${st.accepted} / ${st.active}</b><small>active users</small></div><div class="kpi"><span>Not yet accepted</span><b>${st.pending.length}</b><small>asked at next sign-in</small></div><a class="kpi" href="#privReq"><span>Open requests</span><b style="${open ? 'color:var(--amber)' : ''}">${open}</b></a></div>
    <div class="panel"><h3>Privacy notice and contacts</h3><div class="pb"><div class="fgrid">
      ${f('controller', 'Controller (company name)')}${f('dpoName', 'Data Protection Officer')}${f('dpoEmail', 'DPO e-mail', 'email')}${f('dpoPhone', 'DPO phone')}${f('retentionYears', 'Keep ticket records for (years)', 'number')}
      ${area('notice', 'Notice – English', '')}${area('noticeSi', 'Notice – සිංහල', 'si')}${area('noticeTa', 'Notice – தமிழ்', 'ta')}</div>
      <p class="small muted">Write headings as <span class="mono">## Heading</span> and list items as <span class="mono">- item</span>. {controller}, {retention} and {dpo} are filled in automatically. <b>Changing any notice text makes it a new version: every user accepts it again at the next sign-in.</b></p>
      <div class="actions"><button class="btn pri" data-act="pv-save">Save</button><button class="btn" data-act="privacy-show">Preview</button><a class="btn" href="#/privacy">Public page</a></div></div></div>
    <div class="panel" id="privReq"><h3>Requests from people about their data</h3>${table([{ h: 'Asked', f: x => fdt(x.createdAt), v: x => x.createdAt }, { h: 'Person', f: x => `<b>${esc(x.name)}</b><div class="small muted">${esc(x.userName)} · ${esc(x.org)}</div>`, v: x => x.name },
      { h: 'Request', f: x => `<b>${esc(PR_KIND(x.kind))}</b><div class="small" data-no-i18n>${esc(x.details || '')}</div>`, v: x => x.kind }, { h: 'Status', f: x => PR_STATUS(x.status), v: x => x.status },
      { h: 'Answer', f: x => x.status === 'OPEN' ? `<button class="btn sm pri" data-act="pv-answer" data-id="${x.id}">Answer</button>` : `<span class="small" data-no-i18n>${esc(x.note || '')}</span><div class="small muted">${esc(x.closedByName || '')} · ${fdt(x.closedAt)}</div>` }], st.requests, { empty: 'No requests.' })}</div>
    <div class="panel"><h3>Users who have not accepted the current notice</h3>${table([{ h: 'Name', f: x => esc(x.name) }, { h: 'User name', f: x => `<span class="mono small">${esc(x.userName)}</span>`, v: x => x.userName }, { h: 'Organisation', f: x => esc(x.org) }, { h: 'Role', f: x => esc(ROLE_L[x.role] || x.role), v: x => x.role }, { h: 'Last sign-in', f: x => fdt(x.lastSignIn), v: x => x.lastSignIn || '' }], st.pending, { empty: 'Everybody has accepted the current notice.' })}</div>
    <div class="panel"><h3>Good practice</h3><div class="pb small"><ul style="margin:0;padding-left:18px">
      <li>Collect only what is needed to fix the problem: no card numbers, PINs, passwords or customers' details in tickets (the report form reminds people).</li>
      <li>Answer requests without delay; record what was done in the answer.</li><li>Switch off accounts of people who leave (Users) – store owners do this for their staff.</li>
      <li>Report a personal data breach to the Data Protection Authority without delay, as the Act requires.</li><li>Every view of personal data downloads and every change is in the Audit log.</li></ul></div></div>`;
}
ACT['pv-save'] = async () => {
  const b = {}; ['controller', 'dpoName', 'dpoEmail', 'dpoPhone', 'notice', 'noticeSi', 'noticeTa'].forEach(k => { b[k] = $('#pv_' + k).value.trim(); }); b.retentionYears = +$('#pv_retentionYears').value || 0;
  const changed = ['notice', 'noticeSi', 'noticeTa'].some(k => b[k] !== (ADM_PRIV[k] || '').trim());
  const run = async () => { await api('PUT', 'admin/settings/privacy', b); PRIVACY = null; toast(changed ? 'Saved as a new version. Everybody accepts it at the next sign-in.' : 'Saved.'); await loadMeSoft(); render(); };
  if (changed) confirmBox('New version of the notice', 'The notice text changed. Every user, you too, must read and accept it again. Continue?', 'Save new version', run); else await run();
};
async function loadMeSoft() { try { const m = await api('GET', 'me'); S.me.privacyVersion = m.privacyVersion; S.me.user.privacyVersion = m.user.privacyVersion; privacyGate(); } catch (e) { /* next page load */ } }
ACT['pv-answer'] = el => modal('Answer the request', `<label class="f req" for="paS">Result</label><select class="inp" id="paS"><option value="DONE">Done</option><option value="REJECTED">Not possible</option></select>
  <label class="f req" for="paN">What was done (the person sees this)</label><textarea class="inp" id="paN" rows="4" maxlength="2000" placeholder="e.g. Mobile number corrected on 12 Oct."></textarea>
  <p class="small muted">For a copy of data, the person can also use "Download my data" in My profile.</p>`,
[{ label: 'Cancel' }, { label: 'Send answer', cls: 'pri', run: async ov => { await api('POST', `admin/privacy/requests/${el.dataset.id}/close`, { status: val(ov, '#paS'), note: val(ov, '#paN') }); toast('Answer sent.'); render(); } }]);

/* test site: training data and test case scenarios */
const TC_KEY = 'spar.hd.testresults';
const tcLoad = () => { try { return JSON.parse(localStorage.getItem(TC_KEY) || '{}') || {}; } catch (e) { return {}; } };
const tcSaveAll = o => { try { localStorage.setItem(TC_KEY, JSON.stringify(o)); } catch (e) { /* not saved */ } };
const TC_RES = [['', 'Not run'], ['PASS', 'Pass'], ['FAIL', 'Fail'], ['BLOCKED', 'Blocked']];
let TC_SET = 'savemor', TD_RESULT = null;
async function admTestSite() {
  if (!(S.status && S.status.site === 'Test')) return admHead('testsite', 'Test site') + '<div class="alert warn">This is the live site. Training data and test tools are only on the test site.</div>';
  const cases = ((window.SPAR_TESTCASES || {})[TC_SET] || []), res = tcLoad();
  const count = k => cases.filter(c => ((res[c[0]] || {}).r || '') === k).length;
  const tdHtml = TD_RESULT ? `<div class="alert ${TD_RESULT.loaded ? 'ok' : 'info'}">${esc(TD_RESULT.message)}</div>${TD_RESULT.users && TD_RESULT.users.length ? table([{ h: 'User name', f: u => `<span class="mono">${esc(u.userName)}</span>` }, { h: 'Name', f: u => esc(u.name) }, { h: 'Role', f: u => esc(u.role) }], TD_RESULT.users, { noTools: true }) : ''}
    ${TD_RESULT.password ? `<p class="small">Training password for all trn.* users: <b class="mono" data-no-i18n>${esc(TD_RESULT.password)}</b> (test site only).</p>` : ''}` : '';
  return admHead('testsite', 'Test site', 'Practice data and test scenarios. Nothing here exists on the live site, and no e-mails are sent to people from the test site.') + `
    <div class="grid2" style="align-items:start"><div class="panel"><h3>${ic('flask', 17)} Training data</h3><div class="pb">
      <p style="margin-top:0">Adds an IR company <b>Training Traders</b> with three stores and their tills, one user for each role (trn.owner, trn.manager, trn.staff, trn.agent, trn.vendor) and ten tickets in different states. Loading it again does nothing.</p>
      <button class="btn pri" data-act="td-load">Load training data</button><div id="tdOut" style="margin-top:10px">${tdHtml}</div></div></div>
    <div class="panel"><h3>Test results on this computer</h3><div class="pb"><div class="kpis" style="margin:0">${[['PASS', 'Pass'], ['FAIL', 'Fail'], ['BLOCKED', 'Blocked'], ['', 'Not run']].map(([k, l]) => `<div class="kpi"><span>${l}</span><b>${count(k)}</b></div>`).join('')}</div>
      <div class="actions" style="margin-top:10px"><button class="btn" data-act="tc-xlsx">${ic('xls', 15)} Excel</button><button class="btn" data-act="tc-print">${ic('pdf', 15)} PDF / print</button><button class="btn" data-act="tc-reset">Clear results</button></div></div></div></div>
    <div class="panel"><h3>Test case scenarios</h3><div class="pb" style="padding-bottom:0"><nav class="chips no-print">${[['savemor', 'SaveMor Partner Portal'], ['corporate', 'SPAR corporate system']].map(([k, l]) => `<button data-act="tc-set" data-k="${k}" aria-pressed="${TC_SET === k}">${l}</button>`).join('')}</nav></div>
      <div class="tbl-wrap"><table class="t tc"><thead><tr><th>ID</th><th>Area</th><th>Who</th><th>Steps</th><th>Expected result</th><th>Result</th><th>Notes</th></tr></thead><tbody data-no-i18n>
      ${cases.map(c => { const x = res[c[0]] || {}; return `<tr class="tc-${(x.r || 'none').toLowerCase()}"><td class="mono" data-l="ID">${esc(c[0])}</td><td data-l="Area">${esc(c[1])}</td><td data-l="Who">${esc(c[2])}</td><td data-l="Steps">${esc(c[3])}</td><td data-l="Expected">${esc(c[4])}</td>
        <td data-l="Result"><select class="inp" data-change="tc-res" data-id="${attr(c[0])}">${TC_RES.map(o => `<option value="${o[0]}" ${(x.r || '') === o[0] ? 'selected' : ''}>${o[1]}</option>`).join('')}</select></td>
        <td data-l="Notes"><input class="inp" data-change="tc-note" data-id="${attr(c[0])}" value="${attr(x.n || '')}" placeholder="what happened"></td></tr>`; }).join('')}</tbody></table></div></div>`;
}
ACT['td-load'] = async el => {
  el.disabled = true;
  try { TD_RESULT = await api('POST', 'admin/testdata', {}); S.cat = null; render(); } finally { el.disabled = false; }
};
ACT['tc-set'] = el => { TC_SET = el.dataset.k; render(); };
ACT['tc-res'] = el => { const o = tcLoad(); o[el.dataset.id] = Object.assign(o[el.dataset.id] || {}, { r: el.value, at: new Date().toISOString(), by: S.me.user.name }); tcSaveAll(o); const tr0 = el.closest('tr'); tr0.className = 'tc-' + (el.value || 'none').toLowerCase(); };
ACT['tc-note'] = el => { const o = tcLoad(); o[el.dataset.id] = Object.assign(o[el.dataset.id] || {}, { n: el.value }); tcSaveAll(o); };
ACT['tc-reset'] = () => confirmBox('Clear results', 'Clear all test results saved on this computer?', 'Clear', async () => { tcSaveAll({}); render(); }, true);
const tcInfo = n => ({ period: fd(new Date().toISOString()), storeLine: 'Test site: ' + location.host, filters: n + ' scenarios', by: 'Generated ' + fdt(new Date().toISOString()) + ' by ' + S.me.user.name });
ACT['tc-xlsx'] = async () => {
  const res = tcLoad(), logo = await logoImg(), L = Object.fromEntries(TC_RES);
  const sheets = Object.entries(window.SPAR_TESTCASES || {}).map(([k, cases]) => sheet(k === 'savemor' ? 'SaveMor helpdesk' : 'Corporate system', 'Test scenarios – ' + (k === 'savemor' ? 'SaveMor Partner Portal' : 'SPAR corporate system'),
    tcInfo(cases.length),
    ['ID', 'Area', 'Who', 'Steps', 'Expected result', 'Result', 'Notes', 'Tested by', 'Tested at'],
    cases.map(c => { const x = res[c[0]] || {}; return [c[0], c[1], c[2], { v: c[3], s: 'wrap' }, { v: c[4], s: 'wrap' }, { v: L[x.r || ''], s: x.r ? 'bold' : 'cell' }, x.n || '', x.by || '', x.at ? fdt(x.at) : '']; }),
    { logo, cols: [9, 20, 22, 50, 50, 11, 30, 18, 17] }));
  await saveXlsx('Test scenarios', sheets);
};

/* ---------------------------------------------------------------- phone notifications (Web Push)
   Works in Chrome / Edge / Firefox on Android and computers, and on iPhone (iOS 16.4 or later) once the helpdesk is added
   to the Home Screen and opened from there. Needs the secure (https://) address. Each device is turned on separately. */
Object.assign(ICONS, { bellon: 'M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0M2 8a10 10 0 0 1 2-5M22 8a10 10 0 0 0-2-5' });
const PUSH_ASKED = 'spar.hd.pushAsked';
const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && window.isSecureContext;
const b64u = s => { const p = (s + '===='.slice((s.length + 3) % 4)).replace(/-/g, '+').replace(/_/g, '/'); return Uint8Array.from(atob(p), c => c.charCodeAt(0)); };
function deviceName() {
  const u = navigator.userAgent, os = /iphone/i.test(u) ? 'iPhone' : /ipad/i.test(u) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) ? 'iPad' : /android/i.test(u) ? 'Android phone' : /windows/i.test(u) ? 'Windows PC' : /mac os/i.test(u) ? 'Mac' : 'Device';
  const br = /edg\//i.test(u) ? 'Edge' : /samsungbrowser/i.test(u) ? 'Samsung Internet' : /firefox|fxios/i.test(u) ? 'Firefox' : /chrome|crios/i.test(u) ? 'Chrome' : /safari/i.test(u) ? 'Safari' : 'browser';
  return os + ' - ' + br + (isStandalone() ? ' (app)' : '');
}
async function pushSub() { if (!pushSupported()) return null; const reg = await navigator.serviceWorker.ready; return reg.pushManager.getSubscription(); }
/** on | off | blocked | needs-app (iPhone not opened from the Home Screen) | insecure | unsupported */
async function pushState() {
  if (!window.isSecureContext) return 'insecure';
  if (iosTooOld()) return 'ios-old';
  if (isIos() && !isStandalone() && !('PushManager' in window)) return 'needs-app';
  if (!pushSupported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  const sub = await pushSub().catch(() => null);
  return sub && Notification.permission === 'granted' ? 'on' : 'off';
}
async function pushOn() {
  if (isIos() && !isStandalone()) throw new Error('On iPhone: tap Share, then Add to Home Screen, open the helpdesk from the new icon and turn notifications on there.');
  if (!pushSupported()) throw new Error(window.isSecureContext ? 'This browser cannot show notifications. Use Chrome, Edge, Firefox or Safari (iPhone).' : 'Notifications need the secure address of the helpdesk (https://). Ask SPAR IT for it.');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Notifications are blocked for this site. Allow them in the browser or phone settings (Site settings > Notifications), then try again.');
  const reg = await navigator.serviceWorker.ready, key = (await api('GET', 'push/key')).publicKey;
  let sub = await reg.pushManager.getSubscription();
  if (sub && sub.options && sub.options.applicationServerKey) { const a = new Uint8Array(sub.options.applicationServerKey), b = b64u(key); if (a.length !== b.length || a.some((x, i) => x !== b[i])) { await sub.unsubscribe(); sub = null; } }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u(key) });
  await pushSave(sub);
}
async function pushSave(sub) { const j = sub.toJSON(); await api('POST', 'push/subscribe', { endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, device: deviceName() }); }
async function pushOff() { const sub = await pushSub(); if (sub) { await api('POST', 'push/unsubscribe', { endpoint: sub.endpoint }).catch(() => { }); await sub.unsubscribe().catch(() => { }); } }
const PUSH_TEXT = {
  on: 'Notifications are on for this device. You get ticket updates even when the app is closed.',
  off: 'Turn on notifications to get ticket updates on this device, even when the app is closed.',
  blocked: 'Notifications are blocked for this site. Allow them in the browser or phone settings (Site settings > Notifications), then reload.',
  'needs-app': 'On iPhone, notifications work in the installed app: tap Share, then Add to Home Screen, and open the helpdesk from the new icon (iOS 16.4 or later).',
  'ios-old': 'Notifications on iPhone and iPad need iOS 16.4 or later. Please update iOS in Settings > General > Software Update.',
  insecure: 'Notifications need the secure address (https://). Ask SPAR IT for it.',
  unsupported: 'This browser cannot show notifications. Use Chrome, Edge, Firefox, or Safari on iPhone.',
};
function pushPanelHtml(st) {
  return `<div class="panel" id="pushPanel"><h3>${ic('bellon', 17)} Phone notifications</h3><div class="pb"><p style="margin-top:0">${esc(PUSH_TEXT[st] || PUSH_TEXT.off)}</p>
    <div class="actions">${st === 'on' ? `<button class="btn" data-act="push-test">Send a test</button><button class="btn" data-act="push-off">Turn off on this device</button>`
      : st === 'off' ? `<button class="btn pri" data-act="push-on">${ic('bellon', 15)} Turn on notifications</button>` : st === 'needs-app' ? '<a class="btn" href="#/app">How to add to the Home Screen</a>' : ''}</div></div></div>`;
}
ACT['push-on'] = async el => { if (el) el.disabled = true; try { await pushOn(); toast('Notifications are on for this device.'); try { localStorage.setItem(PUSH_ASKED, String(Date.now())); } catch (e) { /* ignore */ } closeModal(); render(); } finally { if (el) el.disabled = false; } };
ACT['push-off'] = async () => { await pushOff(); toast('Notifications are off for this device.'); render(); };
ACT['push-test'] = async () => { await api('POST', 'push/test', {}); toast('Test sent - it should arrive in a few seconds.'); };
ACT['push-later'] = () => { try { localStorage.setItem(PUSH_ASKED, String(Date.now())); } catch (e) { /* ignore */ } closeModal(); };
// profile: the panel for this device
const profilePush = VIEW.profile;
VIEW.profile = (...a) => { after(async () => { const box = $('#pushBox'); if (box) box.outerHTML = pushPanelHtml(await pushState()); }); return profilePush(...a).replace('<div class="panel" id="privacy">', '<div id="pushBox"></div><div class="panel" id="privacy">'); };
// the bell list offers it too
const notifPush = ACT.notif;
ACT.notif = async (...a) => { await notifPush(...a); const d = $('#notifDrop'); if (!d || d.classList.contains('hidden')) return; const st = await pushState();
  if (st === 'off' && !d.querySelector('.push-hint')) d.insertAdjacentHTML('afterbegin', `<div class="ni push-hint" data-act="push-on" style="background:var(--brand-l)"><b>${ic('bellon', 15)} Get these on your phone</b><div class="small">Tap to turn on notifications for this device.</div></div>`); };
// after signing in: keep this device linked to the person, and ask once a week on phones until it is on
const loadMePush = loadMe;
loadMe = async function () {
  await loadMePush.apply(this, arguments);
  setTimeout(async () => {
    try {
      const st = await pushState();
      if (st === 'on') { const sub = await pushSub(); if (sub) await pushSave(sub); return; }
      let last = 0; try { last = +localStorage.getItem(PUSH_ASKED) || 0; } catch (e) { /* ignore */ }
      if (!isPhone() || Date.now() - last < 7 * 864e5 || $('#pgate') || $('.overlay')) return;
      if (st === 'off' || st === 'needs-app') modal('Turn on notifications', `<p style="margin-top:0">${esc(st === 'off' ? 'Get a message on this phone when SPAR IT replies, asks for information or resolves your ticket - even when the app is closed.' : PUSH_TEXT['needs-app'])}</p>`,
        st === 'off' ? [{ label: 'Later', run: () => ACT['push-later']() }, { label: 'Turn on', cls: 'pri', run: () => ACT['push-on']() }] : [{ label: 'OK', run: () => ACT['push-later']() }]);
    } catch (e) { /* notifications are optional on this device */ }
  }, 1500);
};
// signing out: this device stops getting the person's notifications
const signoutPush = ACT.signout;
ACT.signout = async (...a) => { try { const sub = await pushSub(); if (sub) await api('POST', 'push/unsubscribe', { endpoint: sub.endpoint }); } catch (e) { /* signed out anyway */ } return signoutPush(...a); };
// a tapped notification opens the ticket in the open app; reading notifications clears the app badge
if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', e => { if (e.data && e.data.type === 'open' && /^#\//.test(e.data.hash || '')) location.hash = e.data.hash; });
const notifReadPush = ACT['notif-read-all'];
ACT['notif-read-all'] = async (...a) => { await notifReadPush(...a); if (navigator.clearAppBadge) navigator.clearAppBadge().catch(() => { }); };

/* ---------------------------------------------------------------- live updates (no refresh needed)
   Every 5 seconds while the app is open (and at once when it comes back to the front or a phone notification arrives):
   new notifications pop up and update the bell; the open ticket, the ticket list and the home page redraw themselves when
   something changed. Nothing is redrawn while the person is typing or has a form open. */
const LIVE = { lastId: null, busy: false, lastTicketCheck: 0, lastListCheck: 0, listHtml: null, listKey: '' };
const typing = () => { const a = document.activeElement; return !!(a && a.matches('input,textarea,select,[contenteditable="true"]') && a.closest('#view, .overlay')) || !!$('.overlay') || !!$('#pgate'); };
const ticketSig = d => { try { const t = d.ticket; return [t.status, t.priority, t.assigneeId, t.vendorStatus, (d.messages || []).length, ((d.messages || []).slice(-1)[0] || {}).id, (d.files || []).length].join('|'); } catch (e) { return ''; } };
async function softRefresh() {
  const y = window.scrollY, first = S.route.parts[0] || '', replying = document.activeElement && document.activeElement.id === 'tMsg' || !!($('#tMsg') && $('#tMsg').value);
  if (first === 'ticket' && TV && TV.id === +S.route.parts[1]) {
    if ($('.overlay') || $('#pgate')) return;
    if (!window.SPAR_LIVE_ON) { const v = await api('GET', 'tickets/' + TV.id + '/version'); if (v.updatedAt === TV.lastUpdated && v.status === TV.data.ticket.status) return; TV.lastUpdated = v.updatedAt; }
    const d = await api('GET', 'tickets/' + TV.id); const sig = ticketSig(d);
    if (sig === ticketSig(TV.data)) return;
    const before = (TV.data.messages || []).length; TV.data = d;
    if (replying) { const box = $('.conv'); if (box) { const msgs = d.messages.filter(x => TV.chan === 'ALL' || x.channel === TV.chan); box.innerHTML = convHtml(d, msgs, S.me); } }
    else { $('#view').innerHTML = ticketHtml(); afterRender(); window.scrollTo(0, y); }
    wfNewMessages(before, d.messages.length); wfMarkRead(TV.id);
    return;
  }
  if (typing()) return;
  if (['', 'home', 'tickets', 'status'].includes(first)) {
    // build the page in the background and swap it in only when something changed (no "Loading…" flash)
    const seq = tableSeq; AFTER.length = 0;
    const html = await (VIEW[first || 'home'] || VIEW.notfound)(S.route);
    const norm = s => String(s).replace(/(id|data-t)="t\d+(-c)?"/g, '').replace(/(in )?\d+ (min|h|days)( ago)?/g, '');
    const same = LIVE.listHtml != null && LIVE.listKey === location.hash && norm(html) === norm(LIVE.listHtml);
    if (same || typing() || (S.route.parts[0] || '') !== first) { for (let i = seq + 1; i <= tableSeq; i++) TABLES.delete('t' + i); AFTER.length = 0; return; }
    LIVE.listHtml = html; LIVE.listKey = location.hash;
    $('#view').innerHTML = html; afterRender(); window.scrollTo(0, y);
  }
}
async function liveCheck(force) {
  if (LIVE.busy || !S.me || document.visibilityState !== 'visible') return;
  LIVE.busy = true;
  try {
    const n = await api('GET', 'notifications');
    const unread = n.filter(x => !x.readAt).length, top = n.length ? n[0].id : 0;
    // a message on the ticket being read is not news: it appears in the conversation and is marked read there
    const viewing = document.visibilityState === 'visible' && (S.route.parts[0] || '') === 'ticket' ? +S.route.parts[1] : 0;
    const fresh = LIVE.lastId == null ? [] : n.filter(x => x.id > LIVE.lastId && !x.readAt && x.ticketId !== viewing);
    LIVE.lastId = Math.max(LIVE.lastId || 0, top);
    if (unread !== S.me.unread) { S.me.unread = unread; shell(); }
    if (navigator.setAppBadge) (unread ? navigator.setAppBadge(unread) : navigator.clearAppBadge()).catch(() => { });
    fresh.slice(0, 2).reverse().forEach(x => {
      toast(x.title + (x.body ? ' – ' + String(x.body).split('\n')[0].slice(0, 90) : ''));
      const el = $('#toasts .pop-msg:last-child');
      if (el && x.ticketId) { el.style.cursor = 'pointer'; el.addEventListener('click', e => { if (e.target.closest('.pop-x')) return; api('POST', 'notifications/read', { id: x.id }).catch(() => { }); go('#/ticket/' + x.ticketId); }); }
    });
    if (fresh.length && navigator.vibrate) navigator.vibrate(80);
    const page = S.route.parts[0] || '';
    const due = (page === 'ticket' && Date.now() - LIVE.lastTicketCheck > 4000) || (['', 'home', 'tickets', 'status'].includes(page) && Date.now() - LIVE.lastListCheck > 15000);
    if (fresh.length || force || due) { LIVE.lastTicketCheck = LIVE.lastListCheck = Date.now(); await softRefresh(); }
  } catch (e) { /* offline or signed out: the next round tries again */ } finally { LIVE.busy = false; }
}
// with the live connection (pwa.js) the server says when to look; the slow round only catches what has no notification
let liveRound = 0;
// without it, a light check every 30 seconds (Admin setting): never a page reload
setInterval(() => { const every = Math.round(((S.me && S.me.livePollSeconds) || 30) / 5); if (++liveRound % (window.SPAR_LIVE_ON ? 12 : every) === 0) liveCheck(false); }, 5000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') liveCheck(true); });
addEventListener('focus', () => liveCheck(false));
if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', e => { if (e.data && e.data.type === 'refresh') liveCheck(true); });
addEventListener('hashchange', () => { LIVE.lastTicketCheck = LIVE.lastListCheck = Date.now(); LIVE.listHtml = null; });
