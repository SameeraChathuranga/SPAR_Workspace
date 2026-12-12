/* =====================================================================
   SPAR Workplace – common location filter for every screen
     The Location box in the top bar already narrowed employees, tickets
     and assets. This makes it apply to every list on every working
     screen: each table row is matched to a location through its own
     location fields, or through the person, asset or ticket it belongs
     to (employment, employee, user, item, ticket). Rows of other
     locations are hidden with a note ("n records at other locations
     hidden · show all"); rows with no location stay visible.
     Administration screens (configuration, users, audit, imports) are
     never filtered. The filter can only narrow what a person may see –
     it never widens access. Locations are grouped by region.
   ===================================================================== */
'use strict';
(function () {
  if (typeof locFilterOn !== 'function') return;
  const EXEMPT = new Set(['config', 'dataadmin', 'dataclear', 'useraccts', 'users', 'roles', 'audit', 'builder', 'excel', 'legacy', 'directory', 'about', 'help']);
  const EXEMPT_GROUPS = new Set(['Administration']);
  const LOC_KEYS = ['locationId', 'storeId', 'fromLocationId', 'toLocationId', 'owningLocationId'];
  const NESTED = ['l', 'loc', 'location', 'a', 'asset', 'item', 'i', 'e', 'emp', 'er', 't', 'ticket', 'inv', 'r', 'rec', 'x', 'w', 's'];
  let rendering = 0;

  function filterActive() {
    if (!rendering || !locFilterOn()) return false;
    const m = MODULES.find(x => x.k === ROUTE.m);
    return !!m && !EXEMPT.has(m.k) && !EXEMPT_GROUPS.has(m.g);
  }
  /** Locations a row belongs to (null = cannot tell, the row stays visible). */
  function rowLocs(r, depth) {
    if (!r || typeof r !== 'object' || Array.isArray(r)) return null;
    const out = LOC_KEYS.map(k => r[k]).filter(v => typeof v === 'string' && v);
    if (out.length) return out;
    if (typeof r.id === 'string' && r.id.startsWith('LOC-')) return [r.id];
    if (depth < 1) for (const k of NESTED) if (r[k] && typeof r[k] === 'object') { const v = rowLocs(r[k], depth + 1); if (v) return v; }
    let er = null;
    if (typeof r.employmentId === 'string' && r.employmentId) er = byId('employments', r.employmentId);
    else if (typeof r.employeeMasterId === 'string' && r.employeeMasterId) er = currentEmployment(r.employeeMasterId);
    else if (typeof r.id === 'string' && r.fullName !== undefined) er = currentEmployment(r.id);
    if (er && er.locationId) return [er.locationId];
    const itId = r.itemId || r.assetId;
    if (typeof itId === 'string' && itId) { const it = Q.get('items', itId); if (it && it.locationId) return [it.locationId]; }
    if (typeof r.ticketId === 'string' && r.ticketId) { const t = Q.get('helpdeskTickets', r.ticketId); if (t && t.locationId) return [t.locationId]; }
    for (const k of ['userId', 'requesterId', 'holderUserId']) {
      if (typeof r[k] !== 'string' || !r[k]) continue;
      const u = byId('users', r[k]); if (u && u.employeeMasterId) { const e = currentEmployment(u.employeeMasterId); if (e && e.locationId) return [e.locationId]; }
    }
    return null;
  }
  window.SPAR_ROW_LOCS = r => rowLocs(r, 0);

  const baseTable = table;
  table = function (cols, rows, opts) {
    if (!Array.isArray(rows) || !rows.length || !filterActive()) return baseTable(cols, rows, opts);
    let hidden = 0;
    const kept = rows.filter(r => { const l = rowLocs(r, 0); if (l && !l.includes(LOCF.loc)) { hidden++; return false; } return true; });
    const note = hidden ? `<div class="small muted" style="margin:2px 0 6px">Location filter <b>${esc(nm('locations', LOCF.loc))}</b>: ${hidden} record${hidden === 1 ? '' : 's'} at other locations hidden · <a href="#" onclick="setLocFilter('');return false">show all locations</a></div>` : '';
    return note + baseTable(cols, kept, opts);
  };

  const baseRender = render;
  render = function () {
    rendering++;
    try { baseRender.apply(this, arguments); } finally { rendering--; }
    // a clear marker on every filtered screen (some screens already show their own scope bar)
    if (!locFilterOn()) return;
    const m = MODULES.find(x => x.k === ROUTE.m); if (!m || EXEMPT.has(m.k) || EXEMPT_GROUPS.has(m.g)) return;
    const c = document.getElementById('content'); if (!c || c.querySelector('.scope-bar')) return;
    const bar = document.createElement('div'); bar.className = 'scope-bar';
    bar.innerHTML = `Location filter: <b>${esc(nm('locations', LOCF.loc))}</b> – lists show this location only · <button class="btn link small" onclick="setLocFilter('')">Show all my locations</button>`;
    const h = c.querySelector(':scope > .page-h'); if (h) h.after(bar); else c.prepend(bar);
  };

  // self-tests compare filtered with unfiltered lists: run them without the person's own filter
  if (typeof runSelfTests === 'function') {
    const baseTests = runSelfTests;
    runSelfTests = async function () { const keep = LOCF; LOCF = null; _scopeCache = {}; try { return await baseTests.apply(this, arguments); } finally { LOCF = keep; _scopeCache = {}; } };
  }

  // the selector: grouped by region, searchable
  renderLocFilter = function () {
    const box = document.getElementById('locBox'); if (!box || !CU) return;
    const keep = LOCF; LOCF = null; _scopeCache = {}; const base = scopeOf(CU.id); LOCF = keep; _scopeCache = {};
    const locs = activeList('locations').filter(l => base.all || base.locations.has(l.id));
    if (locs.length < 2) { box.innerHTML = ''; return; }
    const cur = locFilterOn() && locs.some(l => l.id === LOCF.loc) ? LOCF.loc : '';
    const groups = locs.slice().sort((a, b) => a.name.localeCompare(b.name)).map(l => `<option value="${l.id}" ${l.id === cur ? 'selected' : ''}>${esc(l.name)}</option>`).join('');
    box.innerHTML = `<label class="topfilter" for="locFilter">Location</label><select class="inp" id="locFilter" aria-label="Show one location on every screen" title="Show one location on every screen" onchange="setLocFilter(this.value)" style="${cur ? 'border-color:var(--green);box-shadow:0 0 0 1px var(--green) inset;font-weight:600' : ''}"><option value="">All my locations</option>${groups}</select>`;
  };
})();
