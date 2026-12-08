/* SPAR Lifecycle - POS user lifecycle (from the SULGP platform) inside Registers > 24x7 Retail Licences.
   Adds to the existing retail user register (retailUsers, carder, payments, budget):
     - requests with approval: Store manager -> IT -> completed (new user, store transfer, group change,
       deactivation, reactivation, password reset, barcode reset); bulk approve; full approval history
     - automatic provisioning: user name (employee no., _01 if taken), barcode (EMP + 7 digits, R1.. when reset),
       initial password (initials@6 digits) shown ONCE on a printable credential card with a Code 128 barcode.
       Passwords are never saved in the database; a lost password needs a password-reset request.
     - bulk requests from Excel (template, row validation, submit valid rows)
     - data checks (duplicate NIC / employee no., left the company but still active, over carder ...)
     - licence contracts per store bundle (licences, period, cost, utilisation, renewal due)
   Server: AccessRules.RetailRequestRule, ScopeFilter (store scope). Loaded after spar-scales.js. */
(function () {
  'use strict';
  if (typeof VIEWS === 'undefined' || !VIEWS.retaillic || typeof defAction !== 'function') return;
  const X = window.SPARX || {};
  const safe = (fn, d) => { try { return fn(); } catch (e) { console.error('[spar-posusers]', e); return d; } };
  const list = k => (DB && Array.isArray(DB[k])) ? DB[k] : (DB[k] = []);
  const num = v => Number(v) || 0;
  const money = v => num(v).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const nicOk = n => /^(\d{9}[VX]|\d{12})$/.test(n);
  const normNic = n => typeof normalizeNIC === 'function' ? normalizeNIC(n) : String(n || '').trim().toUpperCase();

  /* ============================================================ permissions and lists */
  const PERMS = [
    ['RETAIL_REQ_CREATE', 'Request 24x7 Retail (POS) user changes', ['STORE_MGR', 'STORE_ADMIN', 'HR_REG', 'IT_USER', 'IT_ADMIN', 'SYS_ADMIN', 'OPS_MGR']],
    ['RETAIL_REQ_APPROVE', 'Approve 24x7 Retail user requests (manager stage)', ['STORE_MGR', 'OPS_MGR', 'REG_MGR', 'HOO', 'SYS_ADMIN']],
  ];
  if (typeof migrateAll === 'function') {
    const base = migrateAll;
    migrateAll = function (d) {
      d = base(d);
      safe(() => { PERMS.forEach(([c, n, roles]) => { X.ensurePermission(d, c, n, '24x7 Retail'); roles.forEach(r => X.grantPermission(d, r, c)); }); ['retailRequests', 'retailContracts'].forEach(k => { if (!Array.isArray(d[k])) d[k] = []; }); });
      return d;
    };
  }
  window.SPAR_EXTRA_EVENTS = (window.SPAR_EXTRA_EVENTS || []).concat([['RETAIL_REQ_APPROVAL', 'POS user request waiting for approval'], ['RETAIL_REQ_DONE', 'POS user request completed or rejected']]);

  /* ============================================================ generators (same rules as SULGP) */
  const users = () => list('retailUsers');
  function genUsername(empRef, selfId) {
    const base = String(empRef).trim(), taken = new Set(users().filter(u => u.id !== selfId).map(u => u.userCode).filter(Boolean));
    if (!taken.has(base)) return base;
    for (let i = 1; i < 100; i++) { const u = base + '_' + String(i).padStart(2, '0'); if (!taken.has(u)) return u; }
    return base + '_' + uid('X').slice(-4);
  }
  function pwPrefix(name) { const p = String(name || '').trim().split(/\s+/).filter(Boolean); if (p.length > 1) return (p[0][0] + p[p.length - 1][0]).toUpperCase(); const w = p[0] || 'Xx'; return w[0].toUpperCase() + (w[1] || 'x').toLowerCase(); }
  function genPassword(name) { const n = 100000 + crypto.getRandomValues(new Uint32Array(1))[0] % 900000; return `${pwPrefix(name)}@${n}`; }
  function genBarcode(empRef, self, regen) {
    const digits = String(empRef).replace(/\D/g, '') || '0', base = 'EMP' + digits.padStart(7, '0');
    const taken = new Set(users().filter(u => !self || u.id !== self.id).map(u => u.barcode).filter(Boolean));
    if (!regen && !taken.has(base)) return base;
    for (let i = 1; i < 100; i++) { const b = base + 'R' + i; if (!taken.has(b) && (!self || b !== self.barcode)) return b; }
    return base + uid('X').slice(-4).toUpperCase();
  }
  // Code 128-B barcode as SVG
  const C128 = ['11011001100', '11001101100', '11001100110', '10010011000', '10010001100', '10001001100', '10011001000', '10011000100', '10001100100', '11001001000', '11001000100', '11000100100', '10110011100', '10011011100', '10011001110', '10111001100', '10011101100', '10011100110', '11001110010', '11001011100', '11001001110', '11011100100', '11001110100', '11101101110', '11101001100', '11100101100', '11100100110', '11101100100', '11100110100', '11100110010', '11011011000', '11011000110', '11000110110', '10100011000', '10001011000', '10001000110', '10110001000', '10001101000', '10001100010', '11010001000', '11000101000', '11000100010', '10110111000', '10110001110', '10001101110', '10111011000', '10111000110', '10001110110', '11101110110', '11010001110', '11000101110', '11011101000', '11011100010', '11011101110', '11101011000', '11101000110', '11100010110', '11101101000', '11101100010', '11100011010', '11101111010', '11001000010', '11110001010', '10100110000', '10100001100', '10010110000', '10010000110', '10000101100', '10000100110', '10110010000', '10110000100', '10011010000', '10011000010', '10000110100', '10000110010', '11000010010', '11001010000', '11110111010', '11000010100', '10001111010', '10100111100', '10010111100', '10010011110', '10111100100', '10011110100', '10011110010', '11110100100', '11110010100', '11110010010', '11011011110', '11011110110', '11110110110', '10101111000', '10100011110', '10001011110', '10111101000', '10111100010', '11110101000', '11110100010', '10111011110', '10111101110', '11101011110', '11110101110', '11010000100', '11010010000', '11010011100'];
  function code128(text, h = 48, mod = 1.6) {
    const vals = [104]; for (const ch of String(text)) { const v = ch.charCodeAt(0) - 32; if (v >= 0 && v <= 94) vals.push(v); }
    let sum = 104; vals.slice(1).forEach((v, i) => { sum += v * (i + 1); }); vals.push(sum % 103);
    const bits = vals.map(v => C128[v]).join('') + '1100011101011', q = 10 * mod, W = bits.length * mod + 2 * q;
    let r = `<rect width="${W}" height="${h}" fill="#fff"/>`;
    for (let i = 0; i < bits.length;) { if (bits[i] === '1') { let j = i; while (bits[j] === '1') j++; r += `<rect x="${(q + i * mod).toFixed(2)}" y="0" width="${((j - i) * mod).toFixed(2)}" height="${h}" fill="#000"/>`; i = j; } else i++; }
    return `<svg viewBox="0 0 ${W} ${h}" width="${W}" height="${h}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Barcode ${esc(text)}">${r}</svg>`;
  }
  window.sparCode128 = code128;

  /* ============================================================ credential cards (password shown once) */
  const CARD_CSS = `*{box-sizing:border-box}body{font:13px "Segoe UI",Arial,sans-serif;margin:0;color:#222;background:#fff}.sheet{display:grid;grid-template-columns:repeat(2,1fr);gap:8mm;padding:8mm}
    .cc{border:1px solid #bbb;border-radius:3mm;padding:4mm;break-inside:avoid;page-break-inside:avoid}.cch{font-size:10px;color:#c8102e;border-bottom:2px solid #c8102e;padding-bottom:1.5mm;margin-bottom:2.5mm}.cch b{font-size:12px}
    .ccn{font-size:16px;font-weight:600;margin-bottom:2mm}.ccg{display:grid;grid-template-columns:30mm 1fr;gap:1mm 3mm;font-size:12px}.ccg span{color:#666}.m{font-family:Consolas,monospace;font-size:13px}.bc{margin-top:3mm;text-align:center}.bc div{font-family:Consolas,monospace;font-size:11px}
    .note{grid-column:1/-1;font-size:10px;color:#666;margin-top:2mm}@page{size:A4;margin:8mm}`;
  const cardHtml = c => `<div class="cc"><div class="cch"><b>SPAR</b> Sri Lanka · 24x7 Retail (POS) credentials</div><div class="ccn">${esc(c.name)}</div><div class="ccg"><span>Employee no.</span><b>${esc(c.empRef)}</b><span>User name</span><b class="m">${esc(c.userCode)}</b>${c.password ? `<span>Password</span><b class="m">${esc(c.password)}</b>` : ''}<span>Store</span><b>${esc(c.store)}</b><span>User group</span><b>${esc(c.group)}</b><span>Issued</span><b>${esc(fd(c.issued))} · ${esc(c.reqNo || '')}</b>${c.password ? '<div class="note">Change this password at first sign-in. Keep this card private; destroy it once the password is changed.</div>' : ''}</div><div class="bc">${code128(c.barcode, 44, 1.5)}<div>${esc(c.barcode)}</div></div></div>`;
  const sheetHtml = (cards, title) => `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${CARD_CSS}</style></head><body><div class="sheet">${cards.map(cardHtml).join('')}</div></body></html>`;
  function printCards(cards, title) {
    const fr = document.createElement('iframe'); fr.setAttribute('aria-hidden', 'true'); fr.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0'; document.body.appendChild(fr);
    const d = fr.contentDocument; d.open(); d.write(sheetHtml(cards, title)); d.close();
    setTimeout(() => { try { fr.contentWindow.focus(); fr.contentWindow.print(); } catch (e) { toast(e.message, 'err'); } setTimeout(() => fr.remove(), 60000); }, 250);
  }
  function showCards(cards, title) {
    if (!cards.length) return;
    const withPw = cards.some(c => c.password);
    let keep = cards;
    const ov = openModal(title || 'Credentials', `${withPw ? '<div class="alert warn" style="margin-top:0"><b>The password is shown only now.</b> It is not saved anywhere. Print or download the cards before closing; if a password is lost, raise a password-reset request.</div>' : ''}
      <style>${CARD_CSS.replace(/body\{[^}]*\}/, '')} .cc{background:#fff;color:#222}</style><div class="sheet" style="padding:0">${cards.map(cardHtml).join('')}</div>`,
      [{ label: 'Download (HTML)', onClick: () => { saveFile('SPAR_POS_credentials_' + today() + '.html', new Blob([sheetHtml(keep, title || 'Credentials')], { type: 'text/html' })); audit('RETAIL_CREDENTIALS_EXPORTED', 'RetailUser', '', keep.length + ' credential card(s) downloaded'); return false; } },
        { label: 'Print', cls: 'pri', onClick: () => { printCards(keep, title || 'Credentials'); audit('RETAIL_CREDENTIALS_PRINTED', 'RetailUser', '', keep.length + ' credential card(s) printed'); return false; } }, { label: 'Close' }], 'wide');
    return ov;
  }
  const cardOf = (u, password, reqNo) => ({ name: u.name, empRef: u.empRef, userCode: u.userCode || u.empRef, barcode: u.barcode || genBarcode(u.empRef, u), store: nm('locations', u.homeLocationId), group: (rGroup(u.groupCode).name || u.groupCode), issued: today(), password: password || '', reqNo: reqNo || '' });
  window.retailReprintCard = id => { const u = users().find(x => x.id === id); if (u) showCards([cardOf(u, '', '')], 'Credential card (no password)'); };

  /* ============================================================ requests */
  const TYPES = { NEW: 'New user', TRANSFER: 'Store transfer', GROUP: 'User group change (promotion / demotion)', DEACTIVATE: 'Deactivation', REACTIVATE: 'Reactivation / rejoin', PWRESET: 'Password reset', BARCODE: 'Barcode reset' };
  const ST = { PENDING_MGR: ['Waiting for manager', 'amber'], PENDING_IT: ['Waiting for IT', 'blue'], COMPLETED: ['Completed', 'green'], REJECTED: ['Rejected', 'red'], CANCELLED: ['Cancelled', ''] };
  const sBadge = s => badge(...(ST[s] || [s]));
  const reqs = () => list('retailRequests');
  const nextNo = () => { const y = today().slice(0, 4), k = 'RQU-' + y; DB.settings.counters = DB.settings.counters || {}; DB.settings.counters[k] = (DB.settings.counters[k] || 0) + 1; return `RQU-${y}-${String(DB.settings.counters[k]).padStart(5, '0')}`; };
  const openFor = (userId, empRef) => reqs().find(r => ['PENDING_MGR', 'PENDING_IT'].includes(r.status) && ((userId && r.userId === userId) || (empRef && r.type === 'NEW' && String(r.payload.empRef) === String(empRef))));
  function checkNew(p) {
    const empRef = String(p.empRef || '').trim(), nic = normNic(p.nic);
    if (!empRef || !String(p.name || '').trim() || !p.groupCode || !p.locationId) throw new Error('Employee number, name, user group and store are required.');
    if (!nic) throw new Error('Enter the NIC.');
    if (!nicOk(nic) && !p.employmentId) throw new Error('The NIC format is not valid (9 digits + V/X, or 12 digits).');
    if (!rGroup(p.groupCode).code) throw new Error('Unknown user group ' + p.groupCode + '.');
    const loc = Q.get('locations', p.locationId); if (!loc || loc.status !== 'ACTIVE') throw new Error('Unknown or inactive store.');
    const same = users().find(u => u.statusCode !== 'INACTIVE' && normNic(u.nic) === nic);
    if (same) throw new Error(`NIC ${nic} already has an active POS user (${same.userCode || same.empRef}, ${same.name}). Use a store transfer or group change instead.`);
    const old = users().find(u => u.statusCode === 'INACTIVE' && normNic(u.nic) === nic);
    if (old) throw new Error(`NIC ${nic} belongs to an inactive POS user (${old.userCode || old.empRef}, ${old.name}). Raise a reactivation / rejoin request instead.`);
    if (users().some(u => u.statusCode !== 'INACTIVE' && u.empRef === empRef && u.groupCode === p.groupCode)) throw new Error(`Employee ${empRef} already has an active ${rGroup(p.groupCode).name} account.`);
    const o = openFor('', empRef); if (o) throw new Error(`There is already an open request ${o.reqNo} for employee ${empRef}.`);
    return { empRef, nic };
  }
  function storeOfReq(type, p, u) { return type === 'NEW' || type === 'REACTIVATE' ? (p.locationId || (u && u.homeLocationId)) : type === 'TRANSFER' ? p.toLocationId : u ? u.homeLocationId : ''; }
  defAction('retailreq.submit', () => ['POST', '/api/v1/retail-requests'], p => {
    if (!hasPermission('RETAIL_REQ_CREATE') && !hasPermission('RETAIL_LIC_MANAGE')) throw new Error('You cannot request POS user changes.');
    if (!TYPES[p.type]) throw new Error('Select the request type.');
    if (!String(p.reason || '').trim()) throw new Error('Enter the reason.');
    const payload = Object.assign({}, p.payload || {});
    let u = null, warn = '';
    if (p.type === 'NEW') { const c = checkNew(payload); payload.empRef = c.empRef; payload.nic = c.nic; payload.name = String(payload.name).trim(); }
    else {
      u = users().find(x => x.id === p.userId); if (!u) throw new Error('Select the POS user.');
      const o = openFor(u.id); if (o) throw new Error(`${u.name} already has an open request ${o.reqNo}.`);
      if (p.type === 'TRANSFER') { if (u.statusCode === 'INACTIVE') throw new Error('Only active users can be transferred – raise a reactivation.'); if (!payload.toLocationId || payload.toLocationId === u.homeLocationId) throw new Error('Choose a different store.'); }
      if (p.type === 'GROUP' && (!payload.groupCode || (payload.groupCode === u.groupCode && (payload.designation || '') === (u.designation || '')))) throw new Error('Nothing changes – pick a new user group or designation.');
      if (p.type === 'DEACTIVATE' && u.statusCode === 'INACTIVE') throw new Error('The user is already inactive.');
      if (p.type === 'REACTIVATE') { if (u.statusCode !== 'INACTIVE') throw new Error('The user is already active.'); payload.locationId = payload.locationId || u.homeLocationId; }
      if (['PWRESET', 'BARCODE'].includes(p.type) && u.statusCode === 'INACTIVE') throw new Error('The user is inactive.');
    }
    const loc = storeOfReq(p.type, payload, u);
    if (['NEW', 'TRANSFER', 'GROUP', 'REACTIVATE'].includes(p.type)) warn = safe(() => retailCheck(loc, payload.groupCode || (u && u.groupCode), u ? u.id : '', p.type === 'TRANSFER' ? payload.toLocationId : (payload.locationId || (u && u.homeLocationId))), '') || '';
    const r = stamp({ id: uid('RQU'), reqNo: nextNo(), type: p.type, payload, reason: String(p.reason).trim(), status: 'PENDING_MGR', userId: u ? u.id : '', name: u ? u.name : payload.name, empRef: u ? u.empRef : payload.empRef, locationId: loc || '', requestedBy: CU.id, requestedAt: nowIso(), batchId: p.batchId || '', carderWarning: warn, approvals: [{ stage: 'Request', decision: 'Submitted', by: CU.id, at: nowIso(), comment: String(p.reason).trim() }] }, true);
    reqs().push(r);
    if (u) logTo(u, `Request ${r.reqNo}: ${TYPES[r.type]} submitted`);
    AuditService.log('RETAIL_REQUEST_SUBMITTED', 'RetailRequest', r.id, `${r.reqNo} ${TYPES[r.type]} – ${r.name}`, r.locationId);
    if (!p.silent) safe(() => X.notifyUsers(usersWithPerm('RETAIL_REQ_APPROVE', r.locationId).map(x => x.id).filter(x => x !== CU.id), `POS user request: ${r.reqNo}`, `${TYPES[r.type]} for ${r.name} at ${nm('locations', r.locationId)} needs your approval.`, { m: 'retaillic', p: { tab: 'requests' } }, 'RETAIL_REQ_APPROVAL'));
    return r;
  }, false);

  // carries out an approved request (IT stage); returns credential cards to show once
  function execute(r, override) {
    const p = r.payload, L = k => ACTIONS[k].local, cards = [];
    const issue = (u, pw, newBarcode) => { u.userCode = u.userCode || genUsername(u.empRef, u.id); if (newBarcode || !u.barcode) u.barcode = genBarcode(u.empRef, u, !!u.barcode && newBarcode); u.credIssuedAt = nowIso(); u.credIssuedBy = CU.id; stamp(u); cards.push(cardOf(u, pw, r.reqNo)); };
    if (r.type === 'NEW') {
      const u = L('retail.saveUser')({ empRef: p.empRef, name: p.name, groupCode: p.groupCode, designation: p.designation || '', homeLocationId: p.locationId, employmentId: p.employmentId || '', statusCode: 'ACTIVE', notes: p.remarks || '', overrideReason: override });
      u.nic = p.nic; u.userCode = genUsername(p.empRef, u.id); issue(u, genPassword(u.name), true); logTo(u, `Credentials issued (${r.reqNo})`); r.userId = u.id; return cards;
    }
    const u = users().find(x => x.id === r.userId); if (!u) throw new Error('The POS user no longer exists.');
    const base = { id: u.id, empRef: u.empRef, name: u.name, groupCode: u.groupCode, designation: u.designation, homeLocationId: u.homeLocationId, employmentId: u.employmentId, statusCode: u.statusCode, notes: u.notes, overrideReason: override };
    if (r.type === 'TRANSFER') {
      L('retail.access')({ userId: u.id, locationId: p.toLocationId, action: 'ADD', overrideReason: override });
      (u.access || []).filter(a => a.status === 'ACTIVE' && a.locationId !== p.toLocationId && (!p.keepOld)).forEach(a => L('retail.access')({ userId: u.id, locationId: a.locationId, action: 'REMOVE', reason: 'Transferred (' + r.reqNo + ')' }));
      u.homeLocationId = p.toLocationId; logTo(u, `Transferred to ${nm('locations', p.toLocationId)} (${r.reqNo})`); stamp(u);
    } else if (r.type === 'GROUP') L('retail.saveUser')(Object.assign(base, { groupCode: p.groupCode, designation: p.designation || u.designation }));
    else if (r.type === 'DEACTIVATE') L('retail.saveUser')(Object.assign(base, { statusCode: 'INACTIVE' }));
    else if (r.type === 'REACTIVATE') {
      L('retail.saveUser')(Object.assign(base, { statusCode: 'ACTIVE', homeLocationId: p.locationId || u.homeLocationId, groupCode: p.groupCode || u.groupCode }));
      if (!(u.access || []).some(a => a.status === 'ACTIVE' && a.locationId === (p.locationId || u.homeLocationId))) L('retail.access')({ userId: u.id, locationId: p.locationId || u.homeLocationId, action: 'ADD', overrideReason: override });
      issue(u, genPassword(u.name), false); logTo(u, `Reactivated, new password issued (${r.reqNo})`);
    } else if (r.type === 'PWRESET') { issue(u, genPassword(u.name), false); logTo(u, `Password reset (${r.reqNo})`); }
    else if (r.type === 'BARCODE') { issue(u, '', true); logTo(u, `Barcode reset to ${u.barcode} (${r.reqNo})`); }
    return cards;
  }
  defAction('retailreq.decide', p => ['POST', '/api/v1/retail-requests/' + p.id + '/decision'], p => {
    const r = reqs().find(x => x.id === p.id); if (!r) throw new Error('Request not found.');
    const ok = p.decision === 'APPROVE';
    if (!ok && !String(p.comment || '').trim()) throw new Error('Enter the reason for rejecting.');
    let cards = [];
    if (r.status === 'PENDING_MGR') {
      if (!hasPermission('RETAIL_REQ_APPROVE')) throw new Error('Only a store or operations manager can approve this stage.');
      if (r.requestedBy === CU.id) throw new Error('You raised this request, so another manager must approve it.');
      if (!canAccessLocation(r.locationId)) throw new Error('This store is outside your access.');
      r.approvals.push({ stage: 'Manager', decision: ok ? 'Approved' : 'Rejected', by: CU.id, at: nowIso(), comment: p.comment || '' });
      r.status = ok ? 'PENDING_IT' : 'REJECTED';
    } else if (r.status === 'PENDING_IT') {
      if (!hasPermission('RETAIL_LIC_MANAGE')) throw new Error('Only IT can complete POS user requests.');
      if (ok) { cards = execute(r, p.override || ''); r.completedAt = nowIso(); }
      r.approvals.push({ stage: 'IT', decision: ok ? 'Completed' : 'Rejected', by: CU.id, at: nowIso(), comment: (p.comment || '') + (p.override ? ' [carder override: ' + p.override + ']' : '') });
      r.status = ok ? 'COMPLETED' : 'REJECTED';
    } else throw new Error('This request is already ' + (ST[r.status] || [r.status])[0].toLowerCase() + '.');
    stamp(r);
    const u = users().find(x => x.id === r.userId); if (u && !ok) { logTo(u, `Request ${r.reqNo} rejected: ${p.comment}`); stamp(u); }
    AuditService.log('RETAIL_REQUEST_' + (ok ? (r.status === 'COMPLETED' ? 'COMPLETED' : 'APPROVED') : 'REJECTED'), 'RetailRequest', r.id, `${r.reqNo} ${TYPES[r.type]} – ${r.name}${p.comment ? ': ' + p.comment : ''}`, r.locationId);
    safe(() => {
      if (r.status === 'PENDING_IT') X.notifyUsers(usersWithPerm('RETAIL_LIC_MANAGE', '').map(x => x.id), `POS user request for IT: ${r.reqNo}`, `${TYPES[r.type]} for ${r.name} was approved by ${userName(CU.id)}.`, { m: 'retaillic', p: { tab: 'requests', s: 'PENDING_IT' } }, 'RETAIL_REQ_APPROVAL');
      else X.notifyUsers([r.requestedBy], `POS user request ${r.status === 'COMPLETED' ? 'completed' : 'rejected'}: ${r.reqNo}`, `${TYPES[r.type]} for ${r.name}${ok ? ' is done.' + (cards.some(c => c.password) ? ' IT will hand over the credential card.' : '') : ' was rejected: ' + p.comment}`, { m: 'retaillic', p: { tab: 'requests' } }, 'RETAIL_REQ_DONE');
    });
    return { r, cards };
  }, false);
  defAction('retailreq.cancel', p => ['POST', '/api/v1/retail-requests/' + p.id + '/cancel'], p => {
    const r = reqs().find(x => x.id === p.id); if (!r || r.status !== 'PENDING_MGR') throw new Error('Only a request waiting for the manager can be cancelled.');
    if (r.requestedBy !== CU.id && !hasPermission('RETAIL_LIC_MANAGE')) throw new Error('Only the person who raised it can cancel it.');
    r.status = 'CANCELLED'; r.approvals.push({ stage: 'Request', decision: 'Cancelled', by: CU.id, at: nowIso(), comment: p.reason || '' }); stamp(r); return r;
  }, false);

  /* ============================================================ request forms */
  const isHO = id => typeof isHOLoc === 'function' && isHOLoc(id);
  const storeOpts = () => (typeof retailStores === 'function' ? retailStores() : activeList('locations')).concat(activeList('locations').filter(l => isHO(l.id) && canAccessLocation(l.id))).filter((l, i, a) => a.findIndex(x => x.id === l.id) === i).map(l => ({ v: l.id, l: l.name }));
  const groupOpts = () => Q.list('retailUserGroups').filter(g => g.status !== 'INACTIVE').map(g => ({ v: g.code, l: g.code + ' – ' + g.name + (g.licensed ? ' (licence)' : '') }));
  const userOpts = active => users().filter(u => (active == null || (active ? u.statusCode !== 'INACTIVE' : u.statusCode === 'INACTIVE')) && (canAccessLocation(u.homeLocationId) || hasPermission('RETAIL_LIC_MANAGE'))).sort((a, b) => String(a.name).localeCompare(b.name)).map(u => ({ v: u.id, l: `${u.name} (${u.empRef}${u.userCode ? ' · ' + u.userCode : ''}) – ${nm('locations', u.homeLocationId)}` }));
  window.retailRequest = function (type, userId) {
    if (!type) {
      return openModal('New POS user request', `<label class="f" for="rqType">What is needed</label><select class="inp" id="rqType">${Object.entries(TYPES).map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join('')}</select>`,
        [{ label: 'Cancel' }, { label: 'Next', cls: 'pri', onClick: ov => { const t = ov.querySelector('#rqType').value; setTimeout(() => retailRequest(t), 100); } }]);
    }
    const t = TYPES[type], reason = TA_('reason', 'Reason', { req: 1 });
    if (type === 'NEW') {
      const emps = safe(() => DB.employments.filter(e => !e.lastWorkingDate && canAccessEmployee(byId('employeeMasters', e.employeeMasterId) || {})).map(e => { const m = byId('employeeMasters', e.employeeMasterId) || {}; return { v: e.id, l: `${m.fullName} (${e.employeeId})` }; }).sort((a, b) => a.l.localeCompare(b.l)), []);
      formModal({ title: 'Request – ' + t, intro: '<p class="small muted" style="margin-top:0">Pick the employee from HR so the NIC and employee number come across; type the details only for people not yet in the employee register.</p>',
        fields: [S_('employmentId', 'Employee (from HR)', [{ v: '', l: '— not in the employee register —' }].concat(emps)), T('empRef', 'Employee number'), T('nic', 'NIC'), T('name', 'Full name'), S_('locationId', 'Store', storeOpts(), { req: 1 }), S_('groupCode', 'User group', groupOpts(), { req: 1 }), T('designation', 'Designation'), TA_('remarks', 'Remarks'), reason],
        action: 'retailreq.submit', build: v => { const e = byId('employments', v.employmentId), m = e && byId('employeeMasters', e.employeeMasterId); return { type, reason: v.reason, payload: { employmentId: v.employmentId, empRef: e ? e.employeeId : v.empRef, nic: m ? (m.nicNormalized || m.nicOriginal) : v.nic, name: m ? m.fullName : v.name, locationId: v.locationId, groupCode: v.groupCode, designation: v.designation, remarks: v.remarks } }; }, msg: r => `${r.reqNo} sent for manager approval.` + (r.carderWarning ? ' Note: ' + r.carderWarning : '') });
      setTimeout(() => safe(() => { const ov = [...document.querySelectorAll('.overlay')].pop(), s = ov.querySelector('[name="employmentId"]'); const sync = () => { const e = byId('employments', s.value), m = e && byId('employeeMasters', e.employeeMasterId); ['empRef', 'nic', 'name'].forEach(k => { const el = ov.querySelector(`[name="${k}"]`); el.closest('div').style.display = e ? 'none' : ''; }); if (e) { const l = ov.querySelector('[name="locationId"]'); if (l && !l.value) l.value = e.locationId; void m; } }; s.addEventListener('change', sync); sync(); }), 50);
      return;
    }
    const pick = S_('userId', 'POS user', userOpts(type === 'REACTIVATE' ? false : true), { req: 1, val: userId || '' });
    const extra = type === 'TRANSFER' ? [S_('toLocationId', 'Move to store', storeOpts(), { req: 1 }), B('keepOld', 'Keep access at the current store as well')]
      : type === 'GROUP' ? [S_('groupCode', 'New user group', groupOpts(), { req: 1 }), T('designation', 'New designation')]
      : type === 'REACTIVATE' ? [S_('locationId', 'Store', storeOpts()), S_('groupCode', 'User group (blank = unchanged)', [{ v: '', l: '—' }].concat(groupOpts()))] : [];
    formModal({ title: 'Request – ' + t, fields: [pick].concat(extra, [reason]), action: 'retailreq.submit', build: v => ({ type, userId: v.userId, reason: v.reason, payload: { toLocationId: v.toLocationId, keepOld: !!v.keepOld, groupCode: v.groupCode, designation: v.designation, locationId: v.locationId } }), msg: r => `${r.reqNo} sent for manager approval.` + (r.carderWarning ? ' Note: ' + r.carderWarning : '') });
  };

  window.retailDecide = function (id, ok) {
    const r = reqs().find(x => x.id === id); if (!r) return;
    const it = r.status === 'PENDING_IT', needOverride = it && ok && !!r.carderWarning;
    const fields = [TA_('comment', ok ? 'Comment (optional)' : 'Reason for rejecting', { req: !ok })].concat(needOverride && hasPermission('RETAIL_LIC_OVERRIDE') ? [T('override', 'Carder override reason (store is over its approved carder)')] : []);
    formModal({ title: (ok ? (it ? 'Complete ' : 'Approve ') : 'Reject ') + r.reqNo, intro: `<p style="margin-top:0"><b>${esc(TYPES[r.type])}</b> – ${esc(r.name)} · ${esc(nm('locations', r.locationId))}</p>${r.carderWarning ? `<div class="alert warn">${esc(r.carderWarning)}</div>` : ''}${it && ok && ['NEW', 'REACTIVATE', 'PWRESET'].includes(r.type) ? '<p class="small">The system will create the user name, barcode and an initial password and show the credential card once.</p>' : ''}`,
      fields, action: 'retailreq.decide', build: v => ({ id, decision: ok ? 'APPROVE' : 'REJECT', comment: v.comment, override: v.override }), msg: x => x.r.reqNo + ' ' + (ST[x.r.status] || [x.r.status])[0].toLowerCase() + '.', after: x => { if (x && x.cards && x.cards.length) setTimeout(() => showCards(x.cards, 'Credentials – ' + x.r.reqNo), 200); } });
  };
  window.retailBulkDecide = async function (stage) {
    const ids = reqs().filter(r => r.status === stage && canAccessLocation(r.locationId) && (stage !== 'PENDING_MGR' || r.requestedBy !== CU.id)).map(r => r.id);
    if (!ids.length) return toast('Nothing you can approve here.', 'warn');
    confirmDlg(`${stage === 'PENDING_IT' ? 'Complete' : 'Approve'} ${ids.length} request(s)?`, async () => {
      const cards = [], fails = [];
      for (const id of ids) { try { const x = await exec('retailreq.decide', { id, decision: 'APPROVE', comment: 'Bulk approval' }); cards.push(...(x.cards || [])); } catch (e) { fails.push((reqs().find(r => r.id === id) || {}).reqNo + ': ' + e.message); } }
      renderNav(); render();
      toast(`${ids.length - fails.length} done${fails.length ? ', ' + fails.length + ' not done' : ''}.`, fails.length ? 'warn' : '');
      if (fails.length) setTimeout(() => openModal('Not completed', `<ul>${fails.map(f => `<li>${esc(f)}</li>`).join('')}</ul>`, [{ label: 'OK' }]), 300);
      if (cards.length) setTimeout(() => showCards(cards, 'Credentials – bulk ' + today()), fails.length ? 900 : 300);
    }, { yes: stage === 'PENDING_IT' ? 'Complete all' : 'Approve all' });
  };
  window.retailReqView = function (id) {
    const r = reqs().find(x => x.id === id); if (!r) return;
    const p = r.payload, kv = (k, v) => v ? `<dt>${esc(k)}</dt><dd>${v}</dd>` : '';
    const can = (r.status === 'PENDING_MGR' && hasPermission('RETAIL_REQ_APPROVE') && r.requestedBy !== CU.id) || (r.status === 'PENDING_IT' && hasPermission('RETAIL_LIC_MANAGE'));
    const btns = [{ label: 'Close' }];
    if (r.status === 'PENDING_MGR' && (r.requestedBy === CU.id || hasPermission('RETAIL_LIC_MANAGE'))) btns.unshift({ label: 'Cancel request', cls: 'dan', onClick: () => { setTimeout(() => confirmDlg('Cancel ' + r.reqNo + '?', reason => run('retailreq.cancel', { id, reason }, 'Request cancelled.'), { danger: 1, reason: 'Reason', yes: 'Cancel request' }), 0); } });
    if (can) btns.push({ label: 'Reject', cls: 'dan', onClick: () => { setTimeout(() => retailDecide(id, false), 0); } }, { label: r.status === 'PENDING_IT' ? 'Complete' : 'Approve', cls: 'pri', onClick: () => { setTimeout(() => retailDecide(id, true), 0); } });
    openModal(r.reqNo + ' – ' + TYPES[r.type], `<div class="grid2"><dl class="kv">${kv('Status', sBadge(r.status))}${kv('Person', esc(r.name) + ' · ' + esc(r.empRef || ''))}${kv('Store', esc(nm('locations', r.locationId)))}${kv('Requested', esc(userName(r.requestedBy)) + ', ' + fdt(r.requestedAt))}${kv('Reason', esc(r.reason))}${r.batchId ? kv('Bulk file', esc(r.batchId)) : ''}</dl>
      <dl class="kv">${kv('NIC', esc(p.nic || ''))}${kv('User group', esc(p.groupCode ? p.groupCode + ' ' + (rGroup(p.groupCode).name || '') : ''))}${kv('Designation', esc(p.designation || ''))}${kv('Move to', esc(p.toLocationId ? nm('locations', p.toLocationId) : ''))}${kv('Carder', r.carderWarning ? badge(r.carderWarning, 'amber') : '')}</dl></div>
      <h4>Approval history</h4>${table([{ h: 'When', f: a => fdt(a.at) }, { h: 'Stage', f: a => esc(a.stage) }, { h: 'Decision', f: a => esc(a.decision) }, { h: 'By', f: a => esc(userName(a.by)) }, { h: 'Comment', f: a => esc(a.comment || '') }], r.approvals || [], { noTools: 1 })}`, btns, 'wide');
  };

  /* ============================================================ bulk requests from Excel */
  const TPL = ['Employee Number', 'NIC', 'Full Name', 'Store', 'User Group', 'Designation', 'Remarks'];
  let batch = null;
  window.retailBulkTemplate = () => saveFile('SPAR_POS_user_requests_template.xlsx', buildXlsx([{ name: 'New users', rows: [TPL] }, { name: 'Stores', rows: [['Store code', 'Store']].concat(storeOpts().map(s => [(Q.get('locations', s.v) || {}).code || '', s.l])) }, { name: 'User groups', rows: [['Code', 'Name', 'Licence']].concat(Q.list('retailUserGroups').filter(g => g.status !== 'INACTIVE').map(g => [g.code, g.name, g.licensed ? 'Yes' : 'No'])) }]));
  window.retailBulkUpload = async input => {
    const f = input.files && input.files[0]; if (!f) return;
    try {
      const rows = /\.csv$/i.test(f.name) ? parseCsv(await f.text()) : (await readXlsx(await f.arrayBuffer()))[0].rows;
      const head = (rows[0] || []).map(h => String(h).trim().toLowerCase()), ix = TPL.map(c => head.indexOf(c.toLowerCase()));
      if (ix[0] < 0 || ix[2] < 0) throw new Error('The file must have the template columns (Employee Number, NIC, Full Name, Store, User Group …).');
      batch = { id: 'BULK-' + today() + '-' + uid('B').slice(-4), file: f.name, rows: rows.slice(1).filter(r => r.some(c => String(c ?? '').trim())).map((r, i) => ({ n: i + 2, d: Object.fromEntries(TPL.map((c, k) => [c, ix[k] >= 0 ? String(r[ix[k]] ?? '').trim() : ''])) })) };
      validateBatch(); go('retaillic', { tab: 'bulk' });
    } catch (e) { toast(e.message, 'err'); }
    input.value = '';
  };
  function validateBatch() {
    const cnt = k => { const m = {}; batch.rows.forEach(r => { const v = (k === 'NIC' ? normNic(r.d[k]) : r.d[k]).toLowerCase(); if (v) m[v] = (m[v] || 0) + 1; }); return m; };
    const cN = cnt('NIC'), cE = cnt('Employee Number');
    batch.rows.forEach(r => {
      const d = r.d; r.errors = []; r.warn = '';
      const loc = activeList('locations').find(l => String(l.code || '').toUpperCase() === d.Store.toUpperCase() || String(l.name).toLowerCase() === d.Store.toLowerCase());
      const g = Q.list('retailUserGroups').find(x => x.status !== 'INACTIVE' && (x.code === d['User Group'] || String(x.name).toLowerCase() === d['User Group'].toLowerCase()));
      r.locationId = loc ? loc.id : ''; r.groupCode = g ? g.code : '';
      if (d.Store && !loc) r.errors.push('Unknown store ' + d.Store); else if (loc && !canAccessLocation(loc.id)) r.errors.push('Store outside your access');
      if (d['User Group'] && !g) r.errors.push('Unknown user group ' + d['User Group']);
      if (cN[normNic(d.NIC).toLowerCase()] > 1) r.errors.push('Duplicate NIC in file');
      if (cE[d['Employee Number'].toLowerCase()] > 1) r.errors.push('Duplicate employee number in file');
      try { checkNew({ empRef: d['Employee Number'], nic: d.NIC, name: d['Full Name'], groupCode: r.groupCode || 'x', locationId: r.locationId || 'x' }); } catch (e) { if (!/unknown|store|user group/i.test(e.message) || (r.groupCode && r.locationId)) r.errors.push(e.message); }
      if (!r.errors.length) r.warn = safe(() => retailCheck(r.locationId, r.groupCode, '', r.locationId), '') || '';
    });
  }
  window.retailBulkSubmit = async () => {
    const ok = batch.rows.filter(r => !r.errors.length); if (!ok.length) return toast('No valid rows to submit.', 'warn');
    confirmDlg(`Submit ${ok.length} new-user request(s) for manager approval?${batch.rows.length > ok.length ? ` ${batch.rows.length - ok.length} row(s) with errors are skipped.` : ''}`, async () => {
      let n = 0; const fails = [];
      for (const r of ok) { try { await exec('retailreq.submit', { type: 'NEW', reason: 'Bulk request ' + batch.file, batchId: batch.id, silent: true, payload: { empRef: r.d['Employee Number'], nic: r.d.NIC, name: r.d['Full Name'], locationId: r.locationId, groupCode: r.groupCode, designation: r.d.Designation, remarks: r.d.Remarks } }); n++; r.done = true; } catch (e) { r.errors.push(e.message); fails.push(r.n); } }
      safe(() => X.notifyUsers([...new Set(ok.flatMap(r => usersWithPerm('RETAIL_REQ_APPROVE', r.locationId).map(x => x.id)))].filter(x => x !== CU.id), 'POS user requests from a bulk file', `${n} new-user request(s) from ${batch.file} need your approval.`, { m: 'retaillic', p: { tab: 'requests' } }, 'RETAIL_REQ_APPROVAL'));
      toast(`${n} request(s) submitted${fails.length ? ', ' + fails.length + ' failed' : ''}.`, fails.length ? 'warn' : ''); batch.rows = batch.rows.filter(r => !r.done); render();
    }, { yes: 'Submit' });
  };
  window.retailBulkClear = () => { batch = null; render(); };

  /* ============================================================ data checks */
  function checks() {
    const U = users().filter(u => canAccessLocation(u.homeLocationId) || hasPermission('RETAIL_LIC_MANAGE')), act = U.filter(u => u.statusCode !== 'INACTIVE'), out = [];
    const grp = (arr, key) => { const m = {}; arr.forEach(u => { const k = key(u); if (k) (m[k] = m[k] || []).push(u); }); return Object.values(m).filter(x => x.length > 1).flat(); };
    out.push(['red', 'Duplicate NIC among active users', 'Each person should have one active POS user per group', grp(act, u => normNic(u.nic))]);
    out.push(['red', 'Same employee number, same group, both active', 'Deactivate the duplicate', grp(act, u => u.empRef + '|' + u.groupCode)]);
    out.push(['red', 'Left the company but POS user still active', 'Raise a deactivation request', act.filter(u => { const e = u.employmentId && byId('employments', u.employmentId); return e && e.lastWorkingDate && e.lastWorkingDate <= today(); })]);
    out.push(['amber', 'Missing NIC', 'Capture the NIC so duplicates can be found', act.filter(u => !u.nic && !(u.employmentId && byId('employments', u.employmentId)))]);
    out.push(['amber', 'No user name or barcode', 'Raise a barcode reset or password reset to issue them', act.filter(u => !u.userCode || !u.barcode)]);
    out.push(['amber', 'Active at more than one store', 'Remove access at the previous store', act.filter(u => (u.access || []).filter(a => a.status === 'ACTIVE').length > 1 && (rGroup(u.groupCode).groupType === 'POS'))]);
    out.push(['amber', 'Inactive user with active store access', 'Close the remaining access', U.filter(u => u.statusCode === 'INACTIVE' && (u.access || []).some(a => a.status === 'ACTIVE'))]);
    out.push(['amber', 'Unknown user group', 'Assign a valid group so the licence count is right', U.filter(u => !rGroup(u.groupCode).code)]);
    return out;
  }

  /* ============================================================ licence contracts */
  defAction('retail.contract', p => p.id ? ['PATCH', '/api/v1/retail-contracts/' + p.id] : ['POST', '/api/v1/retail-contracts'], p => {
    AZ.require('RETAIL_LIC_MANAGE');
    if (!String(p.name || '').trim() || !(p.locationIds || []).length || !num(p.licences) || !p.from || !p.to) throw new Error('Name, stores, number of licences and the period are required.');
    if (p.to <= p.from) throw new Error('The end date must be after the start date.');
    const f = { name: String(p.name).trim(), supplierId: p.supplierId || '', locationIds: p.locationIds, licences: num(p.licences), from: p.from, to: p.to, cost: num(p.cost), invoiceRef: p.invoiceRef || '', note: p.note || '', status: p.status || 'ACTIVE' };
    if (p.id) { const c = list('retailContracts').find(x => x.id === p.id); Object.assign(c, f); stamp(c); return c; }
    const c = stamp(Object.assign({ id: uid('RCT') }, f), true); list('retailContracts').push(c); AuditService.log('RETAIL_CONTRACT_SAVED', 'RetailContract', c.id, c.name + ' ' + c.licences + ' licences'); return c;
  }, false);
  window.retailContract = id => {
    const c = id ? list('retailContracts').find(x => x.id === id) : { status: 'ACTIVE', from: today() };
    formModal({ title: id ? 'Edit licence contract' : 'Add licence contract', fields: [T('name', 'Contract name', { req: 1, val: c.name }), S_('supplierId', 'Vendor', [{ v: '', l: '—' }].concat(Q.active('suppliers').map(s => ({ v: s.id, l: s.name }))), { val: c.supplierId }), { k: 'locationIds', label: 'Stores covered', type: 'multi', req: 1, opts: storeOpts(), val: c.locationIds || [] }, N('licences', 'Licences in the contract', { req: 1, val: c.licences }), D_('from', 'From', { req: 1, val: c.from }), D_('to', 'To', { req: 1, val: c.to }), N('cost', 'Contract cost', { val: c.cost }), T('invoiceRef', 'Invoice / PO reference', { val: c.invoiceRef }), S_('status', 'Status', [{ v: 'ACTIVE', l: 'Active' }, { v: 'ENDED', l: 'Ended / not renewed' }], { val: c.status }), TA_('note', 'Note', { val: c.note })],
      action: 'retail.contract', build: v => Object.assign(v, { id: id || '' }), msg: 'Contract saved.' });
  };
  const licensedAt = locIds => users().filter(u => u.statusCode !== 'INACTIVE' && rGroup(u.groupCode).licensed && (u.access || []).some(a => a.status === 'ACTIVE' && locIds.includes(a.locationId))).length;

  /* ============================================================ the extra tabs on 24x7 Retail Licences */
  const MINE = ['requests', 'bulk', 'checks', 'contracts'];
  const baseView = VIEWS.retaillic;
  VIEWS.retaillic = function () {
    const mine = MINE.includes(ROUTE.p.tab), keep = ROUTE.p.tab;
    if (mine) ROUTE.p.tab = '__pos';
    let html; try { html = baseView.apply(this, arguments); } finally { ROUTE.p.tab = keep; }
    return safe(() => {
      const pend = reqs().filter(r => (r.status === 'PENDING_MGR' && hasPermission('RETAIL_REQ_APPROVE') && r.requestedBy !== CU.id && canAccessLocation(r.locationId)) || (r.status === 'PENDING_IT' && hasPermission('RETAIL_LIC_MANAGE'))).length;
      const issues = checks().reduce((n, c) => n + c[3].length, 0);
      const tb = (k, l) => `<button class="tab" role="tab" aria-selected="${ROUTE.p.tab === k}" onclick="go('retaillic',{tab:'${k}'})">${l}</button>`;
      const at = html.lastIndexOf('role="tablist"'), end = at >= 0 ? html.indexOf('</div>', at) : -1;
      if (end > 0) html = html.slice(0, end) + tb('requests', 'Requests' + (pend ? ' ' + badge(String(pend), 'amber') : '')) + (hasPermission('RETAIL_REQ_CREATE') || hasPermission('RETAIL_LIC_MANAGE') ? tb('bulk', 'Bulk requests') : '') + tb('checks', 'Data checks' + (issues ? ' ' + badge(String(issues), 'red') : '')) + tb('contracts', 'Licence contracts') + html.slice(end);
      if (hasPermission('RETAIL_REQ_CREATE') || hasPermission('RETAIL_LIC_MANAGE')) { const a = html.indexOf('<div class="actions">'); if (a >= 0) html = html.slice(0, a + 21) + `<button class="btn pri" onclick="retailRequest()">${ic('plus')}New request</button>` + html.slice(a + 21); }
      if (!mine) return html;
      return html + ({ requests: requestsTab, bulk: bulkTab, checks: checksTab, contracts: contractsTab })[ROUTE.p.tab]();
    }, html);
  };
  function requestsTab() {
    const s = ROUTE.p.s || 'PENDING_MGR', tabs = [['PENDING_MGR', 'Waiting for manager'], ['PENDING_IT', 'Waiting for IT'], ['COMPLETED', 'Completed'], ['REJECTED', 'Rejected'], ['all', 'All']];
    const vis = reqs().filter(r => canAccessLocation(r.locationId) || r.requestedBy === CU.id || hasPermission('RETAIL_LIC_MANAGE'));
    const rows = vis.filter(r => s === 'all' || r.status === s).sort((a, b) => String(b.requestedAt).localeCompare(a.requestedAt));
    const canBulk = (s === 'PENDING_MGR' && hasPermission('RETAIL_REQ_APPROVE')) || (s === 'PENDING_IT' && hasPermission('RETAIL_LIC_MANAGE'));
    return `<div class="panel"><div class="pb" style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">${tabs.map(([k, l]) => `<button class="btn sm ${k === s ? 'pri' : ''}" onclick="go('retaillic',{tab:'requests',s:'${k}'})">${l} (${vis.filter(r => k === 'all' || r.status === k).length})</button>`).join('')}<span style="margin-left:auto">${canBulk && rows.length > 1 ? `<button class="btn" onclick="retailBulkDecide('${s}')">${s === 'PENDING_IT' ? 'Complete' : 'Approve'} all I can</button>` : ''}</span></div>
      <p class="small muted" style="margin:0 16px 8px">Request → store / operations manager approves → IT completes. On completion the system creates the user name, barcode and an initial password, and shows the credential card once.</p>
      ${table([{ h: 'Request', f: r => `<b class="mono">${esc(r.reqNo)}</b><div class="small muted">${fdt(r.requestedAt)}</div>` }, { h: 'Type', f: r => esc(TYPES[r.type]) }, { h: 'Person', f: r => `<b>${esc(r.name)}</b><div class="small muted">${esc(r.empRef || '')}</div>` }, { h: 'Store', f: r => esc(nm('locations', r.locationId)) }, { h: 'Requested by', f: r => esc(userName(r.requestedBy)) }, { h: 'Status', f: r => sBadge(r.status) + (r.carderWarning && ['PENDING_MGR', 'PENDING_IT'].includes(r.status) ? ' ' + badge('over carder', 'amber') : '') }],
        rows, { onRow: r => `retailReqView('${r.id}')`, empty: 'No requests here.' })}</div>`;
  }
  function bulkTab() {
    const top = `<div class="panel"><div class="pb"><p style="margin-top:0">Raise many new-user requests at once: download the template, fill one row per person (store and user group by code or name), then upload it. Every row is checked before anything is submitted; the requests then go through the normal manager and IT approval.</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn" onclick="retailBulkTemplate()">${ic('download')}Download template</button><label class="btn pri">${ic('upload') || ''}Upload filled template<input type="file" accept=".xlsx,.csv" style="display:none" onchange="retailBulkUpload(this)"></label>${batch ? `<button class="btn" onclick="retailBulkClear()">Clear</button>` : ''}</div></div></div>`;
    if (!batch) return top;
    const ok = batch.rows.filter(r => !r.errors.length).length;
    return top + `<div class="panel"><div class="pb" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><b>${esc(batch.file)}</b><span class="small muted">${batch.rows.length} row(s): ${ok} ready, ${batch.rows.length - ok} with errors</span><span style="margin-left:auto"><button class="btn pri" ${ok ? '' : 'disabled'} onclick="retailBulkSubmit()">Submit ${ok} valid row(s)</button></span></div>
      ${table([{ h: 'Row', num: 1, f: r => r.n }, { h: 'Employee no.', f: r => esc(r.d['Employee Number']) }, { h: 'NIC', f: r => `<span class="mono">${esc(normNic(r.d.NIC))}</span>` }, { h: 'Name', f: r => esc(r.d['Full Name']) }, { h: 'Store', f: r => esc(r.locationId ? nm('locations', r.locationId) : r.d.Store) }, { h: 'Group', f: r => esc(r.groupCode || r.d['User Group']) }, { h: 'Check', f: r => r.errors.length ? r.errors.map(e => badge(e, 'red')).join(' ') : badge('Ready', 'green') + (r.warn ? ' ' + badge(r.warn, 'amber') : '') }], batch.rows, { noTools: 1 })}</div>`;
  }
  function checksTab() {
    const cs = checks();
    return cs.map(([tone, name, fix, items]) => `<div class="panel"><div class="panel-h"><span>${badge(String(items.length), items.length ? tone : 'green')} ${esc(name)}</span><span class="small muted">${esc(fix)}</span></div>${items.length ? table([{ h: 'Name', f: u => `<b>${esc(u.name)}</b>` }, { h: 'Employee no.', f: u => esc(u.empRef) }, { h: 'NIC', f: u => `<span class="mono">${esc(u.nic || '—')}</span>` }, { h: 'User name', f: u => `<span class="mono">${esc(u.userCode || '—')}</span>` }, { h: 'Group', f: u => esc(u.groupCode + ' ' + (rGroup(u.groupCode).name || '')) }, { h: 'Home store', f: u => esc(nm('locations', u.homeLocationId)) }, { h: 'Status', f: u => esc(u.statusCode) }, { h: '', f: u => hasPermission('RETAIL_REQ_CREATE') || hasPermission('RETAIL_LIC_MANAGE') ? `<button class="btn sm" onclick="event.stopPropagation();retailRequest('${u.statusCode === 'INACTIVE' ? 'REACTIVATE' : 'DEACTIVATE'}','${u.id}')">${u.statusCode === 'INACTIVE' ? 'Reactivate' : 'Deactivate'}</button>` : '' }], items.filter((u, i, a) => a.indexOf(u) === i), { noTools: 1 }) : '<div class="pb small muted">No issues.</div>'}</div>`).join('');
  }
  function contractsTab() {
    const cs = list('retailContracts').slice().sort((a, b) => String(a.to).localeCompare(b.to)), can = hasPermission('RETAIL_LIC_MANAGE');
    const left = c => Math.round((Date.parse(c.to + 'T00:00:00') - Date.parse(today() + 'T00:00:00')) / 864e5);
    return `<div class="panel"><div class="panel-h"><span>Licence contracts</span>${can ? `<button class="btn sm pri" onclick="retailContract()">${ic('plus')}Add contract</button>` : ''}</div>
      ${table([{ h: 'Contract', f: c => `<b>${esc(c.name)}</b><div class="small muted">${esc(c.supplierId ? nm('suppliers', c.supplierId) : '')}</div>` }, { h: 'Stores', f: c => `<span class="small">${(c.locationIds || []).map(l => esc((Q.get('locations', l) || {}).code || nm('locations', l))).join(', ')}</span>` }, { h: 'Period', f: c => fd(c.from) + ' → ' + fd(c.to) },
        { h: 'Licensed users / licences', f: c => { const u = licensedAt(c.locationIds || []), p = c.licences ? Math.round(u / c.licences * 100) : 0; return `${u} / ${c.licences} ${badge(p + '%', p > 100 ? 'red' : p >= 90 ? 'amber' : 'green')}`; } },
        { h: 'Ends in', f: c => c.status !== 'ACTIVE' ? badge('ended', '') : left(c) < 0 ? badge('expired', 'red') : badge(left(c) + ' days', left(c) <= 30 ? 'red' : left(c) <= 90 ? 'amber' : 'green') }, { h: 'Cost', num: 1, f: c => c.cost ? money(c.cost) : '—' }, { h: 'Per licence / month', num: 1, f: c => { const m = Math.max(1, Math.round((Date.parse(c.to) - Date.parse(c.from)) / (864e5 * 30.44))); return c.cost && c.licences ? money(c.cost / c.licences / m) : '—'; } }],
        cs, { onRow: can ? c => `retailContract('${c.id}')` : null, empty: 'No licence contracts recorded yet.' })}</div>`;
  }

  // the user pop-up gains request shortcuts and a reprint of the card (without password)
  if (typeof uiRetailUser === 'function') {
    const baseUi = uiRetailUser;
    uiRetailUser = function (id) {
      const r = baseUi.apply(this, arguments);
      safe(() => {
        if (!id) return; const u = users().find(x => x.id === id), ov = [...document.querySelectorAll('.overlay')].pop(), f = ov && ov.querySelector('.modal-f'); if (!u || !f) return;
        const b = (label, fn) => { const el = document.createElement('button'); el.type = 'button'; el.className = 'btn'; el.textContent = label; el.onclick = () => { closeModal(ov.id); setTimeout(fn, 100); }; f.insertBefore(el, f.firstChild); };
        if (hasPermission('RETAIL_REQ_CREATE') || hasPermission('RETAIL_LIC_MANAGE')) { if (u.statusCode === 'INACTIVE') b('Request reactivation', () => retailRequest('REACTIVATE', id)); else { b('Request password reset', () => retailRequest('PWRESET', id)); b('Request transfer', () => retailRequest('TRANSFER', id)); } }
        if (u.barcode) b('Card (no password)', () => retailReprintCard(id));
        const body = ov.querySelector('.modal-b'); if (body) body.insertAdjacentHTML('afterbegin', `<div class="small muted" style="margin-bottom:8px">User name <b class="mono">${esc(u.userCode || '—')}</b> · barcode <b class="mono">${esc(u.barcode || '—')}</b> · NIC <span class="mono">${esc(u.nic || '—')}</span>${u.credIssuedAt ? ' · credentials issued ' + fdt(u.credIssuedAt) : ''}</div>`);
      });
      return r;
    };
  }
  window.SPAR_POSUSERS = { genUsername, genPassword, genBarcode, code128, checks };
})();
