/* SPAR Workplace – IT Systems Registry, phase 2: source code and knowledge (2026-12-06). Loaded after spar-registry.js.
   • Source code – new collection codeRepositories: project, repository URL and type, branches, technology stack, dependencies,
     build / deployment / release procedures (numbered steps), owners, who holds the code, linked application and documents.
     Sent only to registry users, changed only by REGISTRY_MANAGE, never deleted – archived (Security/ScopeFilter.cs, AccessRules.cs).
   • Knowledge – the existing document library and knowledge base are linked, not copied: a registry manager links published
     documents (new types: ReadMe, technical guide, deployment guide, run book, recovery procedure, architecture / network diagram,
     vendor documentation – spar-docs.js) and knowledge articles to an application, repository or device. The links are kept on the
     registry side (registry profile or repository record), so the documents themselves are not changed (editing a published
     article would send it back to draft). Knowledge articles that already name the application are shown automatically.
   • Application page – profile with URLs, owners (warning when an owner has left), hosting chain, repositories, licences,
     documents and articles, vendor contacts, open tickets on its servers.
   No passwords or access tokens: repository addresses with embedded credentials are refused. */
(function () {
  'use strict';
  if (typeof VIEWS === 'undefined' || !window.SPAR_REGISTRY) return;
  const R = window.SPAR_REGISTRY;
  const safe = (f, d) => { try { const v = f(); return v === undefined ? d : v; } catch (e) { return d; } };
  const list = k => (DB[k] || (DB[k] = []));
  const { profile, runsOn, devName, ipsOf, matches, lbl, statBadge, opts, optList, fld, inp, link, act, can, CATS, STAT, HOST, SCOPE } = R;

  if (typeof migrateAll === 'function') {
    const base = migrateAll;
    migrateAll = function (d) { d = base(d); if (!d.codeRepositories) d.codeRepositories = []; return d; };
  }

  /* ------------------------------------------------------------------ lookups */
  const RTYPE = [['GITHUB', 'GitHub'], ['GITLAB', 'GitLab'], ['AZURE', 'Azure DevOps'], ['BITBUCKET', 'Bitbucket'], ['FILESHARE', 'File share / server folder'], ['VENDOR', 'Held by the vendor'], ['OTHER', 'Other']];
  const HOLDER = [['SPAR', 'SPAR holds the source code'], ['VENDOR', 'Vendor holds it (no copy at SPAR)'], ['ESCROW', 'Vendor holds it, copy in escrow'], ['OPEN', 'Open source']];
  const docTypes = () => safe(() => window.SPAR_DOCS.DOC_TYPES, []) || [];
  const repos = () => list('codeRepositories').slice().sort((a, b) => String(a.name).localeCompare(b.name));
  const reposOf = appId => repos().filter(r => r.applicationId === appId && r.status !== 'ARCHIVED');
  const userOf = id => id ? (list('users').find(u => u.id === id) || null) : null;
  const left = u => !!u && u.status !== 'ACTIVE';
  const ownerHtml = (id, text) => { const u = userOf(id); if (!u) return esc(text || '—'); return esc(u.name || u.code) + (left(u) ? ' ' + badge('Left SPAR – hand over', 'red') : '') + (text ? `<div class="small muted">${esc(text)}</div>` : ''); };
  const pubDocs = () => list('libraryDocs').filter(d => d.status === 'PUBLISHED');
  const kbCodeOf = a => safe(() => kbCode(a), '');
  const pubKb = () => list('knowledgeArticles').filter(a => kbCodeOf(a) === 'PUBLISHED');
  const steps = t => String(t || '').split(/\r?\n/).map(x => x.replace(/^\s*(\d+[.)]|[-*•])\s*/, '').trim()).filter(Boolean);
  const tags = v => (Array.isArray(v) ? v : String(v || '').split(',')).map(x => String(x).trim()).filter(Boolean);
  const tagHtml = v => tags(v).map(t => `<span class="badge" style="margin:0 4px 4px 0">${esc(t)}</span>`).join('') || '<span class="muted">—</span>';
  const stale = d => !d || d < new Date(Date.now() - 365 * 864e5).toISOString().slice(0, 10);
  const BAD_URL = /\/\/[^/\s@]+:[^/\s@]+@|[?&](access_?token|token|private_token|password|pwd|sig)=|ghp_[A-Za-z0-9]{10,}|github_pat_|glpat-[A-Za-z0-9_-]{10,}/i;
  const NO_PW = /pass(word)?\s*[:=]|pwd\s*[:=]|token\s*[:=]|ghp_[A-Za-z0-9]{10,}|glpat-/i;

  /* links (documents and articles) kept on a registry profile or repository */
  function linksOf(kind, id) {
    const rec = kind === 'REPO' ? list('codeRepositories').find(r => r.id === id) : profile(kind, id);
    const docIds = (rec && rec.docIds) || [], kbIds = (rec && rec.kbIds) || [];
    const docs = docIds.map(x => list('libraryDocs').find(d => d.id === x)).filter(Boolean);
    let kb = kbIds.map(x => list('knowledgeArticles').find(a => a.id === x)).filter(Boolean);
    if (kind === 'APP') kb = kb.concat(pubKb().filter(a => (a.applicationIds || []).includes(id) && !kbIds.includes(a.id)));
    if (kind === 'ASSET') { const t = safe(() => Q.get('items', id).typeId, ''); kb = kb.concat(pubKb().filter(a => t && (a.assetTypeIds || []).includes(t) && !kbIds.includes(a.id))); }
    return { docs, kb };
  }
  const docLine = d => `<div style="padding:3px 0"><a href="javascript:void 0" onclick="docOpen('${d.id}')">${esc((d.docNo ? d.docNo + ' ' : '') + d.title)}</a> <span class="small muted">${esc(lbl(docTypes(), d.docType))}${d.version ? ' · v' + esc(d.version) : ''}</span>${d.status !== 'PUBLISHED' ? ' ' + badge('Not published', 'amber') : ''}${d.reviewDate && d.reviewDate < today() ? ' ' + badge('Review overdue', 'amber') : ''}</div>`;
  const kbLine = a => `<div style="padding:3px 0"><a href="javascript:void 0" onclick="uiKbView('${a.id}')">${esc((a.articleNo ? a.articleNo + ' ' : '') + a.title)}</a> <span class="small muted">Knowledge article</span>${kbCodeOf(a) !== 'PUBLISHED' ? ' ' + badge('Not published', 'amber') : ''}</div>`;
  const knowPanel = (kind, id, title) => {
    const l = linksOf(kind, id);
    return `<div class="panel"><h3>${esc(title || 'Documents and knowledge')} (${l.docs.length + l.kb.length})</h3><div class="pb">${l.docs.map(docLine).join('')}${l.kb.map(kbLine).join('')}${l.docs.length + l.kb.length ? '' : '<p class="small muted" style="margin:0">Nothing linked yet.</p>'}
      ${can() ? `<button class="btn sm" style="margin-top:8px" onclick="regLinks('${kind}','${id}')">Link documents and articles</button>` : ''}</div></div>`;
  };

  window.regLinks = function (kind, id) {
    if (!can()) return toast('You cannot change the registry.', 'err');
    const rec = kind === 'REPO' ? list('codeRepositories').find(r => r.id === id) : profile(kind, id) || {};
    const docIds = new Set(rec.docIds || []), kbIds = new Set(rec.kbIds || []);
    const docs = pubDocs().concat(list('libraryDocs').filter(d => docIds.has(d.id) && d.status !== 'PUBLISHED')).sort((a, b) => String(a.title).localeCompare(b.title));
    const kb = pubKb().concat(list('knowledgeArticles').filter(a => kbIds.has(a.id) && kbCodeOf(a) !== 'PUBLISHED')).sort((a, b) => String(a.title).localeCompare(b.title));
    const box = (nameAttr, rows, sel, lab) => `<div style="max-height:220px;overflow:auto;border:1px solid var(--line,#ddd);border-radius:8px;padding:6px">${rows.map(r => `<label class="rg-pick" style="display:block;padding:2px 0"><input type="checkbox" name="${nameAttr}" value="${esc(r.id)}" ${sel.has(r.id) ? 'checked' : ''}> ${esc(lab(r))}</label>`).join('') || '<span class="muted small">None published.</span>'}</div>`;
    openModal('Link documents and articles', `<p class="small muted" style="margin-top:0">Published documents from Documents › Library and articles from Helpdesk › Knowledge base. Add a new document there first (types: ReadMe, technical guide, deployment guide, run book, recovery procedure, diagrams, vendor documentation).</p>
      <input class="inp" type="search" placeholder="Filter the lists" aria-label="Filter the lists" oninput="const q=this.value.toLowerCase();this.closest('.modal').querySelectorAll('.rg-pick').forEach(l=>l.style.display=l.textContent.toLowerCase().includes(q)?'block':'none')" style="margin-bottom:8px">
      <label class="f">Documents</label>${box('rgDoc', docs, docIds, d => (d.docNo ? d.docNo + ' – ' : '') + d.title + ' (' + lbl(docTypes(), d.docType) + ')')}
      <label class="f" style="margin-top:10px">Knowledge articles</label>${box('rgKb', kb, kbIds, a => (a.articleNo ? a.articleNo + ' – ' : '') + a.title)}`, [{ label: 'Cancel' }, {
      label: 'Save', cls: 'pri', onClick: o => {
        const pick = n => [...o.querySelectorAll(`input[name="${n}"]:checked`)].map(x => x.value);
        const vals = { docIds: pick('rgDoc'), kbIds: pick('rgKb') };
        if (kind === 'REPO') { Object.assign(rec, vals); stamp(rec); audit('REGISTRY_LINKS_SAVED', 'Repository', id, 'Documents linked to ' + rec.name); }
        else { const label = kind === 'APP' ? nm('applications', id) : devName(Q.get('items', id) || { id }); R.saveProfile(kind, id, vals, label); }
        closeModal(o.id); commit('Links saved.'); return false;
      } }], 'wide');
  };

  /* ------------------------------------------------------------------ source code tab and repository page */
  const repoRows = rows => table([
    { h: 'Repository', f: r => `<b>${esc(r.name)}</b>${r.status === 'ARCHIVED' ? ' ' + badge('Archived') : ''}<div class="small muted">${esc(nm('applications', r.applicationId))}</div>` },
    { h: 'Where', f: r => esc(lbl(RTYPE, r.repoType)) + (r.repoUrl ? `<div class="small mono" style="word-break:break-all">${esc(r.repoUrl)}</div>` : '') },
    { h: 'Branch', f: r => esc(r.defaultBranch || '—') },
    { h: 'Technology', f: r => tagHtml(r.stack) },
    { h: 'Owners', f: r => (r.ownerUserIds || []).map(id => ownerHtml(id)).join('<br>') || '<span class="muted">—</span>' },
    { h: 'Code held by', f: r => esc(lbl(HOLDER, r.holder)) },
    { h: 'Last reviewed', f: r => r.lastReviewed ? (stale(r.lastReviewed) ? badge(fd(r.lastReviewed), 'amber') : esc(fd(r.lastReviewed))) : badge('Never', 'amber') }
  ], rows, { onRow: r => `go('registry',{repo:'${r.id}'})`, empty: 'No repositories recorded yet.' });
  function codeTab() {
    const all = repos(), show = ROUTE.p.arch ? all : all.filter(r => r.status !== 'ARCHIVED');
    const bespoke = list('applications').filter(a => a.status !== 'INACTIVE' && ['BUSINESS', 'INTEGRATION', 'WEB', 'MOBILE'].includes((profile('APP', a.id) || {}).category) && !reposOf(a.id).length);
    return `<div class="actions" style="margin-bottom:12px">${can() ? `<button class="btn pri" onclick="regRepo('')">${ic('plus')} Add repository</button>` : ''}
      <label class="small"><input type="checkbox" ${ROUTE.p.arch ? 'checked' : ''} onchange="go('registry',{tab:'code',arch:this.checked?1:''})"> Show archived</label></div>
      ${bespoke.length ? `<div class="alert warn">Business, integration, web or mobile applications with no repository recorded: ${bespoke.map(a => `<a href="javascript:void 0" onclick="regOpenApp('${a.id}')">${esc(a.name)}</a>`).join(', ')}. Record where their source code is, or “Held by the vendor”.</div>` : ''}
      <div class="panel">${repoRows(show)}</div>`;
  }
  function repoPage(id) {
    const r = list('codeRepositories').find(x => x.id === id);
    if (!r) return '<div class="alert err">Repository not found.</div>';
    const app = Q.get('applications', r.applicationId), srv = app ? runsOn(app) : [];
    const proc = (t, title) => { const s = steps(t); return `<div class="panel"><h3>${esc(title)}</h3><div class="pb">${s.length ? `<ol style="margin:0;padding-left:20px">${s.map(x => `<li style="padding:2px 0">${esc(x)}</li>`).join('')}</ol>` : '<span class="muted small">Not written down yet.</span>'}</div></div>`; };
    const actions = can() ? `<button class="btn" onclick="regRepo('${r.id}')">Edit</button><button class="btn" onclick="regRepoReviewed('${r.id}')">Mark reviewed today</button><button class="btn" onclick="regRepoArchive('${r.id}')">${r.status === 'ARCHIVED' ? 'Restore' : 'Archive'}</button>` : '';
    return pageHead(r.name, esc((app ? 'Source code of ' + app.name : 'Source code') + ' · ' + lbl(RTYPE, r.repoType)), actions, [`<button onclick="go('registry',{tab:'code'})">IT Systems Registry</button>`, esc(r.name)]) +
      `<p><button class="btn sm" onclick="go('registry',{tab:'code'})">← Source code</button> ${r.status === 'ARCHIVED' ? badge('Archived') : badge('Active', 'green')} ${r.lastReviewed && !stale(r.lastReviewed) ? '' : badge('Review due', 'amber')}</p>
      <div class="grid2"><div class="panel"><h3>Repository</h3><div class="pb"><dl class="kv">
        <dt>Application</dt><dd>${app ? `<a href="javascript:void 0" onclick="regOpenApp('${app.id}')">${esc(app.name)}</a>` : '—'}</dd>
        <dt>Repository address</dt><dd style="word-break:break-all">${link(r.repoUrl)}</dd><dt>Type</dt><dd>${esc(lbl(RTYPE, r.repoType))}</dd>
        <dt>Default branch</dt><dd class="mono">${esc(r.defaultBranch || '—')}</dd><dt>Branch structure</dt><dd>${esc(r.branchModel || '—')}</dd>
        <dt>Code held by</dt><dd>${esc(lbl(HOLDER, r.holder))}${r.escrow ? `<div class="small muted">${esc(r.escrow)}</div>` : ''}</dd>
        <dt>Last release</dt><dd>${esc([r.lastVersion, r.lastReleaseDate ? fd(r.lastReleaseDate) : ''].filter(Boolean).join(' · ') || '—')}</dd>
        <dt>Last reviewed</dt><dd>${r.lastReviewed ? esc(fd(r.lastReviewed)) : 'Never'}</dd></dl></div></div>
      <div class="panel"><h3>People and technology</h3><div class="pb"><dl class="kv">
        <dt>Owners</dt><dd>${(r.ownerUserIds || []).map(x => ownerHtml(x)).join('<br>') || '—'}</dd><dt>Developer / vendor</dt><dd>${esc([Q.nm('suppliers', r.vendorSupplierId), r.developer].filter(x => x && x !== '—').join(' · ') || '—')}</dd>
        <dt>Technology stack</dt><dd>${tagHtml(r.stack)}</dd><dt>Runs on</dt><dd>${srv.map(d => `<a href="javascript:void 0" onclick="go('as-asset',{id:'${d.id}'})">${esc(devName(d))}</a> <span class="small muted mono">${ipsOf(d.id).map(x => esc(x.ip)).join(', ')}</span>`).join('<br>') || '—'}</dd>
        <dt>Dependencies</dt><dd>${steps(r.dependencies).map(x => `<div>${esc(x)}</div>`).join('') || '—'}</dd>${r.notes ? `<dt>Notes</dt><dd>${esc(r.notes)}</dd>` : ''}</dl></div></div></div>
      <div class="grid2">${proc(r.build, 'How to build')}${proc(r.deploy, 'How to deploy')}</div>${proc(r.release, 'Release procedure')}
      ${knowPanel('REPO', r.id, 'Documents (ReadMe, architecture, deployment guide, SOP)')}`;
  }
  window.regRepo = function (id, appId) {
    if (!can()) return toast('You cannot change the registry.', 'err');
    const r = id ? list('codeRepositories').find(x => x.id === id) : null;
    const p = r || { applicationId: appId || '', repoType: 'GITHUB', defaultBranch: 'main', holder: 'SPAR' };
    const users = list('users').filter(u => u.status === 'ACTIVE' || (p.ownerUserIds || []).includes(u.id)).sort((a, b) => String(a.name).localeCompare(b.name));
    const ta = (id_, v, rows, ph) => `<textarea class="inp" id="${id_}" rows="${rows}" maxlength="4000" placeholder="${esc(ph || '')}">${esc(v || '')}</textarea>`;
    openModal(r ? r.name + ' – edit' : 'Add repository', `<div class="fgrid">
      ${fld('Project / repository name <span class="req">*</span>', inp('rpName', p.name, 'e.g. myPOS back office'))}${fld('Application <span class="req">*</span>', `<select class="inp" id="rpApp">${optList(list('applications').filter(a => a.status !== 'INACTIVE' || a.id === p.applicationId).sort((a, b) => String(a.name).localeCompare(b.name)), p.applicationId, 'Choose…')}</select>`)}
      ${fld('Where the code is', `<select class="inp" id="rpType">${opts(RTYPE, p.repoType)}</select>`)}${fld('Repository address', inp('rpUrl', p.repoUrl, 'https://github.com/organisation/project'))}
      ${fld('Default branch', inp('rpBranch', p.defaultBranch, 'main'))}${fld('Branch structure', inp('rpModel', p.branchModel, 'e.g. main = live, develop = test, feature/* per change'))}
      ${fld('Code held by', `<select class="inp" id="rpHolder">${opts(HOLDER, p.holder)}</select>`)}${fld('Escrow / copy details', inp('rpEscrow', p.escrow, 'agreement, where the copy is'))}
      ${fld('Technology stack (comma separated)', inp('rpStack', tags(p.stack).join(', '), '.NET 8, SQL Server, Angular'))}${fld('Developer / vendor (supplier)', `<select class="inp" id="rpVendor">${optList(act('suppliers').sort((a, b) => String(a.name).localeCompare(b.name)), p.vendorSupplierId)}</select>`)}
      ${fld('Developer (if not a supplier)', inp('rpDev', p.developer))}${fld('Owners (users)', `<select class="inp" id="rpOwners" multiple size="4">${users.map(u => `<option value="${esc(u.id)}" ${(p.ownerUserIds || []).includes(u.id) ? 'selected' : ''}>${esc(u.name || u.code)}</option>`).join('')}</select>`)}
      ${fld('Last release version', inp('rpVer', p.lastVersion))}${fld('Last release date', inp('rpRelDate', p.lastReleaseDate, '', 'date'))}
      ${fld('Dependencies (one per line)', ta('rpDeps', p.dependencies, 3, 'e.g. SQL Server 2019 on CS40000029\nPayment gateway API'), true)}
      ${fld('How to build (one step per line)', ta('rpBuild', p.build, 4, '1. Open the solution in Visual Studio 2022\n2. Restore packages\n3. Build in Release'), true)}
      ${fld('How to deploy (one step per line)', ta('rpDeploy', p.deploy, 4), true)}
      ${fld('Release procedure (one step per line)', ta('rpRelease', p.release, 3, 'testing, approval, change request, roll-back'), true)}
      ${fld('Notes', ta('rpNotes', p.notes, 2) + '<div class="small muted">Never write passwords, keys or access tokens here.</div>', true)}</div>`, [{ label: 'Cancel' }, {
      label: 'Save', cls: 'pri', onClick: o => {
        const v = s => $(s, o).value.trim();
        const name = v('#rpName').replace(/\s+/g, ' ');
        if (name.length < 2) throw new Error('Enter the repository name.');
        if (!v('#rpApp')) throw new Error('Choose the application.');
        if (BAD_URL.test(v('#rpUrl'))) throw new Error('The repository address contains a user name and password or an access token. Enter the address only.');
        const text = ['#rpDeps', '#rpBuild', '#rpDeploy', '#rpRelease', '#rpNotes', '#rpEscrow'].map(v).join('\n');
        if (NO_PW.test(text)) throw new Error('Passwords, keys and access tokens must not be written in the registry.');
        if (list('codeRepositories').some(x => x.id !== (r && r.id) && String(x.name).trim().toLowerCase() === name.toLowerCase())) throw new Error(`A repository called “${name}” already exists.`);
        const vals = { name, applicationId: v('#rpApp'), repoType: v('#rpType'), repoUrl: v('#rpUrl'), defaultBranch: v('#rpBranch'), branchModel: v('#rpModel'), holder: v('#rpHolder'), escrow: v('#rpEscrow'),
          stack: tags(v('#rpStack')), vendorSupplierId: v('#rpVendor'), developer: v('#rpDev'), ownerUserIds: [...$('#rpOwners', o).selectedOptions].map(x => x.value), lastVersion: v('#rpVer'), lastReleaseDate: v('#rpRelDate'),
          dependencies: v('#rpDeps'), build: v('#rpBuild'), deploy: v('#rpDeploy'), release: v('#rpRelease'), notes: v('#rpNotes') };
        let rec = r;
        if (rec) { Object.assign(rec, vals); stamp(rec); }
        else { rec = stamp(Object.assign({ id: uid('REPO'), status: 'ACTIVE', lastReviewed: today(), docIds: [], kbIds: [] }, vals), true); list('codeRepositories').push(rec); }
        audit(r ? 'REPOSITORY_UPDATED' : 'REPOSITORY_ADDED', 'Repository', rec.id, `${rec.name} (${nm('applications', rec.applicationId)})`);
        closeModal(o.id); commit(r ? 'Repository saved.' : 'Repository added.');
        if (!r) go('registry', { repo: rec.id });
        return false;
      } }], 'wide');
  };
  window.regRepoReviewed = id => { const r = list('codeRepositories').find(x => x.id === id); if (!r || !can()) return; r.lastReviewed = today(); stamp(r); audit('REPOSITORY_REVIEWED', 'Repository', r.id, r.name + ' reviewed'); commit('Marked as reviewed today.'); };
  window.regRepoArchive = id => {
    const r = list('codeRepositories').find(x => x.id === id); if (!r || !can()) return;
    const to = r.status === 'ARCHIVED' ? 'ACTIVE' : 'ARCHIVED';
    openModal(to === 'ARCHIVED' ? 'Archive repository' : 'Restore repository', `<p>${to === 'ARCHIVED' ? 'The repository is kept for reference but no longer listed as in use.' : 'The repository is listed as in use again.'}</p>`, [{ label: 'Cancel' }, {
      label: to === 'ARCHIVED' ? 'Archive' : 'Restore', cls: 'pri', onClick: o => { r.status = to; stamp(r); audit('REPOSITORY_' + to, 'Repository', r.id, r.name); closeModal(o.id); commit(to === 'ARCHIVED' ? 'Repository archived.' : 'Repository restored.'); return false; } }]);
  };

  /* ------------------------------------------------------------------ knowledge tab */
  function knowTab() {
    const apps = list('applications').filter(a => a.status !== 'INACTIVE').sort((a, b) => String(a.name).localeCompare(b.name));
    const linked = new Map();   // document / article id → names of what it is linked to
    const note = (key, label) => { if (!linked.has(key)) linked.set(key, []); linked.get(key).push(label); };
    list('registryDetails').forEach(p => { const label = p.kind === 'APP' ? nm('applications', p.refId) : devName(Q.get('items', p.refId) || { id: p.refId }); (p.docIds || []).forEach(x => note('D' + x, label)); (p.kbIds || []).forEach(x => note('K' + x, label)); });
    repos().forEach(r => { (r.docIds || []).forEach(x => note('D' + x, r.name)); (r.kbIds || []).forEach(x => note('K' + x, r.name)); });
    pubKb().forEach(a => (a.applicationIds || []).forEach(x => note('K' + a.id, nm('applications', x))));
    const tech = new Set(['README', 'TECH_GUIDE', 'DEPLOY_GUIDE', 'RUNBOOK', 'RECOVERY', 'ARCH_DIAGRAM', 'NETWORK_DIAGRAM', 'VENDOR_DOC']);
    const docs = list('libraryDocs').filter(d => linked.has('D' + d.id) || (tech.has(d.docType) && d.status !== 'ARCHIVED'));
    const kb = list('knowledgeArticles').filter(a => linked.has('K' + a.id));
    const gaps = apps.filter(a => { const l = linksOf('APP', a.id); return !l.docs.length && !l.kb.length && !reposOf(a.id).some(r => (r.docIds || []).length); });
    const ty = ROUTE.p.ty || '';
    const rows = docs.filter(d => !ty || d.docType === ty).map(d => ({ k: 'D', d })).concat(ty ? [] : kb.map(a => ({ k: 'K', d: a })));
    return `${gaps.length ? `<div class="alert warn"><b>${gaps.length} application(s) have no documents or articles:</b> ${gaps.slice(0, 15).map(a => `<a href="javascript:void 0" onclick="regOpenApp('${a.id}')">${esc(a.name)}</a>`).join(', ')}${gaps.length > 15 ? ' …' : ''}</div>` : ''}
      <div class="actions" style="margin-bottom:12px"><select class="inp" style="max-width:240px" aria-label="Document type" onchange="go('registry',{tab:'know',ty:this.value})">${opts(docTypes(), ty, 'All documents and articles')}</select>
      ${safe(() => hasPermission('DOC_MANAGE'), false) ? `<button class="btn" onclick="go('docs')">Open the document library</button>` : ''}</div>
      <p class="small muted">Technical documents in the library (ReadMe, guides, run books, recovery procedures, diagrams, vendor documents) and every document or article linked to an application, repository or device.</p>
      <div class="panel">${table([
        { h: 'Document / article', f: x => x.k === 'D' ? `<a href="javascript:void 0" onclick="event.stopPropagation();docOpen('${x.d.id}')">${esc((x.d.docNo ? x.d.docNo + ' ' : '') + x.d.title)}</a>` : `<a href="javascript:void 0" onclick="event.stopPropagation();uiKbView('${x.d.id}')">${esc((x.d.articleNo ? x.d.articleNo + ' ' : '') + x.d.title)}</a>` },
        { h: 'Type', f: x => esc(x.k === 'D' ? lbl(docTypes(), x.d.docType) : 'Knowledge article') },
        { h: 'Linked to', f: x => [...new Set(linked.get(x.k + x.d.id) || [])].map(n => `<span class="badge" style="margin:0 4px 4px 0">${esc(n)}</span>`).join('') || badge('Not linked', 'amber') },
        { h: 'Status', f: x => x.k === 'D' ? esc(String(x.d.status || '').toLowerCase()) : esc(String(kbCodeOf(x.d) || '').toLowerCase()) },
        { h: 'Review date', f: x => { const r = x.d.reviewDate; return r ? (r < today() ? badge(fd(r), 'amber') : esc(fd(r))) : '—'; } }
      ], rows, { empty: 'No technical documents yet. Add them in Documents › Library with a type such as ReadMe, run book or recovery procedure, then link them here.' })}</div>`;
  }

  /* ------------------------------------------------------------------ application page */
  function appPage(id) {
    const a = Q.get('applications', id); if (!a) return '<div class="alert err">Application not found.</div>';
    const p = profile('APP', a.id) || {}, srv = runsOn(a), rp = reposOf(a.id);
    const lics = (p.licenceIds || []).map(x => list('softwareLicences').find(l => l.id === x)).filter(Boolean);
    const contacts = p.vendorSupplierId ? list('supplierContacts').filter(c => c.supplierId === p.vendorSupplierId && c.status !== 'INACTIVE') : [];
    const tickets = list('helpdeskTickets').filter(t => srv.some(d => d.id === t.assetId) && safe(() => tstOf(t).isOpen, false)).slice(0, 10);
    const accs = list('accounts').filter(x => x.applicationId === a.id).length;
    const btn = (u, l) => u ? `<a class="btn sm" href="${esc(/^https?:\/\//i.test(u) ? u : 'http://' + u)}" target="_blank" rel="noopener noreferrer">${esc(l)}</a>` : '';
    const crit = Q.nm('assetCriticalities', p.criticalityId);
    const actions = can() ? `<button class="btn" onclick="regApp('${a.id}')">Edit profile</button><button class="btn" onclick="regRepo('','${a.id}')">Add repository</button>` : '';
    const ownersLeft = [userOf(p.businessOwnerUserId), userOf(p.technicalOwnerUserId)].some(left);
    return pageHead(a.name, esc(p.purpose || a.description || 'Application'), actions, [`<button onclick="go('registry',{tab:'apps'})">IT Systems Registry</button>`, esc(a.name)]) +
      `<p><button class="btn sm" onclick="go('registry',{tab:'apps'})">← Applications</button> ${statBadge(p.lifecycle)} ${p.category ? badge(lbl(CATS, p.category)) : ''} ${crit && crit !== '—' ? badge(crit, /critical|high/i.test(crit) ? 'red' : '') : ''} ${a.status === 'INACTIVE' ? badge('Inactive') : ''}
        <span style="margin-left:8px">${btn(p.prodUrl, 'Open live')} ${btn(p.testUrl, 'Open test')} ${btn(p.adminUrl, 'Open admin')} ${btn(p.docsUrl, 'Documentation')}</span></p>
      ${ownersLeft ? '<div class="alert err">An owner of this system has left SPAR or the account is disabled. Hand it over to a new owner (Edit profile).</div>' : ''}
      ${!profile('APP', a.id) ? `<div class="alert warn">No registry profile yet.${can() ? ` <a href="javascript:void 0" onclick="regApp('${a.id}')">Add it now</a>.` : ''}</div>` : ''}
      <div class="grid2"><div class="panel"><h3>Ownership and support</h3><div class="pb"><dl class="kv">
        <dt>System owner department</dt><dd>${esc(nm('departments', a.ownerDepartmentId))}</dd><dt>Business owner</dt><dd>${ownerHtml(p.businessOwnerUserId, p.businessOwner)}</dd>
        <dt>Technical owner</dt><dd>${ownerHtml(p.technicalOwnerUserId, p.technicalOwner)}</dd><dt>Vendor</dt><dd>${esc([Q.nm('suppliers', p.vendorSupplierId), p.vendor].filter(x => x && x !== '—').join(' · ') || '—')}</dd>
        <dt>Support contact</dt><dd>${esc(p.supportContact || '—')}</dd>${contacts.map(c => `<dt>Vendor contact</dt><dd>${esc(c.name)}${c.phone ? ' · ' + esc(c.phone) : ''}${c.email ? ' · ' + esc(c.email) : ''}</dd>`).join('')}
        <dt>Licence / contract end</dt><dd>${p.contractEnd ? (p.contractEnd < today() ? badge(fd(p.contractEnd), 'red') : esc(fd(p.contractEnd))) : '—'}</dd>
        <dt>User accounts in SPAR Workplace</dt><dd>${accs || '—'}</dd></dl></div></div>
      <div class="panel"><h3>Technology and hosting</h3><div class="pb"><dl class="kv">
        <dt>Version</dt><dd>${esc(p.version || '—')}</dd><dt>Technology</dt><dd>${esc(p.technology || '—')}</dd><dt>Hosting</dt><dd>${esc(p.hosting ? lbl(HOST, p.hosting) : '—')}</dd>
        <dt>Runs on</dt><dd>${srv.map(d => `<a href="javascript:void 0" onclick="go('as-asset',{id:'${d.id}'})">${esc(devName(d))}</a> <span class="small muted">${esc(nm('locations', d.locationId))} <span class="mono">${ipsOf(d.id).map(x => esc(x.ip)).join(', ')}</span></span>`).join('<br>') || '—'}</dd>
        <dt>Database</dt><dd>${esc(p.database || '—')}</dd><dt>Used at</dt><dd>${esc(lbl(SCOPE, p.scope || 'ALL'))} (${R.appLocations(a).length} locations)</dd>
        <dt>Live / test / admin</dt><dd>${link(p.prodUrl)}<br>${link(p.testUrl)}<br>${link(p.adminUrl)}</dd></dl></div></div></div>
      <div class="grid2"><div class="panel"><h3>Source code (${rp.length})</h3><div class="pb">${rp.map(r => `<div style="padding:3px 0"><a href="javascript:void 0" onclick="go('registry',{repo:'${r.id}'})">${esc(r.name)}</a> <span class="small muted">${esc(lbl(RTYPE, r.repoType))} · ${esc(lbl(HOLDER, r.holder))}</span></div>`).join('') || '<span class="muted small">No repository recorded.</span>'}</div></div>
      <div class="panel"><h3>Software licences (${lics.length})</h3><div class="pb">${lics.map(l => `<div style="padding:3px 0">${esc((l.licNo ? l.licNo + ' – ' : '') + l.name)} <span class="small muted">${l.seats ? l.seats + ' seats' : ''}</span> ${l.expiryDate ? (l.expiryDate < today() ? badge('Expired ' + fd(l.expiryDate), 'red') : l.expiryDate <= new Date(Date.now() + 60 * 864e5).toISOString().slice(0, 10) ? badge('Expires ' + fd(l.expiryDate), 'amber') : `<span class="small muted">expires ${esc(fd(l.expiryDate))}</span>`) : ''}</div>`).join('') || '<span class="muted small">None linked.</span>'}</div></div></div>
      ${knowPanel('APP', a.id)}
      <div class="panel"><h3>Open tickets on its servers (${tickets.length})</h3><div class="pb">${tickets.map(t => `<div style="padding:3px 0"><a href="javascript:void 0" onclick="go('hd-ticket',{id:'${t.id}'})">${esc(t.ticketNo || t.id)}</a> ${esc(t.subject || t.title || '')} <span class="small muted">${esc(Q.nm('assetTypes', safe(() => Q.get('items', t.assetId).typeId, '')))}</span></div>`).join('') || '<span class="muted small">No open tickets.</span>'}</div></div>
      ${p.notes ? `<div class="panel"><h3>Notes</h3><div class="pb">${esc(p.notes)}</div></div>` : ''}`;
  }

  /* ------------------------------------------------------------------ wire into the registry */
  const TABS = R.TABS, at = Math.max(0, TABS.findIndex(t => t[0] === 'loc'));
  TABS.splice(at, 0, ['code', 'Source code', codeTab], ['know', 'Knowledge', knowTab]);
  R.PAGES.app = appPage; R.PAGES.repo = repoPage;
  const repoText = r => [r.name, nm('applications', r.applicationId), lbl(RTYPE, r.repoType), r.repoUrl, r.defaultBranch, r.branchModel, ...tags(r.stack), r.developer, Q.nm('suppliers', r.vendorSupplierId), r.dependencies, r.lastVersion,
    ...(r.ownerUserIds || []).map(x => safe(() => userOf(x).name, ''))].join(' ').toLowerCase();
  const docText = d => [d.docNo, d.title, d.summary, d.keywords, lbl(docTypes(), d.docType)].join(' ').toLowerCase();
  R.SEARCHERS.push(q => {
    const rs = repos().filter(r => matches(repoText(r), q));
    const ds = list('libraryDocs').filter(d => d.status === 'PUBLISHED' && ['README', 'TECH_GUIDE', 'DEPLOY_GUIDE', 'RUNBOOK', 'RECOVERY', 'ARCH_DIAGRAM', 'NETWORK_DIAGRAM', 'VENDOR_DOC'].includes(d.docType) && matches(docText(d), q));
    return { count: rs.length + ds.length, html: `<div class="panel"><h3>Source code (${rs.length})</h3>${repoRows(rs)}</div>${ds.length ? `<div class="panel"><h3>Technical documents (${ds.length})</h3><div class="pb">${ds.map(docLine).join('')}</div></div>` : ''}` };
  });
  R.GSEARCH.push((q, add) => repos().filter(r => matches(repoText(r), q)).slice(0, 3).forEach(r => add('Repository', r.name, nm('applications', r.applicationId) + ' · ' + lbl(RTYPE, r.repoType), `go('registry',{repo:'${r.id}'})`)));

  /* documents and articles on the asset page (registry users) */
  const baseAsset = VIEWS['as-asset'];
  VIEWS['as-asset'] = function () {
    const html = baseAsset(); const a = Q.get('items', ROUTE.p.id);
    if (!a || !R.canView() || (ROUTE.p.tab && ROUTE.p.tab !== 'overview')) return html;
    const l = linksOf('ASSET', a.id);
    if (!l.docs.length && !l.kb.length && !(can() && profile('ASSET', a.id))) return html;
    return html + knowPanel('ASSET', a.id, 'Run books, guides and knowledge for this device');
  };

  window.SPAR_REGCODE = { repos, reposOf, linksOf, RTYPE, HOLDER, BAD_URL };
})();
