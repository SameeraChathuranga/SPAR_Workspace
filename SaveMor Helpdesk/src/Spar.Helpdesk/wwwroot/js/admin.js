/* Admin console (SPAR IT administrators; supervisors may maintain organisations, stores, devices and the catalogue). */
'use strict';
const ADM_TABS = [['orgs', 'Organisations'], ['sites', 'Stores'], ['items', 'Store devices'], ['teams', 'Teams'], ['services', 'Services'], ['types', 'Issue types and forms'], ['sla', 'SLA / UC targets'], ['calendar', 'Hours and holidays'], ['branding', 'Branding'], ['appearance', 'Appearance and theme'], ['mail', 'E-mail'], ['general', 'General'], ['masterdata', 'Master Data'], ['audit', 'Audit log'], ['security', 'Security']];
const C = (k, l, t, o) => Object.assign({ k, l, t: t || 'text' }, o || {});
let ADM = { orgs: [], teams: [], services: [], sites: [] };
const META = {
  orgs: { title: 'Organisations', help: 'IR = SaveMor independent retailer (customer); VENDOR = retail-system vendor; SPAR = SPAR IT. The type cannot change later.', cols: [C('Type', 'Type', 'enum', { opts: ['IR', 'VENDOR', 'SPAR'], req: 1, createOnly: 1 }), C('Code', 'Code', 'text', { req: 1 }), C('Name', 'Name', 'text', { req: 1 }), C('SupportPlan', 'Support plan', 'enum', { opts: ['STANDARD', 'PREMIUM'], req: 1 }), C('Phone', 'Phone'), C('Email', 'E-mail'), C('Address', 'Address', 'text', { full: 1 }), C('Notes', 'Notes', 'area', { full: 1 }), C('Status', 'Status', 'enum', { opts: ['ACTIVE', 'INACTIVE'], req: 1 })], list: ['Type', 'Code', 'Name', 'SupportPlan', 'Status'] },
  sites: { title: 'Stores', help: 'Every SaveMor store belongs to an IR organisation.', cols: [C('OrgId', 'IR organisation', 'ref', { ref: 'irorgs', req: 1 }), C('Code', 'Store code', 'text', { req: 1 }), C('Name', 'Store name', 'text', { req: 1 }), C('Address', 'Address', 'text', { full: 1 }), C('City', 'City'), C('Region', 'Region'), C('Phone', 'Phone'), C('OpeningHours', 'Opening hours'), C('GoLive', 'Go-live date', 'date'), C('Status', 'Status', 'enum', { opts: ['ACTIVE', 'INACTIVE'], req: 1 })], list: ['OrgId', 'Code', 'Name', 'City', 'Phone', 'Status'] },
  items: { title: 'Store devices (configuration items)', help: 'Tills, PIN pads, printers, servers, routers… The vendor and SPAR IT see them on every ticket of the store.', cols: [C('SiteId', 'Store', 'ref', { ref: 'sites', req: 1 }), C('Kind', 'Kind', 'enum', { opts: ['TILL', 'PINPAD', 'PRINTER', 'SCANNER', 'SCALE', 'BO_PC', 'SERVER', 'ROUTER', 'SWITCH', 'UPS', 'OTHER'], req: 1 }), C('Name', 'Name / label', 'text', { req: 1 }), C('Model', 'Model'), C('Serial', 'Serial no.'), C('Version', 'Software version'), C('IpAddress', 'IP address'), C('Notes', 'Notes', 'text', { full: 1 }), C('Status', 'Status', 'enum', { opts: ['ACTIVE', 'INACTIVE'], req: 1 })], list: ['SiteId', 'Kind', 'Name', 'Model', 'Version', 'Status'] },
  teams: { title: 'Teams', help: 'Resolver groups. Vendor teams belong to the vendor organisation. Use Members to choose who receives the team\'s tickets.', cols: [C('OrgId', 'Organisation', 'ref', { ref: 'sparvendor', req: 1 }), C('Code', 'Code', 'text', { req: 1 }), C('Name', 'Name', 'text', { req: 1 }), C('Email', 'Team e-mail'), C('Status', 'Status', 'enum', { opts: ['ACTIVE', 'INACTIVE'], req: 1 })], list: ['OrgId', 'Code', 'Name', 'Status'], members: 1 },
  services: { title: 'Services', help: 'The tiles stores choose from. "Vendor eligible" services can go to the vendor (and out of hours go there directly for P1/P2).', cols: [C('Code', 'Code', 'text', { req: 1 }), C('Name', 'Name', 'text', { req: 1 }), C('Description', 'Description', 'text', { full: 1 }), C('Icon', 'Icon', 'enum', { opts: ['pos', 'card', 'server', 'file', 'plug', 'tool', 'user', 'help'] }), C('SortOrder', 'Order', 'int'), C('DefaultTeamId', 'Default team', 'ref', { ref: 'teams' }), C('VendorOrgId', 'Vendor', 'ref', { ref: 'vendors' }), C('VendorEligible', 'Vendor eligible', 'bool'), C('Status', 'Status', 'enum', { opts: ['ACTIVE', 'INACTIVE'], req: 1 })], list: ['SortOrder', 'Code', 'Name', 'VendorEligible', 'Status'] },
  types: { title: 'Issue types and request forms', help: 'Form fields: a list like [{"k":"till","l":"Till number","req":true},{"k":"effective","l":"Effective date","req":true,"type":"date"}]. Keywords teach smart assist.', cols: [C('ServiceId', 'Service', 'ref', { ref: 'services', req: 1 }), C('Code', 'Code', 'text', { req: 1 }), C('Name', 'Name', 'text', { req: 1 }), C('Kind', 'Kind', 'enum', { opts: ['INCIDENT', 'REQUEST'], req: 1 }), C('DefaultSeverity', 'Default impact', 'enum', { opts: ['STORE', 'PART', 'SLOW', 'REQ'] }), C('Keywords', 'Keywords', 'text', { full: 1 }), C('FormJson', 'Form fields (JSON)', 'area', { full: 1 }), C('ApprovalRequired', 'Owner approval', 'bool'), C('TargetHours', 'Target (working hours, requests)', 'int'), C('TeamId', 'Team (overrides service)', 'ref', { ref: 'teams' }), C('SortOrder', 'Order', 'int'), C('Status', 'Status', 'enum', { opts: ['ACTIVE', 'INACTIVE'], req: 1 })], list: ['ServiceId', 'Code', 'Name', 'Kind', 'ApprovalRequired', 'Status'] },
  sla: { title: 'SLA (customer) and UC (vendor) targets', help: 'Minutes. "All hours" counts every minute (24 x 7); otherwise only SPAR service-desk hours count. 600 business minutes = one working day.', cols: [C('Party', 'Party', 'enum', { opts: ['CUSTOMER', 'VENDOR'], req: 1 }), C('SupportPlan', 'Support plan', 'enum', { opts: ['STANDARD', 'PREMIUM'], req: 1 }), C('Priority', 'Priority (1–4)', 'int', { req: 1 }), C('RespondMin', 'Respond within (min)', 'int', { req: 1 }), C('RestoreMin', 'Restore / workaround within (min)', 'int', { req: 1 }), C('FixMin', 'Permanent fix within (min, vendor)', 'int'), C('AllHours', 'All hours (24 x 7)', 'bool')], list: ['Party', 'SupportPlan', 'Priority', 'RespondMin', 'RestoreMin', 'FixMin', 'AllHours'] },
};
function refOpts(ref) {
  if (ref === 'irorgs') return ADM.orgs.filter(o => o.type === 'IR').map(o => [o.id, o.name]);
  if (ref === 'vendors') return ADM.orgs.filter(o => o.type === 'VENDOR').map(o => [o.id, o.name]);
  if (ref === 'sparvendor') return ADM.orgs.filter(o => o.type !== 'IR').map(o => [o.id, o.name]);
  if (ref === 'teams') return ADM.teams.map(t => [t.id, t.name]);
  if (ref === 'services') return ADM.services.map(s => [s.id, s.name]);
  if (ref === 'sites') return ADM.sites.map(s => [s.id, s.name]);
  return [];
}
const lc = k => k.charAt(0).toLowerCase() + k.slice(1);
const showVal = (c, r) => { const v = r[lc(c.k)]; if (c.t === 'bool') return v ? 'Yes' : ''; if (c.t === 'ref') { const o = refOpts(c.ref).find(x => x[0] === v); return o ? o[1] : ''; } if (c.t === 'date') return v ? fd(v) : ''; return v == null ? '' : v; };
let ADM_ROWS = [];
let THEME_SAVED = null;
ACT['th-preview'] = () => SparTheme.apply(SparTheme.read($('#thBox')));
ACT['theme-undo'] = () => { SparTheme.apply(THEME_SAVED); render(); };
ACT['theme-default'] = () => { SparTheme.apply(SparTheme.DEF); $('#thBox').querySelectorAll('input[type=radio]').forEach(r => { r.checked = SparTheme.DEF[r.name.slice(3)] === r.value; }); };
ACT['theme-save'] = async () => {
  const t = SparTheme.read($('#thBox'));
  await api('PUT', 'admin/settings/theme', t);
  THEME_SAVED = SparTheme.apply(t, SparTheme.cacheKey); if (S.me.brand) S.me.brand.theme = t; if (S.status && S.status.brand) S.status.brand.theme = t;
  toast('Saved. Everyone sees the new look the next time a page opens.');
};
addEventListener('hashchange', () => { if (THEME_SAVED && !/^#\/admin\/appearance/.test(location.hash)) { SparTheme.apply(THEME_SAVED); THEME_SAVED = null; } });
VIEW.admin = async r => {
  if (!S.me.isSup) return '<div class="alert info">The admin console is for SPAR IT supervisors and administrators.</div>';
  const tab = r.parts[1] || 'orgs';
  const tabs = `<nav class="chips">${ADM_TABS.filter(t => S.me.isAdmin || ['orgs', 'sites', 'items', 'services', 'types', 'audit'].includes(t[0])).map(([k, l]) => `<button data-act="go" data-href="#/admin/${k}" aria-pressed="${tab === k}">${esc(l)}</button>`).join('')}</nav>`;
  const head = (t, h) => `<div class="page-h"><div><h1>${esc(t)}</h1><p>${esc(h || '')}</p></div></div>${tabs}`;
  if (META[tab]) {
    const [orgs, teams, services, sites, rows] = await Promise.all([api('GET', 'admin/orgs'), api('GET', 'admin/teams'), api('GET', 'admin/services'), api('GET', 'admin/sites'), api('GET', 'admin/' + tab)]);
    ADM = { orgs, teams, services, sites }; ADM_ROWS = rows; const m = META[tab];
    const canEdit = S.me.isAdmin || !['teams', 'sla'].includes(tab);
    return head(m.title, m.help) + `<div class="actions" style="margin-bottom:10px">${canEdit ? `<button class="btn pri" data-act="adm-edit" data-t="${tab}">${ic('plus', 15)} Add</button>` : ''}</div>
      <div class="panel">${table(m.list.map(k => m.cols.find(c => c.k === k)).map(c => ({ h: c.l, f: r => esc(showVal(c, r)), v: r => showVal(c, r) }))
        .concat([{ h: '', f: r => `${canEdit ? `<button class="btn sm" data-act="adm-edit" data-t="${tab}" data-id="${r.id}">Edit</button>` : ''}${m.members && S.me.isSup ? ` <button class="btn sm" data-act="adm-members" data-id="${r.id}" data-org="${r.orgId}">Members</button>` : ''}` }]), rows, { empty: 'Nothing yet – click Add.' })}</div>`;
  }
  if (tab === 'calendar') {
    const cal = await api('GET', 'admin/calendar'); const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    return head('Service-desk hours and holidays', 'Business-hour SLA clocks (P3, P4, requests) only count these hours. Outside them, P1/P2 POS and back-office incidents go straight to the vendor\'s 24 x 7 queue.') + `
      <div class="grid2"><div class="panel"><h3>SPAR IT service-desk hours</h3><div class="pb">${days.map((d, i) => { const h = cal.hours[i] || null; return `<div style="display:grid;grid-template-columns:110px 1fr 1fr;gap:8px;align-items:center;margin:4px 0"><label class="chk"><input type="checkbox" id="cd${i}" ${h ? 'checked' : ''}> ${d}</label><input class="inp" type="time" id="cf${i}" value="${attr(h ? h[0] : '08:00')}"><input class="inp" type="time" id="ct${i}" value="${attr(h ? h[1] : '18:00')}"></div>`; }).join('')}
        <button class="btn pri" data-act="cal-save" style="margin-top:8px">Save hours</button></div></div>
      <div class="panel"><h3>Holidays (Sri Lanka public and Poya days)</h3><div class="pb"><div class="fgrid"><div><label class="f" for="hoD">Date</label><input class="inp" type="date" id="hoD"></div><div><label class="f" for="hoN">Name</label><input class="inp" id="hoN"></div></div><button class="btn" data-act="hol-add" style="margin-top:8px">Add / rename</button></div>
        ${table([{ h: 'Date', f: x => esc(x.day), v: x => x.day }, { h: 'Holiday', f: x => esc(x.name) }, { h: '', f: x => `<button class="btn sm" data-act="hol-del" data-d="${x.day}">Remove</button>` }], cal.holidays, { empty: 'No holidays.' })}</div></div>`;
  }
  if (tab === 'branding') {
    const b = await api('GET', 'admin/settings/branding');
    const f = (k, l) => `<div><label class="f" for="br_${k}">${esc(l)}</label><input class="inp" id="br_${k}" value="${attr(b[k] || '')}"></div>`;
    return head('Branding', 'Name, texts, colours and logo of the portal and its e-mails. The official SPAR SaveMor logo is built in.') + `<div class="grid2"><div class="panel"><div class="pb"><div class="fgrid">
      ${f('name', 'Brand name')}${f('portalTitle', 'Portal title')}<div class="full"><label class="f" for="br_tagline">Sign-in text</label><textarea class="inp" id="br_tagline" rows="2">${esc(b.tagline || '')}</textarea></div>${f('support', 'Support line (shown everywhere)')}
      ${['primary', 'dark', 'accent'].map(k => `<div><label class="f" for="br_${k}">${{ primary: 'Main colour', dark: 'Dark colour', accent: 'Accent colour' }[k]}</label><input class="inp" type="color" id="br_${k}" value="${attr(b[k] || '#EC303F')}"></div>`).join('')}
      <div class="full"><label class="f" for="br_logo">Logo (PNG / JPEG / SVG, max 300 KB)</label><input class="inp" type="file" id="br_logo" accept="image/png,image/jpeg,image/svg+xml,image/webp"><label class="chk"><input type="checkbox" id="br_reset"> Use the built-in SPAR SaveMor logo</label></div>
      <div class="full"><label class="f" for="br_icon">Small icon – browser tab (PNG / JPEG / WebP; made smaller automatically)</label><input class="inp" type="file" id="br_icon" accept="image/png,image/jpeg,image/webp"><label class="chk"><input type="checkbox" id="br_iconReset"> Use the standard icon</label></div>
      <div class="full"><label class="f" for="br_picture">Sign-in picture – behind the heading on the sign-in page (PNG / JPEG / WebP; made smaller automatically)</label><input class="inp" type="file" id="br_picture" accept="image/png,image/jpeg,image/webp"><label class="chk"><input type="checkbox" id="br_pictureReset"> No picture (the brand colours)</label></div></div>
      <button class="btn pri" data-act="brand-save" style="margin-top:10px">Save branding</button>
      <p class="small muted" style="margin-bottom:0">Any other text on the screens: <a href="#/admin/texts">Admin › Wording and labels</a>.</p></div></div>
      <div class="panel"><h3>Current pictures</h3><div class="pb">
        <p class="small muted" style="margin-top:0">Logo</p><img src="/api/brand/logo?${Date.now()}" alt="" style="max-width:100%;max-height:120px;border:1px solid var(--line);border-radius:8px;padding:6px;background:#fff">
        <p class="small muted">Small icon</p><img src="/api/brand/icon?${Date.now()}" alt="" style="width:48px;height:48px;object-fit:contain;border:1px solid var(--line);border-radius:8px;padding:4px;background:#fff">
        <p class="small muted">Sign-in picture</p>${b.picture ? `<img src="/api/brand/picture?${Date.now()}" alt="" style="max-width:100%;max-height:160px;border-radius:8px">` : '<p class="small">None – the sign-in page shows the brand colours.</p>'}</div></div></div>`;
  }
  if (tab === 'appearance') {
    const th = await api('GET', 'admin/settings/theme');
    THEME_SAVED = SparTheme.norm(th);
    return head('Appearance and theme', 'The look of the helpdesk for everyone – stores, the vendor and SPAR IT. Changes show here at once as a preview; Save applies them for all users.') + `
      <div class="panel"><div class="pb" id="thBox">${SparTheme.formHtml(th, 'data-change="th-preview"')}
        <div class="actions" style="margin-top:14px"><button class="btn pri" data-act="theme-save">Save for everyone</button><button class="btn" data-act="theme-undo">Undo preview</button><button class="btn" data-act="theme-default">Recommended settings</button></div>
        <p class="small muted" style="margin-bottom:0">Colours come from Branding. "Light" glass is lighter on older PCs and phones.</p></div></div>`;
  }
  if (tab === 'mail') {
    const m = await api('GET', 'admin/settings/mail');
    return head('E-mail (SMTP)', 'Used for invitations, sign-in codes, password resets and ticket notifications. Microsoft 365: smtp.office365.com, port 587, TLS, a licensed sender mailbox.') + `<div class="panel"><div class="pb"><div class="fgrid">
      <div class="full"><label class="chk"><input type="checkbox" id="ml_enabled" ${m.enabled ? 'checked' : ''}> E-mail switched on</label></div>
      <div><label class="f" for="ml_host">SMTP server</label><input class="inp" id="ml_host" value="${attr(m.host)}"></div><div><label class="f" for="ml_port">Port</label><input class="inp" type="number" id="ml_port" value="${attr(m.port)}"></div>
      <div><label class="f" for="ml_user">User name</label><input class="inp" id="ml_user" value="${attr(m.user)}" autocomplete="off"></div><div><label class="f" for="ml_password">Password ${m.passwordSet ? '(saved – leave empty to keep)' : ''}</label><input class="inp" type="password" id="ml_password" autocomplete="new-password"></div>
      <div><label class="f" for="ml_fromAddress">Sender address</label><input class="inp" id="ml_fromAddress" value="${attr(m.fromAddress)}"></div><div><label class="f" for="ml_fromName">Sender name</label><input class="inp" id="ml_fromName" value="${attr(m.fromName)}"></div>
      <div class="full"><label class="chk"><input type="checkbox" id="ml_tls" ${m.tls ? 'checked' : ''}> Use TLS (STARTTLS)</label></div></div>
      <div class="actions" style="margin-top:10px"><button class="btn pri" data-act="mail-save">Save</button><input class="inp" id="ml_test" placeholder="send a test to…" style="max-width:260px"><button class="btn" data-act="mail-test">Send test</button><a class="btn" href="#/admin/queue">Sent messages</a></div></div></div>`;
  }
  if (tab === 'queue') {
    const rows = await api('GET', 'admin/mail/queue');
    return head('Sent and queued e-mails', 'The last 200 messages. SKIPPED = test site (never sent to people).') + `<div class="panel">${table([{ h: 'To', f: x => esc(x.recipient) }, { h: 'Subject', f: x => esc(x.subject) }, { h: 'Status', f: x => `<span class="badge ${x.status === 'SENT' ? 'b-green' : x.status === 'FAILED' ? 'b-red' : 'b-amber'}">${esc(x.status)}</span>${x.lastError ? `<div class="small muted">${esc(x.lastError)}</div>` : ''}` }, { h: 'Created', f: x => fdt(x.createdAt) }, { h: 'Sent', f: x => fdt(x.sentAt) }], rows)}</div>`;
  }
  if (tab === 'general') {
    const g = await api('GET', 'admin/settings/general');
    return head('General settings') + `<div class="panel"><div class="pb"><div class="fgrid">
      <div class="full"><label class="f" for="gn_publicUrl">Public address (used in e-mail links)</label><input class="inp" id="gn_publicUrl" value="${attr(g.publicUrl)}" placeholder="https://helpdesk.sparsl.com"></div>
      <div><label class="f" for="gn_autoCloseDays">Close resolved tickets after (days)</label><input class="inp" type="number" id="gn_autoCloseDays" value="${attr(g.autoCloseDays)}"></div><div><label class="f" for="gn_reopenDays">Stores may reopen within (days)</label><input class="inp" type="number" id="gn_reopenDays" value="${attr(g.reopenDays)}"></div>
      <div><label class="f" for="gn_majorThreshold">Major incident alert: stores</label><input class="inp" type="number" id="gn_majorThreshold" value="${attr(g.majorThreshold)}"></div><div><label class="f" for="gn_majorWindowMin">…within (minutes)</label><input class="inp" type="number" id="gn_majorWindowMin" value="${attr(g.majorWindowMin)}"></div>
      <div class="full"><label class="f" for="gn_onCallEmails">On-call e-mail addresses (P1 and after-hours alerts, comma separated)</label><input class="inp" id="gn_onCallEmails" value="${attr(g.onCallEmails)}"></div>
      <div class="full"><label class="chk"><input type="checkbox" id="gn_mfa" ${g.mfa ? 'checked' : ''}> E-mail sign-in code on new devices for SPAR IT, vendor users and store owners</label>
      <label class="chk"><input type="checkbox" id="gn_vendorAfterHours" ${g.vendorAfterHours ? 'checked' : ''}> Outside service-desk hours, send P1/P2 POS and back-office incidents straight to the vendor</label></div>
      <div class="full"><label class="chk"><input type="checkbox" id="gn_maintenance" ${g.maintenance ? 'checked' : ''}> <b>Maintenance mode</b> – only SPAR IT administrators can use the helpdesk; everybody else sees the message below</label></div>
      <div class="full"><label class="f" for="gn_maintenanceMessage">Maintenance message</label><input class="inp" id="gn_maintenanceMessage" maxlength="400" value="${attr(g.maintenanceMessage || '')}"></div></div>
      <button class="btn pri" data-act="general-save" style="margin-top:10px">Save</button></div></div>`;
  }
  if (tab === 'audit') {
    const rows = await api('GET', 'admin/audit?' + qs({ q: r.q.q || '' }));
    return head('Audit log', 'Who did what and when (last 1000 entries). It cannot be changed.') + `<form data-submit="audit-search" class="rf-bar"><div style="max-width:360px;flex:1 1 260px"><label for="auQ">Search</label><input class="inp" id="auQ" value="${attr(r.q.q || '')}"></div><div style="flex:0 0 auto"><label>&nbsp;</label><button class="btn" type="submit">Search</button></div></form>
      <div class="panel">${table([{ h: 'When', f: x => fdt(x.at), v: x => x.at }, { h: 'Who', f: x => esc(x.userName || 'System') }, { h: 'Action', f: x => `<span class="mono small">${esc(x.action)}</span>` }, { h: 'Record', f: x => esc((x.entity || '') + ' ' + (x.entityId || '')) }, { h: 'Details', f: x => `<span class="small">${esc(x.details || '')}</span>` }, { h: 'IP', f: x => `<span class="small mono">${esc(x.ip || '')}</span>` }], rows)}</div>`;
  }
  if (tab === 'masterdata') {
    const m = await api('GET', 'admin/settings/masterdata'); const bc = m.barcode || {};
    const num = (k, l, h) => `<div><label class="f" for="mds_${k}">${esc(l)}</label><input class="inp" type="number" id="mds_${k}" value="${attr(m[k])}">${h ? `<div class="small muted">${esc(h)}</div>` : ''}</div>`;
    const chk = (k, l) => `<div class="full"><label class="chk"><input type="checkbox" id="mds_${k}" ${m[k] ? 'checked' : ''}> ${esc(l)}</label></div>`;
    return head('Master Data', 'Rules for item requests and master-file imports. The Master Data team is the team with code SPAR-MDM (Admin › Teams) plus administrators.') + `<div class="panel"><div class="pb"><div class="fgrid">
      ${num('maxLines', 'Most item lines in one request')}${num('vatRate', 'VAT rate (%)')}${chk('pricesIncludeVat', 'Selling prices are typed with VAT')}
      ${num('marginLow', 'Warn below this margin (%)')}${num('marginHigh', 'Warn above this margin (%)')}
      ${chk('blockDuplicateBarcode', 'Block a barcode that is already in another open request (otherwise only a warning)')}
      ${chk('makerChecker', 'A second person must apply an import')}
      <div class="full" style="margin-top:8px"><b>Barcode checks</b> <span class="small muted">– on item requests and barcode imports; switch a check off to allow such barcodes</span></div>
      <div class="full"><label class="chk"><input type="checkbox" id="bc_digitsOnly" ${bc.digitsOnly !== false ? 'checked' : ''}> Digits only</label><label class="chk"><input type="checkbox" id="bc_checkDigit" ${bc.checkDigit !== false ? 'checked' : ''}> Check digit must be correct (GS1)</label><label class="chk"><input type="checkbox" id="bc_masterFile" ${bc.masterFile !== false ? 'checked' : ''}> Refuse a barcode that already belongs to another item in the master file</label></div>
      <div><label class="f" for="bc_lengths">Allowed lengths (digits, comma separated; empty = any)</label><input class="inp mono" id="bc_lengths" value="${attr(bc.lengths == null ? '8,12,13,14' : bc.lengths)}"></div>${num('importMaxMb', 'Largest import file (MB)')}${num('importMaxRows', 'Most rows in one import file')}
    </div></div></div>
    <div class="panel"><h3>Item request forms</h3><div class="pb">
      <p class="small muted" style="margin-top:0">For each kind of request: whether stores can use it, and for each field whether it is <b>Required</b>, <b>Optional</b> or <b>Hidden</b> (not on the form and not checked). The SaveMor item code of an existing item is always asked.</p>
      <div class="tbl-wrap"><table class="t"><thead><tr><th>Field</th>${MDS_TYPES.map(([k, l]) => `<th><label class="chk" style="margin:0"><input type="checkbox" id="mdt_${k}" ${!m.types || m.types[k] !== false ? 'checked' : ''}> ${esc(l)}</label></th>`).join('')}</tr></thead><tbody>
      ${MDS_FIELDS.map(([f, l]) => `<tr><td data-l="Field"><b>${esc(l)}</b></td>${MDS_TYPES.map(([k, tl]) => { const v = (m.fields && m.fields[k] && m.fields[k][f]) || 'off'; return `<td data-l="${attr(tl)}"><select class="inp" id="mdf_${k}_${f}" style="min-width:120px">${[['req', 'Required'], ['opt', 'Optional'], ['off', 'Hidden']].map(([o, ol]) => `<option value="${o}" ${v === o ? 'selected' : ''}>${ol}</option>`).join('')}</select></td>`; }).join('')}</tr>`).join('')}
      </tbody></table></div>
      <button class="btn pri" data-act="mds-save" style="margin-top:10px">Save</button></div></div>`;
  }  if (tab === 'security') {
    const s = await api('GET', 'admin/security'), n = k => (s.events.find(e => e.action === k) || { n: 0 }).n;
    const tile = (l, v, warn) => `<div class="panel" style="margin:0"><div class="pb"><div class="small muted">${esc(l)}</div><div style="font-size:26px;font-weight:700;${warn && v ? 'color:var(--red)' : ''}">${v}</div></div></div>`;
    return head('Security – last 24 hours', 'Sign-ins, failed attempts, locked accounts and what administrators changed. Opening this page is recorded in the audit log.') + `
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:10px;margin-bottom:12px">${tile('Sign-ins', n('SIGN_IN'))}${tile('Failed sign-ins', n('SIGN_IN_FAILED'), true)}${tile('Accounts locked', n('ACCOUNT_LOCKED'), true)}${tile('Password resets', n('PASSWORD_RESET'))}${tile('Passwords changed', n('PASSWORD_CHANGED'))}</div>
      <div class="panel"><h3>Network addresses with 3 or more failed sign-ins</h3>${table([{ h: 'Address', f: x => `<span class="mono">${esc(x.ip)}</span>` }, { h: 'Failed', f: x => x.failures, v: x => x.failures }, { h: 'Last attempt', f: x => fdt(x.lastAt), v: x => x.lastAt }], s.addresses, { empty: 'None – no address is guessing passwords.' })}</div>
      <div class="panel"><h3>Locked accounts now</h3>${table([{ h: 'Name', f: x => esc(x.name) }, { h: 'User name', f: x => `<span class="mono">${esc(x.userName)}</span>` }, { h: 'Organisation', f: x => esc(x.org) }, { h: 'Locked until', f: x => fdt(x.lockedUntil), v: x => x.lockedUntil }], s.locked, { empty: 'No account is locked.' })}
        <p class="small muted" style="margin:8px 12px">Unlock in Users (open the person) or in SaveMor Partner Portal Manager › Users and passwords.</p></div>
      <div class="panel"><h3>Recent administrator and system actions</h3>${table([{ h: 'When', f: x => fdt(x.at), v: x => x.at }, { h: 'Who', f: x => esc(x.userName || 'System') }, { h: 'Action', f: x => `<span class="mono small">${esc(x.action)}</span>` }, { h: 'Record', f: x => esc((x.entity || '') + ' ' + (x.entityId || '')) }, { h: 'Details', f: x => `<span class="small">${esc(x.details || '')}</span>` }], s.admin, { empty: 'Nothing in the last 24 hours.' })}</div>`;
  }  return head('Admin');
};
ACT['adm-edit'] = el => {
  const tab = el.dataset.t, m = META[tab]; const r = el.dataset.id ? ADM_ROWS.find(x => x.id === +el.dataset.id) : { status: 'ACTIVE', supportPlan: 'STANDARD' };
  const field = c => {
    const v = r[lc(c.k)]; const id = 'ae_' + c.k; const lab = `<label class="f ${c.req ? 'req' : ''}" for="${id}">${esc(c.l)}</label>`;
    if (c.createOnly && r.id) return `<div>${lab}<div style="padding:8px 0"><b>${esc(v)}</b></div></div>`;
    if (c.t === 'bool') return `<div><label class="chk" style="margin-top:28px"><input type="checkbox" id="${id}" ${v ? 'checked' : ''}> ${esc(c.l)}</label></div>`;
    if (c.t === 'enum') return `<div>${lab}<select class="inp" id="${id}">${c.req ? '' : '<option value=""></option>'}${c.opts.map(o => `<option value="${attr(o)}" ${String(v) === o ? 'selected' : ''}>${o}</option>`).join('')}</select></div>`;
    if (c.t === 'ref') return `<div class="${c.full ? 'full' : ''}">${lab}<select class="inp" id="${id}">${c.req ? '' : '<option value="">—</option>'}${refOpts(c.ref).map(o => `<option value="${o[0]}" ${o[0] === v ? 'selected' : ''}>${esc(o[1])}</option>`).join('')}</select></div>`;
    if (c.t === 'area') return `<div class="full">${lab}<textarea class="inp" id="${id}" rows="${c.k === 'FormJson' ? 6 : 3}" ${c.k === 'FormJson' ? 'style="font-family:Consolas,monospace;font-size:12.5px"' : ''}>${esc(v || '')}</textarea></div>`;
    return `<div class="${c.full ? 'full' : ''}">${lab}<input class="inp" id="${id}" ${c.t === 'int' ? 'type="number"' : c.t === 'date' ? 'type="date"' : ''} value="${attr(c.t === 'date' && v ? String(v).slice(0, 10) : v == null ? '' : v)}"></div>`;
  };
  modal((r.id ? 'Edit – ' : 'Add – ') + m.title, `<div class="fgrid">${m.cols.map(field).join('')}</div>`, [{ label: 'Cancel' }, { label: 'Save', cls: 'pri', run: async ov => {
    const body = { Id: r.id || null };
    m.cols.forEach(c => { const e = ov.querySelector('#ae_' + c.k); if (!e) { body[c.k] = r[lc(c.k)]; return; } body[c.k] = c.t === 'bool' ? e.checked : c.t === 'int' || c.t === 'ref' ? (e.value === '' ? null : +e.value) : e.value; });
    await api('POST', 'admin/' + tab, body); toast('Saved.'); S.cat = null; render();
  } }], 'wide');
};
ACT['adm-members'] = async el => {
  const id = +el.dataset.id, org = +el.dataset.org;
  const [members, users] = await Promise.all([api('GET', `admin/teams/${id}/members`), api('GET', 'users')]);
  const people = users.filter(u => u.orgId === org && u.status !== 'INACTIVE');
  modal('Team members', people.length ? people.map(u => `<label class="chk"><input type="checkbox" value="${u.id}" ${members.includes(u.id) ? 'checked' : ''}> ${esc(u.name)} <span class="small muted">${esc(ROLE_L[u.role] || u.role)}</span></label>`).join('') : '<p>No users in this organisation yet.</p>',
    [{ label: 'Cancel' }, { label: 'Save', cls: 'pri', run: async ov => { await api('PUT', `admin/teams/${id}/members`, { userIds: $$('input[type=checkbox]:checked', ov).map(c => +c.value) }); toast('Members saved.'); } }]);
};
ACT['cal-save'] = async () => { const hours = {}; for (let i = 0; i < 7; i++) if ($('#cd' + i).checked) hours[i] = [$('#cf' + i).value, $('#ct' + i).value]; await api('PUT', 'admin/calendar', { hours }); toast('Hours saved.'); };
ACT['hol-add'] = async () => { await api('POST', 'admin/holidays', { day: $('#hoD').value, name: $('#hoN').value }); toast('Saved.'); render(); };
ACT['hol-del'] = async el => { await api('POST', 'admin/holidays', { day: el.dataset.d, remove: true }); render(); };
ACT['brand-save'] = async () => {
  const b = {}; ['name', 'portalTitle', 'tagline', 'support', 'primary', 'dark', 'accent'].forEach(k => { b[k] = $('#br_' + k).value; });
  const files = await readFiles($('#br_logo'), 0.3); if (files.length) b.logo = files[0].data; if ($('#br_reset').checked) b.logo = '';
  const icon = await scaleImage($('#br_icon'), 256, 256, 'image/png'); if (icon) b.icon = icon; if ($('#br_iconReset').checked) b.icon = '';
  const pic = await scaleImage($('#br_picture'), 1920, 1200, 'image/jpeg'); if (pic) b.picture = pic; if ($('#br_pictureReset').checked) b.picture = '';
  await api('PUT', 'admin/settings/branding', b); toast('Branding saved. Everyone sees it the next time a page opens.'); S.me = null; S.status = await api('GET', 'status'); applyBrand(S.status.brand); render();
};
/** The chosen picture, scaled down in the browser to at most w × h, as a data: URL (null when no file is chosen). */
function scaleImage(input, w, h, type) {
  const f = input && input.files && input.files[0]; if (!f) return Promise.resolve(null);
  if (!/^image\/(png|jpeg|webp)$/.test(f.type)) return Promise.reject(new Error('Choose a PNG, JPEG or WebP picture.'));
  if (f.size > 15 * 1048576) return Promise.reject(new Error(f.name + ' is larger than 15 MB.'));
  return new Promise((ok, bad) => {
    const url = URL.createObjectURL(f), im = new Image();
    im.onload = () => {
      URL.revokeObjectURL(url);
      const k = Math.min(1, w / im.naturalWidth, h / im.naturalHeight), c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(im.naturalWidth * k)); c.height = Math.max(1, Math.round(im.naturalHeight * k));
      const g = c.getContext('2d'); if (type === 'image/jpeg') { g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); }
      g.imageSmoothingQuality = 'high'; g.drawImage(im, 0, 0, c.width, c.height);
      const data = c.toDataURL(type, 0.82);
      if (data.length > 1_900_000) bad(new Error('The picture is still too big after scaling. Choose a simpler or smaller picture.')); else ok(data);
    };
    im.onerror = () => { URL.revokeObjectURL(url); bad(new Error(f.name + ' could not be read.')); };
    im.src = url;
  });
}
ACT['mail-save'] = async () => { const b = { enabled: $('#ml_enabled').checked, host: $('#ml_host').value, port: +$('#ml_port').value || 587, user: $('#ml_user').value, fromAddress: $('#ml_fromAddress').value, fromName: $('#ml_fromName').value, tls: $('#ml_tls').checked }; if ($('#ml_password').value) b.password = $('#ml_password').value; await api('PUT', 'admin/settings/mail', b); toast('E-mail settings saved.'); render(); };
ACT['mail-test'] = async () => { await api('POST', 'admin/mail/test', { to: $('#ml_test').value }); toast('Test e-mail sent.'); };
ACT['general-save'] = async () => { const g = {}; ['publicUrl', 'onCallEmails'].forEach(k => { g[k] = $('#gn_' + k).value; }); ['autoCloseDays', 'reopenDays', 'majorThreshold', 'majorWindowMin'].forEach(k => { g[k] = +$('#gn_' + k).value || 0; }); g.mfa = $('#gn_mfa').checked; g.vendorAfterHours = $('#gn_vendorAfterHours').checked;
  g.maintenance = $('#gn_maintenance').checked; g.maintenanceMessage = $('#gn_maintenanceMessage').value.trim();
  if (g.maintenance && !confirm('Switch maintenance mode on? Stores, the vendor and SPAR IT staff (except administrators) cannot use the helpdesk until you switch it off.')) return;
  await api('PUT', 'admin/settings/general', g); S.status = await api('GET', 'status'); $('#app').dataset.ready = ''; toast('Saved.'); render(); };
ACT['audit-search'] = () => go('#/admin/audit?' + qs({ q: $('#auQ').value }));
const MDS_TYPES = [['NEW_ITEM', 'New item'], ['CHANGE_ITEM', 'Change an item'], ['PRICE_CHANGE', 'Price change'], ['DELIST', 'Delist']];
const MDS_FIELDS = [['description', 'Description'], ['barcode', 'Barcode'], ['supplierCode', 'Supplier'], ['subcatCode', 'Department › sub department › product class › segment'], ['uom', 'Unit'], ['cost', 'Cost price'], ['price', 'Selling price'], ['reason', 'Reason / note']];
ACT['mds-save'] = async () => { const b = { types: {}, fields: {}, barcode: { digitsOnly: $('#bc_digitsOnly').checked, checkDigit: $('#bc_checkDigit').checked, masterFile: $('#bc_masterFile').checked, lengths: $('#bc_lengths').value.trim() } }; MDS_TYPES.forEach(([k]) => { b.types[k] = $('#mdt_' + k).checked; b.fields[k] = {}; MDS_FIELDS.forEach(([f]) => { b.fields[k][f] = $('#mdf_' + k + '_' + f).value; }); }); ['maxLines', 'vatRate', 'marginLow', 'marginHigh', 'importMaxMb', 'importMaxRows'].forEach(k => { b[k] = +$('#mds_' + k).value; }); ['pricesIncludeVat', 'blockDuplicateBarcode', 'makerChecker'].forEach(k => { b[k] = $('#mds_' + k).checked; }); await api('PUT', 'admin/settings/masterdata', b); toast('Saved.'); };
