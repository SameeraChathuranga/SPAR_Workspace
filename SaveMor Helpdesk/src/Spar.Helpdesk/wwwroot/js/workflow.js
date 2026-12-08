/* Partner Portal workflow screens: myPOS intake, external ticket number, collaborating groups, conversation, read state,
   notification list, admin lists, translation status. Loaded after report-std.js, before pwa.js. Every rule is enforced on the server;
   these screens only offer what the person may do. */
'use strict';
const wfList = key => (((S.cat || {}).workflow || {})[key] || []).filter(x => x.active !== false);
const wfName = (key, code) => { const x = (((S.cat || {}).workflow || {})[key] || []).find(y => y.code === code); return x ? x.label : code; };
const wfOpts = (key, skip) => wfList(key).filter(x => !(skip || []).includes(x.code)).map(x => `<option value="${attr(x.code)}">${esc(x.label)}</option>`).join('');
/** A dialog with a required reason list and a text box. */
async function wfReason(title, listKey, action, opts) {
  opts = opts || {}; await catalogue();
  modal(title, `${opts.intro ? `<p class="small muted" style="margin-top:0">${esc(opts.intro)}</p>` : ''}<label class="f req" for="wfC">${esc(opts.listLabel || 'Reason')}</label><select class="inp" id="wfC"><option value="">Choose…</option>${wfOpts(listKey)}</select>
    <label class="f" for="wfT" style="margin-top:8px">${esc(opts.textLabel || 'More detail')}</label><textarea class="inp" id="wfT" rows="3"></textarea>${opts.partner ? `<label class="f" for="wfP" style="margin-top:8px">Message for the partner (optional, the partner sees this)</label><textarea class="inp" id="wfP" rows="2"></textarea>` : ''}`,
  [{ label: 'Cancel' }, { label: opts.button || title, cls: opts.danger ? 'dan' : 'pri', run: ov => act(action, { reasonCode: val(ov, '#wfC'), reason: val(ov, '#wfT'), partnerNote: opts.partner ? val(ov, '#wfP') : '' }) }]);
}
ACT['mp-accept'] = () => confirmBox('Accept ticket', 'Accept this ticket for myPOS support? The partner and SPAR IT are told.', 'Accept', () => act('mp-accept'));
ACT['mp-reject'] = () => wfReason('Reject ticket', 'rejectReasons', 'mp-reject', { danger: 1, button: 'Reject', intro: 'Reject means myPOS declines responsibility. If it belongs to SPAR IT, use Transfer to SPAR IT instead. The partner and SPAR IT see the reason.' });
ACT['mp-transfer'] = () => wfReason('Transfer to SPAR IT', 'transferReasons', 'mp-transfer', { button: 'Transfer', partner: 1, intro: 'The ticket keeps its number. Your reason stays between SPAR and myPOS.' });
ACT['t-start'] = () => act('start');
ACT['t-hold'] = () => askText('Place on hold', 'Why is it on hold? (the partner sees this)', 'hold');
ACT['t-resume'] = () => act('resume');
ACT['t-escalate'] = () => askText('Escalate', 'Why is it being escalated?', 'escalate', '', 'dan');
ACT['t-close'] = () => askText('Close ticket', 'Reason (needed if the ticket is not resolved)', 'close', '', 'dan');
ACT['t-route'] = () => askText('Send back to myPOS review', 'Why should myPOS review it again?', 'route-review');
ACT['t-wait-spar'] = () => askText('Request SPAR IT input', 'What do you need from SPAR IT?', 'wait-spar');
ACT['t-link'] = () => modal('Link related ticket', '<label class="f req" for="lkN">Ticket number</label><input class="inp" id="lkN" placeholder="TK-2026-0000001">', [{ label: 'Cancel' }, { label: 'Link', cls: 'pri', run: ov => act('link', { other: val(ov, '#lkN') }) }]);
ACT['t-extref'] = async () => {
  await catalogue(); const x = TV.data.extra || {}, has = x.extNumber;
  modal('myPOS ticket number', `<p class="small muted" style="margin-top:0">The number of this ticket in the myPOS system. It can be added at any time after accepting; it is needed before resolving, unless there is a reason for having none.</p>
    <label class="f" for="exN">myPOS ticket number</label><input class="inp" id="exN" maxlength="60" value="${attr(has || '')}">
    ${has ? '<label class="f req" for="exW" style="margin-top:8px">Reason for correcting the number</label><input class="inp" id="exW">' : ''}
    <label class="f" for="exS" style="margin-top:8px">Status in myPOS (optional)</label><input class="inp" id="exS" maxlength="40" value="${attr(x.extStatus || '')}"><label class="f" for="exT" style="margin-top:8px">Notes (optional)</label><input class="inp" id="exT" maxlength="500" value="${attr(x.extNotes || '')}">
    <label class="f" for="exR" style="margin-top:8px">Or: no myPOS ticket, because…</label><select class="inp" id="exR"><option value="">Choose…</option>${wfOpts('noExternalReasons')}</select>`,
  [{ label: 'Cancel' }, { label: 'Save', cls: 'pri', run: ov => act('extref', { number: val(ov, '#exN'), reason: has ? val(ov, '#exW') : '', extStatus: val(ov, '#exS'), notes: val(ov, '#exT'), reasonCode: val(ov, '#exN') ? '' : val(ov, '#exR') }) }]);
};
/* myPOS tickets: Resolve and Close first ask for the myPOS ticket number when it is still missing, then continue as usual.
   The server refuses to resolve without the number (or a reason for having none), so this step cannot be skipped. */
const wfNeedsExtRef = () => { const t = TV.data.ticket, x = TV.data.extra || {}; return t.provider === 'MYPOS' && !!t.staffOnTicket && !x.extNumber && !x.extNoReason; };
function wfAskExtRefThen(next, nextLabel) {
  return catalogue().then(() => modal('myPOS ticket number', `<p class="small muted" style="margin-top:0">Before you continue, enter the number of this ticket in the myPOS system.</p>
    <label class="f" for="exN">myPOS ticket number</label><input class="inp" id="exN" maxlength="60" autocomplete="off">
    <label class="f" for="exS" style="margin-top:8px">Status in myPOS (optional)</label><input class="inp" id="exS" maxlength="40">
    <label class="f" for="exR" style="margin-top:8px">Or: no myPOS ticket, because…</label><select class="inp" id="exR"><option value="">Choose…</option>${wfOpts('noExternalReasons')}</select>`,
  [{ label: 'Cancel' }, { label: nextLabel, cls: 'pri', run: async ov => {
    const number = val(ov, '#exN').trim(), reasonCode = number ? '' : val(ov, '#exR');
    if (!number && !reasonCode) throw new Error('Enter the myPOS ticket number, or choose why there is none.');
    await act('extref', { number, reason: '', extStatus: val(ov, '#exS'), notes: '', reasonCode });
    setTimeout(next, 0);   // open the next dialog after this one has closed
  } }]));
}
const wfResolveBase = ACT['t-resolve'], wfCloseBase = ACT['t-close'];
ACT['t-resolve'] = el => wfNeedsExtRef() ? wfAskExtRefThen(() => wfResolveBase(el), 'Next: resolve') : wfResolveBase(el);
ACT['t-close'] = el => wfNeedsExtRef() ? wfAskExtRefThen(() => wfCloseBase(el), 'Next: close') : wfCloseBase(el);
ACT['t-collab'] = async () => {
  await catalogue();
  modal('Add a collaborating group', `<p class="small muted" style="margin-top:0">The group sees this ticket only, can answer and attach files. It does not become the owner and cannot transfer or resolve it.</p>
    <div class="fgrid"><div><label class="f req" for="clG">Group</label><select class="inp" id="clG">${wfOpts('collabGroups')}</select></div><div><label class="f req" for="clK">What is needed</label><select class="inp" id="clK">${wfOpts('collabTypes')}</select></div></div>
    <label class="f req" for="clR" style="margin-top:8px">What do you need from them?</label><textarea class="inp" id="clR" rows="3"></textarea><label class="chk" style="margin-top:6px"><input type="checkbox" id="clW"> The ticket waits for their answer</label>`,
  [{ label: 'Cancel' }, { label: 'Add group', cls: 'pri', run: ov => act('collab-add', { group: val(ov, '#clG'), kind: val(ov, '#clK'), reason: val(ov, '#clR'), waiting: val(ov, '#clW') }) }]);
};
ACT['t-collab-del'] = el => confirmBox('Remove group', 'Remove this group? It no longer sees the ticket.', 'Remove', () => act('collab-remove', { id: +el.dataset.id }), true);
ACT['t-collab-done'] = () => askText('Complete your input', 'Your answer (SPAR and myPOS see it)', 'collab-done');

/* ---------------------------------------------------------------- what the ticket page adds */
function wfSidePanels(d) {
  const t = d.ticket, x = d.extra || {}, m = S.me; let h = '';
  if (x.loggedByName) h += `<div class="alert info" style="margin-bottom:12px"><b>${esc(tr('Logged on behalf of the Partner'))}</b><div class="small" data-no-i18n>${esc(CHANNEL[x.source] || x.source)}${x.sourceNote ? ' – ' + esc(x.sourceNote) : ''} · ${esc(tr('logged by'))} ${esc(x.loggedByName)}${x.requesterName ? ' · ' + esc(tr('requested by')) + ' ' + esc(x.requesterName) : ''}${x.receivedAt ? ' · ' + fdt(x.receivedAt) : ''}</div>${x.requesterEmail ? `<div class="small" data-no-i18n>${esc(x.requesterEmail)}</div>` : ''}${x.originalNotes ? `<details class="small"><summary>${esc(tr('Original message or call notes'))}</summary><div style="white-space:pre-wrap" data-no-i18n>${esc(x.originalNotes)}</div></details>` : ''}</div>`;
  if (t.status === 'REJECTED' && x.rejectReasonCode) h += `<div class="alert warn" style="margin-bottom:12px"><b>${esc(tr('Rejected by myPOS'))}</b><div class="small" data-no-i18n>${esc(wfName('rejectReasons', x.rejectReasonCode))}${x.rejectReason ? ': ' + esc(x.rejectReason) : ''}</div></div>`;
  if (t.provider === 'MYPOS' && !m.isIr) h += `<div class="panel"><h3>${esc(tr('myPOS ticket'))}</h3><div class="pb"><dl class="kv" style="margin:0"><dt>${esc(tr('myPOS ticket number'))}</dt><dd data-no-i18n>${x.extNumber ? `<b>${esc(x.extNumber)}</b>${t.staffOnTicket ? ` <button class="btn sm link no-print" data-act="t-extref">${esc(tr('Correct'))}</button>` : ''}` : x.extNoReason ? esc(tr('None')) + ' – ' + esc(wfName('noExternalReasons', x.extNoReason)) : `<span class="badge b-amber">${esc(tr(x.acceptedAt ? 'Missing' : 'After acceptance'))}</span>`}</dd>
    ${x.extStatus ? `<dt>${esc(tr('Status in myPOS'))}</dt><dd data-no-i18n>${esc(x.extStatus)}</dd>` : ''}${x.extNotes ? `<dt>${esc(tr('Notes'))}</dt><dd data-no-i18n>${esc(x.extNotes)}</dd>` : ''}${x.extRecordedByName ? `<dt>${esc(tr('Recorded by'))}</dt><dd data-no-i18n>${esc(x.extRecordedByName)}${x.extUpdatedAt ? ' · ' + fdt(x.extUpdatedAt) : ''}</dd>` : ''}${x.acceptedAt ? `<dt>${esc(tr('Accepted'))}</dt><dd data-no-i18n>${esc(x.acceptedByName || '')} · ${fdt(x.acceptedAt)}</dd>` : ''}</dl></div></div>`;
  if (!m.isIr && (d.collab || []).length) h += `<div class="panel"><h3>${esc(tr('Collaborating groups'))}</h3><div class="pb">${d.collab.map(c => `<div style="margin-bottom:8px"><b data-no-i18n>${esc(wfName('collabGroups', c.groupCode))}</b> <span class="badge ${c.status === 'ACTIVE' ? 'b-amber' : 'b-green'}">${esc(tr(c.status === 'ACTIVE' ? 'Waiting' : 'Answered'))}</span> <span class="small muted" data-no-i18n>${esc(wfName('collabTypes', c.kind))}</span><div class="small" data-no-i18n>${esc(c.reason || '')}</div>${c.response ? `<div class="small" data-no-i18n><b>${esc(tr('Answer'))}:</b> ${esc(c.response)}</div>` : ''}${m.isSpar || t.staffOnTicket ? `<button class="btn sm" data-act="t-collab-del" data-id="${c.id}">${esc(tr('Remove'))}</button>` : ''}</div>`).join('')}</div></div>`;
  if (!m.isIr && (d.links || []).length) h += `<div class="panel"><h3>${esc(tr('Related tickets'))}</h3><div class="pb">${d.links.map(l => `<div><a href="#/ticket/${l.id}" data-no-i18n>${esc(l.number)}</a> <span class="small muted" data-no-i18n>${esc(l.title)}</span></div>`).join('')}</div></div>`;
  if (!m.isIr && (d.decisions || []).length) h += `<details class="panel"><summary style="padding:10px 14px;font-weight:600;cursor:pointer">${esc(tr('Ownership and decision history'))}</summary><div class="pb">${d.decisions.map(x2 => `<div class="small" style="margin-bottom:6px" data-no-i18n><b>${esc(x2.kind)}</b> ${x2.fromProvider && x2.toProvider && x2.fromProvider !== x2.toProvider ? esc(x2.fromProvider) + ' → ' + esc(x2.toProvider) + ' ' : ''}· ${esc(x2.byName)} · ${fdt(x2.at)}${x2.reason ? '<br>' + esc(x2.reason) : ''}${x2.slaNote ? `<br><span class="muted">${esc(x2.slaNote)}</span>` : ''}</div>`).join('')}</div></details>`;
  return h;
}
const CHANNEL = { PORTAL: 'Partner Portal', PHONE: 'Phone Call', WHATSAPP: 'WhatsApp', EMAIL: 'Email', IN_PERSON: 'In Person', WALKIN: 'In Person', CHAT: 'Chat', OTHER: 'Other' };

/** The conversation: who wrote it, on which side of the line, date by date. Same on phones and computers. */
function convHtml(d, msgs, m) {
  const t = d.ticket, meOrg = m.isSpar ? 'SPAR' : m.isVendor ? 'VENDOR' : m.isMdRole ? 'SPAR' : 'IR';
  const label = { PUBLIC: tr('Partner-visible'), PARTNER: tr('Internal note'), INTERNAL: tr('SPAR internal') };
  const team = o => o === 'SPAR' ? 'SPAR IT' : o === 'VENDOR' ? (t.provider === 'MYPOS' ? 'myPOS' : 'Vendor') : o === 'IR' ? tr('Partner') : '';
  let last = '', out = '';
  for (const x of msgs) {
    const day = fd(x.createdAt); if (day !== last) { out += `<div class="conv-day"><span>${esc(day)}</span></div>`; last = day; }
    if (x.kind === 'SYSTEM') { out += `<div class="msg sys" id="m${x.id}" data-no-i18n>${esc(x.body)} · ${fdt(x.createdAt).slice(-5)}</div>`; continue; }
    const mine = x.authorOrg === meOrg && x.author === m.user.name;
    out += `<div class="msg ${x.channel === 'PARTNER' ? 'partner' : x.channel === 'INTERNAL' ? 'internal' : ''} ${mine ? 'mine' : ''}" id="m${x.id}"><div class="meta"><span class="msg-av" aria-hidden="true">${esc(initials(x.author))}</span><b data-no-i18n>${esc(x.author || 'System')}</b><span>${esc(team(x.authorOrg))}</span><span>${fdt(x.createdAt).slice(-5)}</span>${d.channels.length > 1 ? `<span class="badge ${x.channel === 'PARTNER' ? 'b-blue' : x.channel === 'INTERNAL' ? 'b-amber' : ''}">${esc(label[x.channel] || x.channel)}</span>` : ''}</div><div class="body" data-no-i18n>${esc(x.body)}</div>${filesHtml(d.files, x.id)}</div>`;
  }
  return out || `<div class="empty">${esc(tr('No messages yet. Write the first one below.'))}</div>`;
}
/* switching a draft to Partner-visible is confirmed: a note must not reach the partner by accident */
const wfCompose = ACT['t-compose'];
ACT['t-compose'] = el => {
  const text = ($('#tMsg') || {}).value || '', to = el.dataset.c, from = TV.compose || ($('[data-act=t-send]') || { dataset: {} }).dataset.c;
  if (to === 'PUBLIC' && from !== 'PUBLIC' && text.trim()) return confirmBox('Make this Partner-visible?', 'The partner will be able to read this draft once it is sent.', 'Yes, Partner-visible', () => wfCompose(el));
  return wfCompose(el);
};
/* drafts survive a lost connection or a closed app; removed when sent and at sign-out */
const DRAFT = id => 'spar.hd.draft.' + id;
document.addEventListener('input', e => { if (e.target && e.target.id === 'tMsg' && TV) { try { const v = e.target.value; if (v) localStorage.setItem(DRAFT(TV.id), v); else localStorage.removeItem(DRAFT(TV.id)); } catch (x) { /* no storage */ } } });
const wfSend = ACT['t-send'];
ACT['t-send'] = async el => { const id = TV.id, old = el.textContent; el.textContent = tr('Sending…'); try { await wfSend(el); try { localStorage.removeItem(DRAFT(id)); } catch (x) { /* no storage */ } } finally { const b = $('[data-act=t-send]'); if (b) b.textContent = old; } };
function wfRestoreDraft() { const box = $('#tMsg'); if (!box || !TV || box.value) return; try { const v = localStorage.getItem(DRAFT(TV.id)); if (v) box.value = v; } catch (x) { /* no storage */ } }
function wfWipeDrafts() { try { Object.keys(localStorage).filter(k => k.startsWith('spar.hd.draft.')).forEach(k => localStorage.removeItem(k)); } catch (x) { /* no storage */ } }

/* ---------------------------------------------------------------- read state: per person, only what was really shown */
const wfChannel = 'BroadcastChannel' in window ? new BroadcastChannel('spar.hd.read') : null;
if (wfChannel) wfChannel.onmessage = () => liveCheck(true);
async function wfMarkRead(ticketId) {
  if (document.visibilityState !== 'visible' || !S.me || S.route.parts[0] !== 'ticket' || +S.route.parts[1] !== ticketId) return;
  try { const r = await api('POST', 'notifications/read-ticket', { ticketId }); if (r && r.read) { S.me.unread = Math.max(0, (S.me.unread || 0) - r.read); shell(); if (wfChannel) wfChannel.postMessage(1); } } catch (e) { /* tried at the next view */ }
}
const wfTicketView = VIEW.ticket;
VIEW.ticket = async r => { const h = await wfTicketView(r); const id = +r.parts[1]; after(() => { wfRestoreDraft(); wfMarkRead(id); }); return h; };
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && S.route.parts[0] === 'ticket') wfMarkRead(+S.route.parts[1]); });
/* new messages while the ticket is open: the page never jumps; a button brings the reader down */
function wfNewMessages(before, after2) {
  if (after2 <= before) return;
  const list = $('.conv'); if (!list) return;
  const bottom = list.getBoundingClientRect().bottom;
  if (bottom <= innerHeight + 40) return; // already at the latest part
  let b = $('#newMsgs'); if (!b) { b = document.createElement('button'); b.id = 'newMsgs'; b.className = 'btn pri sm'; b.setAttribute('data-act', 'new-msgs'); document.body.appendChild(b); }
  b.textContent = tr('New messages') + ' ↓';
}
ACT['new-msgs'] = () => { const b = $('#newMsgs'); if (b) b.remove(); const list = $('.conv'); if (list && list.lastElementChild) list.lastElementChild.scrollIntoView({ block: 'center', behavior: 'smooth' }); };
addEventListener('scroll', () => { const b = $('#newMsgs'), list = $('.conv'); if (b && (!list || list.getBoundingClientRect().bottom <= innerHeight + 40)) b.remove(); }, { passive: true });
addEventListener('hashchange', () => { const b = $('#newMsgs'); if (b) b.remove(); });

/* ---------------------------------------------------------------- notification list */
VIEW.notifications = async () => {
  const n = await api('GET', 'notifications');
  return `<div class="page-h"><div><h1>${esc(tr('Notifications'))}</h1></div><div class="actions"><button class="btn" data-act="notif-read-all">${esc(tr('Mark all as read'))}</button></div></div>
    <div class="panel">${n.length ? n.map(x => `<div class="pb" style="border-bottom:1px solid var(--line);${x.readAt ? '' : 'background:var(--brand-l,#fdeced)'}"><a href="#/ticket/${x.ticketId || ''}" style="color:inherit;text-decoration:none"><b data-no-i18n>${esc(x.title)}</b><div class="small" data-no-i18n>${esc(String(x.body || '').split('\n')[0].slice(0, 140))}</div><div class="small muted">${fdt(x.createdAt)}</div></a>${x.readAt ? `<button class="btn sm" style="margin-top:6px" data-act="notif-unread" data-id="${x.id}">${esc(tr('Mark as unread'))}</button>` : ''}</div>`).join('') : `<div class="empty">${esc(tr('No notifications yet.'))}</div>`}</div>`;
};
ACT['notif-unread'] = async el => { await api('POST', 'notifications/unread', { id: +el.dataset.id }); await liveCheck(true); render(); };

/* ---------------------------------------------------------------- admin: lists and translation status */
ADM_TABS.push(['workflow', 'Workflow lists'], ['translations', 'Translations']);
const WF_LISTS = [['requestMethods', 'Request methods (how partners reach us)'], ['rejectReasons', 'myPOS reject reasons'], ['transferReasons', 'Transfer reasons'], ['noExternalReasons', 'No myPOS ticket: reasons'], ['collabTypes', 'Collaboration types']];
const wfAdmin = VIEW.admin;
VIEW.admin = async r => {
  const tab = r.parts[1];
  if (tab !== 'workflow' && tab !== 'translations') return wfAdmin(r);
  const base = await wfAdmin(Object.assign({}, r, { parts: ['admin', 'audit'] })).catch(() => '');
  const nav = (String(base).match(/<nav class="chips">[\s\S]*?<\/nav>/) || [''])[0].replace(/aria-pressed="true"/g, 'aria-pressed="false"').replace(new RegExp(`(data-href="#/admin/${tab}" aria-pressed=")false`), '$1true');
  const head = `<div class="page-h"><div><h1>Admin</h1></div></div>${nav}`;
  if (tab === 'workflow') {
    const s = await api('GET', 'admin/settings/workflow');
    return head + `<div class="panel"><h3>Workflow lists</h3><div class="pb"><p class="small muted" style="margin-top:0">One per line: <b>CODE | Label</b>. Add <b>| off</b> to stop offering a value. Do not delete or change a code that has been used: reports count by code.</p>
      ${WF_LISTS.map(([k, l]) => `<label class="f" for="wf_${k}">${esc(l)}</label><textarea class="inp" id="wf_${k}" rows="6" spellcheck="false">${esc((s[k] || []).map(x => x.code + ' | ' + x.label + (x.active === false ? ' | off' : '')).join('\n'))}</textarea>`).join('')}
      <div class="actions" style="margin-top:12px"><button class="btn pri" data-act="wf-save">Save</button></div></div></div>`;
  }
  const st = window.SparI18n && SparI18n.stats ? SparI18n.stats() : { keys: 0, si: 0, ta: 0, missing: [] }, total = st.keys + st.missing.length, pc = n => total ? Math.round(n / total * 100) : 0; // texts seen without a translation count against the figure
  return head + `<div class="panel"><h3>Translation completeness</h3><div class="pb"><div class="kpis" style="margin:0"><div class="kpi"><span>Known texts</span><b>${total}</b></div><div class="kpi"><span>English</span><b>100 %</b></div><div class="kpi"><span>Sinhala</span><b>${pc(st.si)} %</b><small>${st.si} texts</small></div><div class="kpi"><span>Tamil</span><b>${pc(st.ta)} %</b><small>${st.ta} texts</small></div><div class="kpi"><span>Seen without translation</span><b>${st.missing.length}</b><small>on this device</small></div><div class="kpi"><span>Reviewed by a native speaker</span><b>0</b><small>all are machine-written so far</small></div></div>
    <p class="small muted">"Seen without translation" lists English texts this browser displayed in Sinhala or Tamil with no translation. Open screens in those languages to fill it. Translations were machine-written and still need review by a native speaker. Wording changes are made in Admin › Wording and labels.</p>
    <div class="actions"><button class="btn" data-act="tr-copy">Copy the list</button><button class="btn" data-act="tr-clear">Clear</button></div>
    <div style="max-height:360px;overflow:auto;margin-top:10px" data-no-i18n>${st.missing.slice(0, 500).map(x => `<div class="small" style="border-bottom:1px solid var(--line);padding:3px 0">${esc(x)}</div>`).join('') || '<div class="empty">Nothing recorded yet.</div>'}</div></div></div>`;
};
ACT['wf-save'] = async () => {
  const body = {}; let bad = '';
  for (const [k, l] of WF_LISTS) {
    body[k] = $('#wf_' + k).value.split('\n').map(x => x.trim()).filter(Boolean).map(x => { const p = x.split('|').map(y => y.trim()); return { code: p[0].toUpperCase().replace(/[^A-Z0-9_]/g, '_').slice(0, k === 'requestMethods' ? 10 : 40), label: p[1] || p[0], active: (p[2] || '').toLowerCase() !== 'off' }; });
    if (!body[k].length) bad = l;
  }
  if (bad) throw new Error('This list cannot be empty: ' + bad);
  await api('PUT', 'admin/settings/workflow', body); S.cat = null; toast('Saved.');
};
ACT['tr-copy'] = async () => { await navigator.clipboard.writeText(SparI18n.stats().missing.join('\n')); toast('Copied.'); };
ACT['tr-clear'] = () => { SparI18n.clearMissing(); render(); };
