/* =====================================================================
   SPAR Lifecycle – Network & Power register
     • VLANs per location (IEEE 802.1Q IDs 1–4094) with subnet (CIDR),
       gateway, DHCP pool and DNS
     • IP address plan (IPAM): every device's IP, host name, MAC, role,
       VLAN, switch port and link to the asset register; duplicate IP /
       MAC, address outside its subnet, static address inside a DHCP pool,
       network / broadcast address are refused; next free address
     • UPS units: capacity (VA / W), input (mains, generator, another
       UPS), battery date and replacement due, management IP, and the
       devices each UPS powers (watts, outlet) – load %, runtime estimate
     • Power diagram per location (mains / generator → UPS → devices),
       downloadable as a picture; VLAN map with address usage
     • Health check against common practice: RFC 1918 private addressing,
       RFC 4632 CIDR, IEEE 802.1Q (no data on VLAN 1, reserved 1002–1005),
       overlapping subnets, UPS loading (≤ 80 %), battery replacement
       (IEEE 1188 / manufacturer life), ISO/IEC 27001 A.8.20–8.22
       segregation of networks (guest / CCTV / POS separated)
     • Excel import (with drop-down lists) and export
   Server: AccessRules (write = NETWORK_MANAGE), ScopeFilter (read =
   NETWORK_VIEW within the person's locations – IP plans are sensitive).
   No device passwords are stored here.
   ===================================================================== */
'use strict';
(function () {
  const X = window.SPARX;
  const num = v => Number(v) || 0;
  const list = k => (DB[k] || (DB[k] = []));
  const can = () => hasPermission('NETWORK_MANAGE');
  const card = (n, l, tone, sub, click) => `<${click ? 'button' : 'div'} class="card ${tone || ''}" ${click ? `onclick="${click}"` : 'style="cursor:default"'}><div class="n">${n}</div><div class="l">${l}</div>${sub ? `<div class="small muted">${sub}</div>` : ''}</${click ? 'button' : 'div'}>`;
  const opt = (arr, cur) => arr.map(o => `<option value="${esc(o[0])}" ${String(o[0]) === String(cur == null ? '' : cur) ? 'selected' : ''}>${esc(o[1])}</option>`).join('');

  const ROLES = [['ROUTER', 'Router'], ['FIREWALL', 'Firewall'], ['SWITCH', 'Switch'], ['AP', 'Wi-Fi access point'], ['SERVER', 'Server'], ['NAS', 'NAS / storage'], ['PC', 'PC / laptop'], ['POS', 'POS terminal'], ['PRINTER', 'Printer'], ['CCTV', 'CCTV camera'], ['NVR', 'NVR / DVR'], ['UPS', 'UPS (management card)'], ['PHONE', 'IP phone'], ['SCALE', 'Scale / store device'], ['IOT', 'IoT / sensor'], ['OTHER', 'Other']];
  const PURPOSES = [['DATA', 'Data / office'], ['POS', 'POS / payments'], ['VOICE', 'Voice'], ['CCTV', 'CCTV / security'], ['MGMT', 'Management'], ['SERVER', 'Servers'], ['GUEST', 'Guest Wi-Fi'], ['IOT', 'IoT / building'], ['WAN', 'WAN / transit'], ['OTHER', 'Other']];
  const ASSIGN = [['STATIC', 'Static'], ['RESERVATION', 'DHCP reservation'], ['RESERVED', 'Reserved (not in use)']];
  const DHCP = [['NONE', 'No DHCP'], ['ROUTER', 'Router'], ['FIREWALL', 'Firewall'], ['SERVER', 'Server'], ['OTHER', 'Other']];
  const SOURCES = [['MAINS', 'Mains'], ['GENERATOR', 'Generator'], ['MAINS_GEN', 'Mains + generator'], ['UPS', 'Another UPS']];
  const lbl = (arr, k) => (arr.find(x => x[0] === k) || [k, k || '—'])[1];
  const byCodeName = (arr, v) => { const t = lc(v); const x = arr.find(a => lc(a[0]) === t || lc(a[1]) === t); return x ? x[0] : ''; };

  /* ---------------------------------------------------------------- IPv4 helpers (RFC 791 / RFC 4632 CIDR) */
  const ip2n = s => { const m = /^\s*(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\s*$/.exec(String(s == null ? '' : s)); if (!m) return null; const p = m.slice(1).map(Number); if (p.some(x => x > 255)) return null; return p[0] * 16777216 + p[1] * 65536 + p[2] * 256 + p[3]; };
  const n2ip = n => [Math.floor(n / 16777216) % 256, Math.floor(n / 65536) % 256, Math.floor(n / 256) % 256, n % 256].join('.');
  function cidr(s) {
    const m = /^\s*([\d.]+)\s*\/\s*(\d{1,2})\s*$/.exec(String(s == null ? '' : s)); if (!m) return null;
    const base = ip2n(m[1]), p = +m[2]; if (base == null || p < 8 || p > 30) return null;
    const size = 2 ** (32 - p), net = base - base % size;
    return { net, prefix: p, size, first: net, last: net + size - 1, hosts: size - 2, text: n2ip(net) + '/' + p, exact: net === base, mask: n2ip(2 ** 32 - size) };
  }
  const inNet = (n, c) => n != null && c && n >= c.first && n <= c.last;
  const PRIVATE = [['10.0.0.0', '10.255.255.255'], ['172.16.0.0', '172.31.255.255'], ['192.168.0.0', '192.168.255.255']].map(([a, b]) => [ip2n(a), ip2n(b)]);
  const isPrivate = n => PRIVATE.some(([a, b]) => n >= a && n <= b);
  const normMac = s => { const h = String(s || '').replace(/[^0-9a-f]/gi, '').toUpperCase(); return h.length === 12 ? h.match(/../g).join(':') : null; };
  const hostOk = s => !s || /^(?=.{1,253}$)([A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?)(\.[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/.test(s);

  /* ---------------------------------------------------------------- data upgrade, permissions, module */
  const baseMigrate = migrateAll;
  migrateAll = function (d) {
    d = baseMigrate(d);
    ['vlans', 'ipAddresses', 'upsUnits', 'elvDiagrams'].forEach(k => { if (!Array.isArray(d[k])) d[k] = []; });
    X.ensurePermission(d, 'NETWORK_VIEW', 'See the network and power register (IP plan, VLANs, UPS)', 'Network');
    X.ensurePermission(d, 'NETWORK_MANAGE', 'Manage the network and power register', 'Network');
    d.settings.seeds = d.settings.seeds || {};
    if (!d.settings.seeds.net1) {
      ['IT_ADMIN', 'IT_USER', 'SYS_ADMIN'].forEach(r => X.grantPermission(d, r, 'NETWORK_VIEW'));
      ['IT_ADMIN', 'SYS_ADMIN'].forEach(r => X.grantPermission(d, r, 'NETWORK_MANAGE'));
      d.settings.seeds.net1 = today();
    }
    return d;
  };
  // ELV Systems (extra-low voltage): data network and power protection, each with its own menu
  const ELV = 'ELV Systems', PERM = ['NETWORK_VIEW', 'NETWORK_MANAGE'];
  if (!NAV_ORDER.includes(ELV)) NAV_ORDER.splice(NAV_ORDER.indexOf('Asset management') + 1, 0, ELV);
  MODULES.push(
    { k: 'elv-net', l: 'Network', i: 'server', p: PERM, g: ELV },
    { k: 'elv-power', l: 'Power & UPS', i: 'plug', p: PERM, g: ELV },
    { k: 'network', l: 'Network & Power', i: 'server', p: PERM, g: ELV, nav: false }); // old links
  sortModules();
  const NET_TABS = [['overview', 'Overview'], ['vlans', 'VLANs & subnets'], ['ips', 'IP addresses'], ['ndiagrams', 'Network diagrams'], ['checks', 'Health check'], ['nstandards', 'Standards']];
  const PWR_TABS = [['povw', 'Overview'], ['ups', 'UPS units'], ['diagram', 'Power diagram (automatic)'], ['pdiagrams', 'Power diagrams (designer)'], ['pchecks', 'Health check'], ['pstandards', 'Standards']];
  /** Opens a tab in the right menu (Network or Power & UPS). */
  window.netGo = (t, p) => go(PWR_TABS.some(x => x[0] === t) ? 'elv-power' : 'elv-net', Object.assign({ t }, p || {}));

  const vlansOf = loc => list('vlans').filter(v => v.status !== 'RETIRED' && (!loc || v.locationId === loc));
  const ipsOf = loc => list('ipAddresses').filter(x => !loc || x.locationId === loc);
  const upsOf = loc => list('upsUnits').filter(u => u.status !== 'RETIRED' && (!loc || u.locationId === loc));
  const scoped = arr => filterRecordsByScope(arr, r => r.locationId);
  const vlanName = v => v ? `VLAN ${v.vlanId} – ${v.name}` : '—';
  const assetTag = id => { const a = id && Q.get('items', id); return a ? a.tag : ''; };

  /* ---------------------------------------------------------------- UPS calculations */
  const upsW = u => num(u.capacityW) || Math.round(num(u.capacityVA) * 0.8);
  function upsLoad(u, seen) {
    seen = seen || new Set(); if (seen.has(u.id)) return 0; seen.add(u.id);
    const own = (u.loads || []).reduce((n, l) => n + num(l.watts), 0);
    const kids = list('upsUnits').filter(c => c.status !== 'RETIRED' && c.source === 'UPS' && c.parentUpsId === u.id).reduce((n, c) => n + upsLoad(c, seen), 0);
    return own + kids;
  }
  const upsPct = u => upsW(u) ? Math.round(upsLoad(u) / upsW(u) * 100) : 0;
  const upsLevel = u => { const p = upsPct(u); return p > 100 ? 'OVER' : p >= 80 ? 'HIGH' : 'OK'; };
  const runtimeEst = u => { const full = num(u.runtimeFullMin), load = upsLoad(u), cap = upsW(u); if (!full || !load || !cap) return null; return Math.round(full * Math.pow(cap / load, 1.3)); };
  const addYears = (d, y) => { const t = new Date(String(d).slice(0, 10) + 'T00:00:00'); if (isNaN(t)) return ''; t.setMonth(t.getMonth() + Math.round(num(y) * 12)); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`; }; // local date
  const batteryDue = u => u.batteryDate ? addYears(u.batteryDate, num(u.batteryLifeYears) || 4) : '';
  const batteryState = u => { const d = batteryDue(u); if (!d) return ['NONE', 'Battery date not recorded', '']; if (d < today()) return ['OVERDUE', 'Replace now (due ' + fd(d) + ')', 'red']; if (d <= addDays(today(), 90)) return ['DUE', 'Replace by ' + fd(d), 'amber']; return ['OK', 'Good until ' + fd(d), 'green']; };
  const levelBadge = u => { const l = upsLevel(u), p = upsPct(u); return badge(p + '% load', l === 'OVER' ? 'red' : l === 'HIGH' ? 'amber' : 'green'); };
  const bar = (pct, tone) => `<div role="img" aria-label="${pct}%" style="background:var(--line);border-radius:4px;height:8px;overflow:hidden;margin:3px 0"><div style="height:100%;width:${Math.min(100, pct)}%;background:${tone}"></div></div>`;
  const loadName = (l, loc) => { if (l.kind === 'IP') { const r = list('ipAddresses').find(x => x.id === l.refId); return r ? (r.hostname || lbl(ROLES, r.role)) + ' (' + r.ip + ')' : l.name || 'Removed device'; } if (l.kind === 'ASSET') { const a = Q.get('items', l.refId); return a ? a.tag + ' ' + a.name : l.name || 'Removed asset'; } return l.name || 'Device'; };

  /* ---------------------------------------------------------------- actions (same checks for the screens and Excel import) */
  const need = () => { if (!can()) throw new Error('Only network administrators can change the network register.'); };
  const finish = (col, rec, isNew, action, text) => { if (isNew) list(col).push(stamp(rec, true)); else stamp(rec); AuditService.log(action, col, rec.id, text, rec.locationId); return rec; };
  defAction('net.vlan.save', p => ['POST', '/api/v1/network/vlans'], p => {
    need();
    const locationId = p.locationId; if (!locationId || !byId('locations', locationId)) throw new Error('Choose the location.');
    const vid = Number(p.vlanId); if (!Number.isInteger(vid) || vid < 1 || vid > 4094) throw new Error('VLAN ID must be a whole number from 1 to 4094 (IEEE 802.1Q).');
    if (!String(p.name || '').trim()) throw new Error('Enter the VLAN name.');
    const c = cidr(p.subnet); if (!c) throw new Error('Enter the subnet as network/prefix, e.g. 192.168.10.0/24 (prefix 8–30).');
    const others = vlansOf(locationId).filter(v => v.id !== p.id);
    const dup = others.find(v => Number(v.vlanId) === vid); if (dup) throw new Error(`VLAN ${vid} already exists at ${nm('locations', locationId)} (${dup.name}).`);
    const ov = others.find(v => { const o = cidr(v.subnet); return o && c.first <= o.last && o.first <= c.last; }); if (ov) throw new Error(`Subnet ${c.text} overlaps ${ov.subnet} (VLAN ${ov.vlanId} ${ov.name}) at the same location.`);
    const inside = (v, what) => { if (!v) return ''; const n = ip2n(v); if (n == null) throw new Error(what + ' is not a valid IPv4 address.'); if (!inNet(n, c) || n === c.first || n === c.last) throw new Error(what + ' ' + v + ' must be a host address inside ' + c.text + '.'); return n2ip(n); };
    const gateway = inside(p.gateway, 'Gateway'), ds = inside(p.dhcpStart, 'DHCP start'), de = inside(p.dhcpEnd, 'DHCP end');
    if ((ds && !de) || (!ds && de)) throw new Error('Enter both the first and the last DHCP address, or neither.');
    if (ds && ip2n(ds) > ip2n(de)) throw new Error('The DHCP start must come before the DHCP end.');
    if (gateway && ds && ip2n(gateway) >= ip2n(ds) && ip2n(gateway) <= ip2n(de)) throw new Error('The gateway must not be inside the DHCP pool.');
    const f = { locationId, vlanId: vid, name: String(p.name).trim(), purpose: p.purpose || 'DATA', subnet: c.text, gateway, dhcp: p.dhcp || 'NONE', dhcpStart: ds, dhcpEnd: de, dns: String(p.dns || '').trim(), notes: String(p.notes || '').trim(), status: 'ACTIVE' };
    const rec = p.id ? list('vlans').find(v => v.id === p.id) : null;
    if (p.id && !rec) throw new Error('VLAN not found.');
    if (rec) Object.assign(rec, f); return finish('vlans', rec || Object.assign({ id: uid('VLN') }, f), !rec, rec ? 'NET_VLAN_UPDATED' : 'NET_VLAN_CREATED', `VLAN ${vid} ${f.name} ${f.subnet}`);
  }, false);
  defAction('net.ip.save', p => ['POST', '/api/v1/network/ips'], p => {
    need();
    const locationId = p.locationId; if (!locationId || !byId('locations', locationId)) throw new Error('Choose the location.');
    const n = ip2n(p.ip); if (n == null) throw new Error('Enter a valid IPv4 address, e.g. 192.168.10.25.');
    let v = p.vlanRef ? list('vlans').find(x => x.id === p.vlanRef) : null;
    if (p.vlanRef && (!v || v.locationId !== locationId)) throw new Error('The VLAN belongs to another location.');
    if (!v) v = vlansOf(locationId).find(x => inNet(n, cidr(x.subnet))) || null; // address inside a known subnet: link it
    if (v) {
      const c = cidr(v.subnet);
      if (!inNet(n, c)) throw new Error(`${n2ip(n)} is not inside VLAN ${v.vlanId} (${v.subnet}).`);
      if (n === c.first || n === c.last) throw new Error(`${n2ip(n)} is the ${n === c.first ? 'network' : 'broadcast'} address of ${v.subnet} – choose a host address.`);
      if (p.assignment !== 'RESERVATION' && v.dhcpStart && n >= ip2n(v.dhcpStart) && n <= ip2n(v.dhcpEnd)) throw new Error(`${n2ip(n)} is inside the DHCP pool ${v.dhcpStart} – ${v.dhcpEnd}. Use an address outside the pool, or record it as a DHCP reservation.`);
    }
    const ip = n2ip(n);
    const dup = ipsOf(locationId).find(x => x.id !== p.id && x.ip === ip); if (dup) throw new Error(`${ip} is already used by ${dup.hostname || lbl(ROLES, dup.role)} at ${nm('locations', locationId)}.`);
    let mac = ''; if (String(p.mac || '').trim()) { mac = normMac(p.mac); if (!mac) throw new Error('MAC address must have 12 hexadecimal digits, e.g. 00:1A:2B:3C:4D:5E.'); const dm = list('ipAddresses').find(x => x.id !== p.id && x.mac === mac); if (dm) throw new Error(`MAC ${mac} is already recorded for ${dm.ip} (${dm.hostname || ''}).`); }
    const hostname = String(p.hostname || '').trim(); if (!hostOk(hostname)) throw new Error('Host name may contain letters, digits and hyphens (RFC 1123), e.g. kol-pos-01.');
    if (p.assetId && !Q.get('items', p.assetId)) throw new Error('Asset not found.');
    const f = { locationId, ip, ipNum: n, vlanRef: v ? v.id : '', hostname, mac, role: p.role || 'OTHER', assetId: p.assetId || '', assignment: p.assignment || 'STATIC', switchPort: String(p.switchPort || '').trim(), notes: String(p.notes || '').trim() };
    const rec = p.id ? list('ipAddresses').find(x => x.id === p.id) : null;
    if (p.id && !rec) throw new Error('Address not found.');
    if (rec) Object.assign(rec, f); return finish('ipAddresses', rec || Object.assign({ id: uid('IPA') }, f), !rec, rec ? 'NET_IP_UPDATED' : 'NET_IP_CREATED', `${ip} ${hostname}`.trim());
  }, false);
  defAction('net.ups.save', p => ['POST', '/api/v1/network/ups'], p => {
    need();
    const locationId = p.locationId; if (!locationId || !byId('locations', locationId)) throw new Error('Choose the location.');
    if (!String(p.name || '').trim()) throw new Error('Enter the UPS name, e.g. UPS-KOL-01 server rack.');
    const va = num(p.capacityVA), w = num(p.capacityW); if (va <= 0) throw new Error('Enter the UPS capacity in VA.'); if (w && w > va) throw new Error('Watts cannot be higher than VA.');
    const source = p.source || 'MAINS';
    if (source === 'UPS') { const par = list('upsUnits').find(u => u.id === p.parentUpsId); if (!par || par.locationId !== locationId || par.id === p.id) throw new Error('Choose the UPS that feeds this one (same location).'); let x = par, guard = 0; while (x && x.source === 'UPS' && guard++ < 20) { if (x.parentUpsId === p.id) throw new Error('This would make a loop of UPS units.'); x = list('upsUnits').find(u => u.id === x.parentUpsId); } }
    if (p.mgmtIp && ip2n(p.mgmtIp) == null) throw new Error('Management IP is not a valid IPv4 address.');
    const loads = (p.loads || []).map(l => ({ id: l.id || uid('PL'), kind: ['IP', 'ASSET'].includes(l.kind) ? l.kind : 'OTHER', refId: l.refId || '', name: String(l.name || '').trim(), watts: num(l.watts), outlet: String(l.outlet || '').trim() })).filter(l => l.refId || l.name);
    if (loads.some(l => l.watts < 0 || l.watts > 20000)) throw new Error('Device watts must be between 0 and 20000.');
    const f = { locationId, name: String(p.name).trim(), assetId: p.assetId || '', brand: String(p.brand || '').trim(), model: String(p.model || '').trim(), capacityVA: va, capacityW: w || '', source, parentUpsId: source === 'UPS' ? p.parentUpsId : '', mgmtIp: p.mgmtIp ? n2ip(ip2n(p.mgmtIp)) : '', batteryDate: excelDate(p.batteryDate) || p.batteryDate || '', batteryLifeYears: num(p.batteryLifeYears) || 4, lastTestDate: p.lastTestDate || '', runtimeFullMin: num(p.runtimeFullMin) || '', loads, notes: String(p.notes || '').trim(), status: 'ACTIVE' };
    const rec = p.id ? list('upsUnits').find(u => u.id === p.id) : null;
    if (p.id && !rec) throw new Error('UPS not found.');
    if (rec) Object.assign(rec, f); return finish('upsUnits', rec || Object.assign({ id: uid('UPS') }, f), !rec, rec ? 'NET_UPS_UPDATED' : 'NET_UPS_CREATED', `${f.name} ${va} VA, ${loads.length} device(s)`);
  }, false);
  function doSave(action, payload, msg) {
    execLocal(action, payload); saveDB(); toast(msg); render();
  }
  window.netRetire = function (col, id) {
    if (!can()) return; const r = list(col).find(x => x.id === id); if (!r) return;
    if (col === 'vlans' && list('ipAddresses').some(x => x.vlanRef === id)) { toast('Move or remove the addresses of this VLAN first.', 'warn'); return; }
    confirmDlg(col === 'ipAddresses' ? `Free the address ${r.ip}? The record is removed (the change history keeps it).` : `Retire ${col === 'vlans' ? 'VLAN ' + r.vlanId + ' ' + r.name : r.name}? It stays in the history.`, () => {
      if (col === 'ipAddresses') { DB.ipAddresses = list('ipAddresses').filter(x => x.id !== id); list('upsUnits').forEach(u => { if ((u.loads || []).some(l => l.kind === 'IP' && l.refId === id)) { u.loads.forEach(l => { if (l.kind === 'IP' && l.refId === id) { l.kind = 'OTHER'; l.name = (r.hostname || r.ip); l.refId = ''; } }); stamp(u); } }); }
      else { r.status = 'RETIRED'; stamp(r); }
      AuditService.log(col === 'ipAddresses' ? 'NET_IP_RELEASED' : 'NET_RETIRED', col, id, r.ip || r.name, r.locationId); saveDB(); toast('Done.'); render();
    }, { danger: 1, yes: col === 'ipAddresses' ? 'Free the address' : 'Retire' });
  };
  /** Next free host address of a VLAN (outside the DHCP pool, not the gateway). */
  function nextFree(v) {
    const c = cidr(v.subnet); if (!c) return '';
    const used = new Set(ipsOf(v.locationId).map(x => x.ipNum != null ? x.ipNum : ip2n(x.ip)));
    if (v.gateway) used.add(ip2n(v.gateway));
    const ds = ip2n(v.dhcpStart), de = ip2n(v.dhcpEnd);
    for (let n = c.first + 1; n < c.last; n++) { if (used.has(n) || (ds != null && n >= ds && n <= de)) continue; return n2ip(n); }
    return '';
  }
  function usage(v) {
    const c = cidr(v.subnet); if (!c) return { used: 0, hosts: 0, pct: 0 };
    const used = ipsOf(v.locationId).filter(x => inNet(x.ipNum != null ? x.ipNum : ip2n(x.ip), c)).length + (v.gateway ? 1 : 0);
    const pool = v.dhcpStart ? ip2n(v.dhcpEnd) - ip2n(v.dhcpStart) + 1 : 0;
    return { used, pool, hosts: c.hosts, pct: Math.round((used + pool) / c.hosts * 100) };
  }

  /* ---------------------------------------------------------------- health check */
  function issues(locs) {
    const out = [], add = (sev, area, text, loc, go) => out.push({ sev, area, text, loc, go });
    const vl = scoped(vlansOf()), ips = scoped(ipsOf()), ups = scoped(upsOf());
    const inLoc = r => !locs || locs.includes(r.locationId);
    vl.filter(inLoc).forEach(v => {
      const c = cidr(v.subnet);
      if (Number(v.vlanId) === 1 && !['MGMT', 'OTHER'].includes(v.purpose)) add('warn', 'VLAN', `VLAN 1 (default VLAN) carries ${lbl(PURPOSES, v.purpose)} – use a dedicated VLAN ID (IEEE 802.1Q / CIS hardening).`, v.locationId, ['vlans']);
      if (num(v.vlanId) >= 1002 && num(v.vlanId) <= 1005) add('warn', 'VLAN', `VLAN ${v.vlanId} is reserved on many switches (1002–1005).`, v.locationId, ['vlans']);
      if (c && !isPrivate(c.first)) add('warn', 'Addressing', `${v.subnet} (VLAN ${v.vlanId}) is not a private range (RFC 1918: 10/8, 172.16/12, 192.168/16).`, v.locationId, ['vlans']);
      const u = usage(v); if (u.pct >= 90) add(u.pct >= 100 ? 'error' : 'warn', 'Addressing', `VLAN ${v.vlanId} ${v.name} ${v.subnet} is ${u.pct}% used – plan a larger subnet.`, v.locationId, ['vlans']);
      vl.filter(o => o.id < v.id && o.locationId !== v.locationId).forEach(o => { const d = cidr(o.subnet); if (c && d && c.first <= d.last && d.first <= c.last) add('warn', 'Addressing', `${v.subnet} at ${nm('locations', v.locationId)} overlaps ${o.subnet} at ${nm('locations', o.locationId)} – overlapping site subnets break routing over the WAN / VPN.`, v.locationId, ['vlans']); });
    });
    const locsWith = new Set(vl.map(v => v.locationId));
    locsWith.forEach(l => { if (locs && !locs.includes(l)) return; const ps = new Set(vlansOf(l).map(v => v.purpose)); if (ps.has('GUEST') === false && ps.size && vlansOf(l).length < 2) add('info', 'Segregation', `${nm('locations', l)} has a single VLAN – separate POS, CCTV and guest traffic (ISO/IEC 27001 A.8.22, PCI DSS).`, l, ['vlans']); });
    const byIp = new Map(), byMac = new Map();
    ips.filter(inLoc).forEach(x => {
      const k = x.locationId + '|' + x.ip; if (byIp.has(k)) add('error', 'IP plan', `${x.ip} is recorded twice at ${nm('locations', x.locationId)}.`, x.locationId, ['ips']); byIp.set(k, x);
      if (x.mac) { if (byMac.has(x.mac)) add('error', 'IP plan', `MAC ${x.mac} is recorded for ${byMac.get(x.mac).ip} and ${x.ip}.`, x.locationId, ['ips']); byMac.set(x.mac, x); }
      const v = list('vlans').find(y => y.id === x.vlanRef);
      if (!v) add('info', 'IP plan', `${x.ip} ${x.hostname || ''} is not in any recorded VLAN / subnet.`, x.locationId, ['ips']);
      else if (v.status === 'RETIRED') add('warn', 'IP plan', `${x.ip} still points to retired VLAN ${v.vlanId}.`, x.locationId, ['ips']);
      const a = x.assetId && Q.get('items', x.assetId);
      if (a && isFinalStage(a)) add('warn', 'IP plan', `${x.ip} is linked to ${a.tag}, which is disposed / retired – free the address.`, x.locationId, ['ips']);
      if (a && a.locationId && a.locationId !== x.locationId) add('info', 'IP plan', `${x.ip} is at ${nm('locations', x.locationId)} but asset ${a.tag} is registered at ${nm('locations', a.locationId)}.`, x.locationId, ['ips']);
    });
    ups.filter(inLoc).forEach(u => {
      const p = upsPct(u);
      if (p > 100) add('error', 'Power', `${u.name} is overloaded: ${upsLoad(u)} W on ${upsW(u)} W (${p}%). Move devices to another UPS.`, u.locationId, ['ups']);
      else if (p >= 80) add('warn', 'Power', `${u.name} is at ${p}% load – keep UPS load at or below 80% for runtime and battery life.`, u.locationId, ['ups']);
      const b = batteryState(u); if (b[0] === 'OVERDUE') add('error', 'Power', `${u.name}: battery replacement overdue (installed ${fd(u.batteryDate)}).`, u.locationId, ['ups']); else if (b[0] === 'DUE') add('warn', 'Power', `${u.name}: ${b[1]}.`, u.locationId, ['ups']); else if (b[0] === 'NONE') add('info', 'Power', `${u.name}: record the battery installation date.`, u.locationId, ['ups']);
      if (!(u.loads || []).length && !list('upsUnits').some(c => c.parentUpsId === u.id)) add('info', 'Power', `${u.name} has no connected devices recorded.`, u.locationId, ['ups']);
      if (u.lastTestDate && u.lastTestDate < addDays(today(), -365)) add('warn', 'Power', `${u.name}: last self-test / runtime test was ${fd(u.lastTestDate)} – test at least once a year.`, u.locationId, ['ups']);
    });
    // core devices without UPS protection
    const powered = new Set(ups.flatMap(u => (u.loads || []).filter(l => l.kind === 'IP').map(l => l.refId)));
    ips.filter(inLoc).filter(x => ['ROUTER', 'FIREWALL', 'SWITCH', 'SERVER', 'NVR', 'NAS'].includes(x.role) && !powered.has(x.id)).forEach(x => add('warn', 'Power', `${lbl(ROLES, x.role)} ${x.hostname || x.ip} is not on a UPS.`, x.locationId, ['ups']));
    const rank = { error: 0, warn: 1, info: 2 };
    return out.sort((a, b) => rank[a.sev] - rank[b.sev]);
  }
  const sevBadge = s => badge({ error: 'Problem', warn: 'Warning', info: 'Advice' }[s], { error: 'red', warn: 'amber', info: '' }[s]);

  /* ---------------------------------------------------------------- the screen */
  const D = () => window.ELV_DESIGN || { listTab: () => '<div class="empty">The diagram designer is not loaded.</div>', standardsTab: () => '' };
  const tabsHtml = (tabs, t) => `<div class="tabs" role="tablist">${tabs.map(([k, l]) => `<button class="tab" role="tab" aria-selected="${k === t}" onclick="netGo('${k}',{loc:'${esc(ROUTE.p.loc || '')}'})">${l}</button>`).join('')}</div>`;
  VIEWS['elv-net'] = function () {
    const t = NET_TABS.some(x => x[0] === ROUTE.p.t) ? ROUTE.p.t : 'overview';
    if (t === 'ndiagrams' && ROUTE.p.d) return D().editor(ROUTE.p.d);
    const acts = can() ? `<button class="btn pri" onclick="netVlanEdit()">${ic('plus')}VLAN</button><button class="btn pri" onclick="netIpEdit()">${ic('plus')}IP address</button>` : '';
    const head = pageHead('Network', 'IP address plan, VLANs and subnets, network diagrams and the standards they follow – one register per location.', acts + `<button class="btn" onclick="netExcel()">${ic('download')}Excel</button>`) + tabsHtml(NET_TABS, t);
    return head + ({ overview: overviewTab, vlans: vlansTab, ips: ipsTab, ndiagrams: () => D().listTab('NETWORK'), checks: () => checksTab('NET'), nstandards: () => D().standardsTab('NETWORK') }[t])();
  };
  VIEWS['elv-power'] = function () {
    const t = PWR_TABS.some(x => x[0] === ROUTE.p.t) ? ROUTE.p.t : 'povw';
    if (t === 'pdiagrams' && ROUTE.p.d) return D().editor(ROUTE.p.d);
    const acts = can() ? `<button class="btn pri" onclick="netUpsEdit()">${ic('plus')}UPS</button>` : '';
    const head = pageHead('Power & UPS', 'UPS units, what feeds them and the devices they protect – load, runtime, batteries, power diagrams and the standards they follow.', acts + `<button class="btn" onclick="netExcel()">${ic('download')}Excel</button>`) + tabsHtml(PWR_TABS, t);
    return head + ({ povw: powerOverviewTab, ups: upsTab, diagram: diagramTab, pdiagrams: () => D().listTab('POWER'), pchecks: () => checksTab('PWR'), pstandards: () => D().standardsTab('POWER') }[t])();
  };
  VIEWS.network = function () { setTimeout(() => netGo(ROUTE.p.t || 'overview', ROUTE.p), 0); return ''; }; // links saved before the menus were split
  function powerOverviewTab() {
    const ups = scoped(upsOf()), iss = issues().filter(i => i.area === 'Power');
    const due = ups.filter(u => ['OVERDUE', 'DUE'].includes(batteryState(u)[0])).length, over = ups.filter(u => upsLevel(u) !== 'OK').length;
    const err = iss.filter(i => i.sev === 'error').length, warn = iss.filter(i => i.sev === 'warn').length;
    const totalW = ups.reduce((n, u) => n + (u.source === 'UPS' ? 0 : upsLoad(u)), 0), capW = ups.reduce((n, u) => n + (u.source === 'UPS' ? 0 : upsW(u)), 0);
    const locs = [...new Set(ups.map(u => u.locationId))].sort((a, b) => nm('locations', a).localeCompare(nm('locations', b)));
    return `<div class="cards">${card(ups.length, 'UPS units', '', totalW + ' W of ' + capW + ' W protected', "netGo('ups',{})")}${card(over, 'UPS at 80 % load or more', over ? 'warn' : '', '', "netGo('ups',{})")}${card(due, 'Batteries due / overdue', due ? 'warn' : '', '', "netGo('ups',{})")}${card(err, 'Power problems', err ? 'bad' : 'good', warn + ' warnings', "netGo('pchecks',{})")}</div>
      <div class="panel"><h3>By location</h3>${table([{ h: 'Location', f: l => `<b>${esc(nm('locations', l))}</b>` }, { h: 'UPS', f: l => ups.filter(u => u.locationId === l).map(u => esc(u.name) + ' ' + levelBadge(u)).join('<br>') }, { h: 'Batteries', f: l => ups.filter(u => u.locationId === l).map(u => badge(batteryState(u)[1], batteryState(u)[2])).join('<br>') }, { h: '', f: l => `<button class="btn sm" onclick="stop(event);netGo('diagram',{loc:'${l}'})">Power diagram</button>` }], locs, { empty: can() ? 'No UPS recorded yet – click + UPS.' : 'No UPS recorded yet.' })}</div>`;
  }
  function overviewTab() {
    const vl = scoped(vlansOf()), ips = scoped(ipsOf()), ups = scoped(upsOf()), iss = issues();
    const err = iss.filter(i => i.sev === 'error').length, warn = iss.filter(i => i.sev === 'warn').length;
    const due = ups.filter(u => ['OVERDUE', 'DUE'].includes(batteryState(u)[0])).length, over = ups.filter(u => upsLevel(u) !== 'OK').length;
    const locs = [...new Set([...vl, ...ips, ...ups].map(r => r.locationId))].sort((a, b) => nm('locations', a).localeCompare(nm('locations', b)));
    const totalW = ups.reduce((n, u) => n + (u.source === 'UPS' ? 0 : upsLoad(u)), 0);
    return `<div class="cards">${card(vl.length, 'VLANs / subnets', '', '', "netGo('vlans',{})")}${card(ips.length, 'IP addresses recorded', '', ips.filter(x => x.assignment === 'STATIC').length + ' static', "netGo('ips',{})")}${card(err, 'Network problems', err ? 'bad' : 'good', warn + ' warnings', "netGo('checks',{})")}${card(scoped(list('elvDiagrams')).filter(d => d.kind === 'NETWORK' && d.status !== 'RETIRED').length, 'Network diagrams', '', '', "netGo('ndiagrams',{})")}</div>
      <div class="panel"><h3>By location</h3>${table([{ h: 'Location', f: l => `<b>${esc(nm('locations', l))}</b>` }, { h: 'VLANs', num: 1, f: l => vl.filter(v => v.locationId === l).length }, { h: 'IP addresses', num: 1, f: l => ips.filter(x => x.locationId === l).length }, { h: 'Checks', f: l => { const x = iss.filter(i => i.loc === l); const e = x.filter(i => i.sev === 'error').length, w = x.filter(i => i.sev === 'warn').length; return e ? badge(e + ' problem' + (e > 1 ? 's' : ''), 'red') : w ? badge(w + ' warning' + (w > 1 ? 's' : ''), 'amber') : badge('OK', 'green'); } }, { h: '', f: l => `<button class="btn sm" onclick="stop(event);netGo('ndiagrams',{loc:'${l}'})">Diagrams</button>` }], locs, { empty: can() ? 'Nothing recorded yet – start with the VLANs of a location (+ VLAN), then its IP addresses. Excel import is in Administration › Excel Import.' : 'Nothing recorded yet.' })}</div>
      <div class="panel"><h3>Address usage</h3>${usageTable(vl)}</div>`;
  }
  const usageTable = vl => table([{ h: 'Location', f: v => esc(nm('locations', v.locationId)) }, { h: 'VLAN', f: v => `<b>${esc(v.vlanId)}</b> ${esc(v.name)}` }, { h: 'Subnet', f: v => `<span class="mono">${esc(v.subnet)}</span>` }, { h: 'Used', f: v => { const u = usage(v); return bar(u.pct, u.pct >= 90 ? 'var(--red)' : u.pct >= 75 ? 'var(--amber)' : 'var(--green)') + `<div class="small">${u.used} recorded${u.pool ? ' + ' + u.pool + ' DHCP pool' : ''} of ${u.hosts} (${u.pct}%)</div>`; } }, { h: 'Next free', f: v => `<span class="mono">${esc(nextFree(v) || 'none')}</span>` }], vl.slice().sort((a, b) => nm('locations', a.locationId).localeCompare(nm('locations', b.locationId)) || a.vlanId - b.vlanId), { noTools: vl.length < 8, empty: 'No VLANs yet.' });
  function vlansTab() {
    const vl = scoped(vlansOf()).sort((a, b) => nm('locations', a.locationId).localeCompare(nm('locations', b.locationId)) || a.vlanId - b.vlanId);
    return `<div class="panel">${table([{ h: 'Location', f: v => esc(nm('locations', v.locationId)) }, { h: 'VLAN ID', num: 1, f: v => `<b>${esc(v.vlanId)}</b>` }, { h: 'Name / purpose', f: v => esc(v.name) + `<div class="small muted">${esc(lbl(PURPOSES, v.purpose))}</div>` }, { h: 'Subnet', f: v => { const c = cidr(v.subnet); return `<span class="mono">${esc(v.subnet)}</span><div class="small muted">mask ${c ? c.mask : ''} · ${c ? c.hosts : 0} hosts</div>`; } }, { h: 'Gateway', f: v => `<span class="mono">${esc(v.gateway || '—')}</span>` }, { h: 'DHCP', f: v => v.dhcpStart ? `${esc(lbl(DHCP, v.dhcp))}<div class="small mono">${esc(v.dhcpStart)} – ${esc(v.dhcpEnd)}</div>` : '<span class="muted">none</span>' }, { h: 'Used', f: v => { const u = usage(v); return bar(u.pct, u.pct >= 90 ? 'var(--red)' : u.pct >= 75 ? 'var(--amber)' : 'var(--green)') + `<div class="small">${u.pct}% · next <span class="mono">${esc(nextFree(v) || '—')}</span></div>`; } }, { h: '', f: v => can() ? `<button class="btn sm" onclick="stop(event);netIpEdit(null,'${v.id}')">Add IP</button> <button class="btn sm" onclick="stop(event);netRetire('vlans','${v.id}')">Retire</button>` : '' }], vl, { onRow: v => can() ? `netVlanEdit('${v.id}')` : '', empty: 'No VLANs recorded.' })}</div>`;
  }
  function ipsTab() {
    const vf = ROUTE.p.v || '', rows = scoped(ipsOf()).filter(x => !vf || x.vlanRef === vf).sort((a, b) => nm('locations', a.locationId).localeCompare(nm('locations', b.locationId)) || num(a.ipNum) - num(b.ipNum));
    const powered = new Map(); scoped(upsOf()).forEach(u => (u.loads || []).forEach(l => { if (l.kind === 'IP') powered.set(l.refId, u); }));
    const vsel = `<select class="inp" style="max-width:320px" aria-label="VLAN" onchange="netGo('ips',{v:this.value})"><option value="">All VLANs</option>${scoped(vlansOf()).map(v => `<option value="${v.id}" ${v.id === vf ? 'selected' : ''}>${esc(nm('locations', v.locationId))} · ${esc(vlanName(v))}</option>`).join('')}</select>`;
    return `<div class="panel"><div class="pb" style="padding-bottom:0">${vsel}</div>${table([{ h: 'IP address', f: x => `<b class="mono">${esc(x.ip)}</b>` }, { h: 'Host / role', f: x => esc(x.hostname || '—') + `<div class="small muted">${esc(lbl(ROLES, x.role))}</div>` }, { h: 'Location / VLAN', f: x => esc(nm('locations', x.locationId)) + `<div class="small muted">${esc(vlanName(list('vlans').find(v => v.id === x.vlanRef)))}</div>` }, { h: 'MAC', f: x => `<span class="mono small">${esc(x.mac || '—')}</span>` }, { h: 'Asset', f: x => x.assetId ? `<a href="#" onclick="event.preventDefault();event.stopPropagation();go('as-asset',{id:'${x.assetId}'})">${esc(assetTag(x.assetId))}</a>` : '<span class="muted">—</span>' }, { h: 'Type', f: x => badge(lbl(ASSIGN, x.assignment), x.assignment === 'RESERVED' ? '' : 'green') }, { h: 'Switch port', f: x => esc(x.switchPort || '—') }, { h: 'Power', f: x => powered.has(x.id) ? esc(powered.get(x.id).name) : '<span class="muted">no UPS</span>' }, { h: '', f: x => can() ? `<button class="btn sm" onclick="stop(event);netRetire('ipAddresses','${x.id}')">Free</button>` : '' }], rows, { onRow: x => can() ? `netIpEdit('${x.id}')` : '', empty: 'No IP addresses recorded.' })}</div>`;
  }
  function upsTab() {
    const ups = scoped(upsOf()).sort((a, b) => nm('locations', a.locationId).localeCompare(nm('locations', b.locationId)) || a.name.localeCompare(b.name));
    if (!ups.length) return `<div class="empty">No UPS units recorded.${can() ? ' Click + UPS to add one.' : ''}</div>`;
    return `<div class="grid2">${ups.map(u => { const p = upsPct(u), b = batteryState(u), rt = runtimeEst(u), lvl = upsLevel(u); return `<div class="panel"><h3 style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap"><span>${esc(u.name)}</span>${levelBadge(u)}</h3><div class="pb">
      <div class="small muted">${esc(nm('locations', u.locationId))} · ${esc([u.brand, u.model].filter(Boolean).join(' ') || 'model not recorded')} · ${num(u.capacityVA)} VA / ${upsW(u)} W · input: ${esc(u.source === 'UPS' ? 'from ' + ((list('upsUnits').find(x => x.id === u.parentUpsId) || {}).name || 'UPS') : lbl(SOURCES, u.source))}${u.mgmtIp ? ' · mgmt ' + esc(u.mgmtIp) : ''}${u.assetId ? ' · asset ' + esc(assetTag(u.assetId)) : ''}</div>
      ${bar(p, lvl === 'OVER' ? 'var(--red)' : lvl === 'HIGH' ? 'var(--amber)' : 'var(--green)')}<div class="small">${upsLoad(u)} W of ${upsW(u)} W (${p}%)${rt ? ` · runtime ≈ ${rt} min <span class="muted">(estimate)</span>` : ''}</div>
      <div class="small" style="margin:4px 0">Battery: ${badge(b[1], b[2])}${u.lastTestDate ? ` · last test ${fd(u.lastTestDate)}` : ''}</div>
      ${table([{ h: 'Device', f: l => esc(loadName(l)) }, { h: 'Outlet', f: l => esc(l.outlet || '—') }, { h: 'Watts', num: 1, f: l => num(l.watts) }], (u.loads || []).concat(list('upsUnits').filter(c => c.status !== 'RETIRED' && c.source === 'UPS' && c.parentUpsId === u.id).map(c => ({ kind: 'OTHER', name: 'UPS ' + c.name, watts: upsLoad(c), outlet: '' }))), { noTools: 1, empty: 'No devices recorded.' })}
      <div class="actions" style="margin-top:6px">${can() ? `<button class="btn sm pri" onclick="netUpsEdit('${u.id}')">Edit / devices</button><button class="btn sm" onclick="netRetire('upsUnits','${u.id}')">Retire</button>` : ''}<button class="btn sm" onclick="netGo('diagram',{loc:'${u.locationId}'})">Diagram</button></div></div></div>`; }).join('')}</div>`;
  }
  function checksTab(scope) {
    const iss = issues().filter(i => scope === 'PWR' ? i.area === 'Power' : i.area !== 'Power');
    return `<div class="alert info">${scope === 'PWR' ? 'Checks follow common practice: UPS load at or below 80 % (IEC 62040), yearly UPS self-test / runtime test, battery replacement within its rated life (IEEE 1188 / manufacturer), and every core network device (router, firewall, switch, server, NVR) on a UPS.'
      : 'Checks follow common practice: private addressing (RFC 1918), CIDR (RFC 4632), VLAN IDs (IEEE 802.1Q, avoid VLAN 1 for data), separated networks for POS, CCTV and guests (ISO/IEC 27001 A.8.22, PCI DSS), no duplicate IP or MAC addresses.'} See the Standards tab for the reference diagrams.</div>
      <div class="panel">${table([{ h: 'Severity', f: i => sevBadge(i.sev) }, { h: 'Area', f: i => esc(i.area) }, { h: 'Location', f: i => esc(nm('locations', i.loc)) }, { h: 'Finding', f: i => esc(i.text) }], iss, { onRow: i => `netGo('${i.go[0]}',{})`, empty: 'No findings – the register looks consistent.' })}</div>`;
  }

  /* ---------------------------------------------------------------- power diagram (SVG) */
  const SYMB = (k, c, x, y, s) => window.ELV_DESIGN && ELV_DESIGN.symbol ? ELV_DESIGN.symbol(k, c, x, y, s) : '';
  function diagramSvg(loc, print) {
    const ups = scoped(upsOf(loc)); if (!ups.length) return '';
    const order = [], seen = new Set();
    const walk = u => { if (seen.has(u.id)) return; seen.add(u.id); order.push(u); ups.filter(c => c.source === 'UPS' && c.parentUpsId === u.id).forEach(walk); };
    ups.filter(u => u.source !== 'UPS' || !ups.some(p => p.id === u.parentUpsId)).forEach(walk); ups.forEach(walk);
    const W = 900, X0 = 20, X1 = 230, X2 = 560, BW = 250, DW = 320, RH = 26, GAP = 26;
    let y = 30; const boxes = [];
    order.forEach(u => { const n = Math.max(1, (u.loads || []).length), h = Math.max(92, n * RH + 16); boxes.push({ u, y, h }); y += h + GAP; });
    const H = y + 10, mid = b => b.y + b.h / 2;
    const tone = l => l === 'OVER' ? '#B42318' : l === 'HIGH' ? '#B7791F' : '#00843E';
    const srcs = [['MAINS', 'Mains supply', H * 0.3], ['GENERATOR', 'Generator', H * 0.65]];
    let s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="100%" ${print ? 'height="100%"' : ''} style="${print ? '' : `max-width:${W}px;`}font-family:Segoe UI,Arial,sans-serif;font-size:12px" role="img" aria-label="Power diagram for ${esc(nm('locations', loc))}"><rect width="${W}" height="${H}" fill="#fff"/>`;
    s += `<text x="${X0}" y="18" font-weight="700" fill="#0B4F2C">${esc(nm('locations', loc))} – power</text>`;
    const needGen = order.some(u => ['GENERATOR', 'MAINS_GEN'].includes(u.source)), needMains = order.some(u => ['MAINS', 'MAINS_GEN'].includes(u.source));
    srcs.forEach(([k, label, sy]) => { if ((k === 'MAINS' && !needMains) || (k === 'GENERATOR' && !needGen)) return; s += `<rect x="${X0}" y="${sy - 22}" width="150" height="44" rx="8" fill="${k === 'MAINS' ? '#E8F0FA' : '#FFF3DC'}" stroke="${k === 'MAINS' ? '#1B5B9E' : '#9A5B00'}"/>${SYMB(k === 'MAINS' ? 'MAINS' : 'GEN', k === 'MAINS' ? '#1B5B9E' : '#9A5B00', X0 + 8, sy - 14, 28)}<text x="${X0 + 92}" y="${sy + 4}" text-anchor="middle" font-weight="600">${label}</text>`; });
    boxes.forEach(({ u, y: by, h }) => {
      const lvl = upsLevel(u), p = upsPct(u), b = batteryState(u), c = tone(lvl);
      if (u.source === 'UPS') { const par = boxes.find(x => x.u.id === u.parentUpsId); if (par) { const px = X1 + 40; s += `<path d="M${px} ${par.y + par.h} L${px} ${by - 2}" fill="none" stroke="#55635b" stroke-dasharray="5 4" stroke-width="1.8"/><path d="M${px - 5} ${by - 8} L${px} ${by - 1} L${px + 5} ${by - 8}" fill="none" stroke="#55635b" stroke-width="1.8"/><text x="${px + 8}" y="${by - 8}" font-size="10" fill="#55635b">fed by ${esc(par.u.name.length > 26 ? par.u.name.slice(0, 25) + '…' : par.u.name)}</text>`; } }
      else srcs.forEach(([k, , sy]) => { if ((k === 'MAINS' && ['MAINS', 'MAINS_GEN'].includes(u.source)) || (k === 'GENERATOR' && ['GENERATOR', 'MAINS_GEN'].includes(u.source))) s += `<path d="M${X0 + 150} ${sy} C ${X0 + 190} ${sy}, ${X1 - 40} ${mid({ y: by, h })}, ${X1} ${mid({ y: by, h })}" fill="none" stroke="${k === 'MAINS' ? '#1B5B9E' : '#9A5B00'}" stroke-width="1.8"/>`; });
      s += `<rect x="${X1}" y="${by}" width="${BW}" height="${h}" rx="10" fill="#F6FAF7" stroke="${c}" stroke-width="2"/>`;
      s += `${SYMB('UPS', c, X1 + BW - 40, by + 6, 30)}<text x="${X1 + 12}" y="${by + 20}" font-weight="700" fill="#1d2a24">${esc(u.name.length > 30 ? u.name.slice(0, 29) + '…' : u.name)}</text>`;
      s += `<text x="${X1 + 12}" y="${by + 38}" fill="#55635b">${num(u.capacityVA)} VA / ${upsW(u)} W${u.mgmtIp ? ' · ' + esc(u.mgmtIp) : ''}</text>`;
      s += `<rect x="${X1 + 12}" y="${by + 48}" width="${BW - 24}" height="9" rx="4" fill="#E3EAE6"/><rect x="${X1 + 12}" y="${by + 48}" width="${Math.min(BW - 24, (BW - 24) * p / 100)}" height="9" rx="4" fill="${c}"/>`;
      s += `<text x="${X1 + 12}" y="${by + 74}" fill="${c}" font-weight="600">${upsLoad(u)} W · ${p}% load</text>`;
      s += `<text x="${X1 + 12}" y="${by + 88}" fill="${b[0] === 'OVERDUE' ? '#B42318' : b[0] === 'DUE' ? '#B7791F' : '#55635b'}" font-size="11">Battery: ${esc(b[1])}</text>`;
      (u.loads || []).forEach((l, i) => {
        const dy = by + 8 + i * RH, dm = dy + RH / 2 - 2;
        s += `<path d="M${X1 + BW} ${mid({ y: by, h })} C ${X1 + BW + 35} ${mid({ y: by, h })}, ${X2 - 35} ${dm}, ${X2} ${dm}" fill="none" stroke="#8aa596" stroke-width="1.2"/>`;
        s += `<rect x="${X2}" y="${dy}" width="${DW}" height="${RH - 6}" rx="5" fill="#fff" stroke="#b7cbbf"/>`;
        const name = loadName(l); s += `<text x="${X2 + 8}" y="${dy + 14}" fill="#1d2a24">${esc(name.length > 34 ? name.slice(0, 33) + '…' : name)}</text><text x="${X2 + DW - 8}" y="${dy + 14}" text-anchor="end" fill="#55635b">${l.outlet ? esc(l.outlet) + ' · ' : ''}${num(l.watts)} W</text>`;
      });
    });
    return s + '</svg>';
  }
  function diagramTab() {
    const locs = [...new Set(scoped(upsOf()).map(u => u.locationId))].sort((a, b) => nm('locations', a).localeCompare(nm('locations', b)));
    const pref = typeof locFilterOn === 'function' && locFilterOn() ? LOCF.loc : '';
    const loc = locs.includes(ROUTE.p.loc) ? ROUTE.p.loc : locs.includes(pref) ? pref : locs[0];
    if (!loc) return `<div class="empty">Add UPS units and their devices to see the power diagram.</div>`;
    const svg = diagramSvg(loc);
    const unpowered = scoped(ipsOf(loc)).filter(x => !scoped(upsOf(loc)).some(u => (u.loads || []).some(l => l.kind === 'IP' && l.refId === x.id)));
    return `<div class="panel"><div class="pb" style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><select class="inp" style="max-width:280px" aria-label="Location" onchange="netGo('diagram',{loc:this.value})">${locs.map(l => `<option value="${l}" ${l === loc ? 'selected' : ''}>${esc(nm('locations', l))}</option>`).join('')}</select>
        <button class="btn" onclick="netSvg('${loc}')">${ic('download')}Download picture (SVG)</button><button class="btn" onclick="netPrintDiagram('${loc}')">Print</button><span class="small muted">Green ≤ 80 % load · amber 80–100 % · red overloaded. Dashed line = UPS fed by another UPS.</span></div>
        <div style="overflow:auto;padding:0 12px 12px">${svg}</div></div>
      <div class="grid2"><div class="panel"><h3>VLAN map – ${esc(nm('locations', loc))}</h3>${usageTable(scoped(vlansOf(loc)))}</div>
      <div class="panel"><h3>Devices with an IP address but no UPS</h3>${table([{ h: 'IP', f: x => `<span class="mono">${esc(x.ip)}</span>` }, { h: 'Device', f: x => esc(x.hostname || '—') + ` <span class="small muted">${esc(lbl(ROLES, x.role))}</span>` }], unpowered, { noTools: 1, empty: 'Every recorded device is on a UPS.' })}</div></div>`;
  }
  window.netSvg = loc => saveFile('Power_diagram_' + nm('locations', loc).replace(/[^\w]+/g, '_') + '.svg', diagramSvg(loc), 'image/svg+xml');
  window.netPrintDiagram = loc => { if (!window.elvPrintSvg) { toast('The diagram designer is not loaded.', 'warn'); return; } const L = nm('locations', loc); elvPrintSvg(diagramSvg(loc, true), { title: 'Power diagram – ' + L + ' (automatic)', docType: 'Power single-line diagram', location: L, drawingNo: 'SPAR-ELV-' + String((byId('locations', loc) || {}).code || 'LOC').toUpperCase().replace(/[^A-Z0-9]+/g, '') + '-PW-00', notes: 'Drawn automatically from the UPS register.' }, ['MAINS', 'GEN', 'UPS', 'DEVICE'], 'POWER'); };

  /* ---------------------------------------------------------------- edit forms */
  const locOptions = cur => { const keep = typeof LOCF !== 'undefined' ? LOCF : null; if (keep) { LOCF = null; _scopeCache = {}; } try { return activeList('locations').filter(l => canAccessLocation(l.id)).sort((a, b) => a.name.localeCompare(b.name)).map(l => [l.id, l.name]); } finally { if (keep) { LOCF = keep; _scopeCache = {}; } } };
  const defLoc = () => (typeof locFilterOn === 'function' && locFilterOn() ? LOCF.loc : '');
  const fld = (id, label, html, full) => `<div${full ? ' class="full"' : ''}><label class="f" for="${id}">${label}</label>${html}</div>`;
  const inp = (id, v, extra) => `<input class="inp" id="${id}" value="${esc(v == null ? '' : v)}" ${extra || ''}>`;
  const sel = (id, arr, v, blank) => `<select class="inp" id="${id}">${blank ? `<option value="">${blank}</option>` : ''}${opt(arr, v)}</select>`;
  const val = (ov, id) => { const e = ov.querySelector('#' + id); return e ? e.value : ''; };
  window.netVlanEdit = function (id) {
    const v = id ? list('vlans').find(x => x.id === id) : { locationId: defLoc(), purpose: 'DATA', dhcp: 'NONE' };
    openModal(id ? `VLAN ${v.vlanId} – ${v.name}` : 'Add VLAN / subnet', `<div class="fgrid">${fld('nvLoc', 'Location *', sel('nvLoc', locOptions(), v.locationId, 'Choose…'))}${fld('nvId', 'VLAN ID * (1–4094)', inp('nvId', v.vlanId, 'type="number" min="1" max="4094"'))}${fld('nvName', 'Name *', inp('nvName', v.name, 'placeholder="e.g. POS"'))}${fld('nvPurpose', 'Purpose', sel('nvPurpose', PURPOSES, v.purpose))}
      ${fld('nvSubnet', 'Subnet (CIDR) *', inp('nvSubnet', v.subnet, 'placeholder="192.168.10.0/24" class="inp mono"'))}${fld('nvGw', 'Gateway', inp('nvGw', v.gateway, 'placeholder="192.168.10.1"'))}${fld('nvDhcp', 'DHCP served by', sel('nvDhcp', DHCP, v.dhcp))}<div></div>
      ${fld('nvDs', 'DHCP pool – first address', inp('nvDs', v.dhcpStart))}${fld('nvDe', 'DHCP pool – last address', inp('nvDe', v.dhcpEnd))}${fld('nvDns', 'DNS servers', inp('nvDns', v.dns, 'placeholder="192.168.10.1, 8.8.8.8"'), 1)}${fld('nvNotes', 'Notes', `<textarea class="inp" id="nvNotes">${esc(v.notes || '')}</textarea>`, 1)}</div>
      <p class="small muted" style="margin:6px 0 0">Use private ranges (RFC 1918) and a separate VLAN for POS, CCTV and guest Wi-Fi. Subnets of different stores should not overlap.</p>`,
    [{ label: 'Cancel' }, { label: 'Save', cls: 'pri', onClick: ov => { doSave('net.vlan.save', { id: id || '', locationId: val(ov, 'nvLoc'), vlanId: val(ov, 'nvId'), name: val(ov, 'nvName'), purpose: val(ov, 'nvPurpose'), subnet: val(ov, 'nvSubnet'), gateway: val(ov, 'nvGw'), dhcp: val(ov, 'nvDhcp'), dhcpStart: val(ov, 'nvDs'), dhcpEnd: val(ov, 'nvDe'), dns: val(ov, 'nvDns'), notes: val(ov, 'nvNotes') }, 'VLAN saved.'); } }], 'wide');
  };
  window.netIpEdit = function (id, vlanId) {
    const x = id ? list('ipAddresses').find(r => r.id === id) : { locationId: vlanId ? (list('vlans').find(v => v.id === vlanId) || {}).locationId : defLoc(), vlanRef: vlanId || '', assignment: 'STATIC', role: 'PC' };
    const vopts = () => vlansOf().filter(v => locOptions().some(l => l[0] === v.locationId)).map(v => [v.id, nm('locations', v.locationId) + ' · ' + vlanName(v) + ' · ' + v.subnet]);
    const aopts = Q.list('items').filter(i => i.categoryId === 'CAT-ASSET' && !isFinalStage(i)).sort((a, b) => String(a.tag).localeCompare(String(b.tag))).map(i => [i.id, i.tag + ' – ' + i.name + ' (' + nm('locations', i.locationId) + ')']);
    const ov = openModal(id ? 'IP address ' + x.ip : 'Add IP address', `<div class="fgrid">${fld('niLoc', 'Location *', sel('niLoc', locOptions(), x.locationId, 'Choose…'))}${fld('niVlan', 'VLAN / subnet', sel('niVlan', vopts(), x.vlanRef, '— detect from the address —'))}
      ${fld('niIp', 'IP address *', inp('niIp', x.ip, 'class="inp mono" placeholder="192.168.10.25"') + '<button type="button" class="btn sm" style="margin-top:4px" id="niNext">Use next free address</button>')}${fld('niHost', 'Host name', inp('niHost', x.hostname, 'placeholder="kol-pos-01"'))}
      ${fld('niRole', 'Device role', sel('niRole', ROLES, x.role))}${fld('niAssign', 'Assignment', sel('niAssign', ASSIGN, x.assignment))}${fld('niMac', 'MAC address', inp('niMac', x.mac, 'class="inp mono" placeholder="00:1A:2B:3C:4D:5E"'))}${fld('niPort', 'Switch / port', inp('niPort', x.switchPort, 'placeholder="KOL-SW01 Gi1/0/12"'))}
      ${fld('niAsset', 'Asset (from the asset register)', sel('niAsset', aopts, x.assetId, '— none —'), 1)}${fld('niNotes', 'Notes', `<textarea class="inp" id="niNotes">${esc(x.notes || '')}</textarea>`, 1)}</div>
      <p class="small muted" style="margin:6px 0 0">No passwords here – keep device credentials in the password manager.</p>`,
    [{ label: 'Cancel' }, { label: 'Save', cls: 'pri', onClick: o => { doSave('net.ip.save', { id: id || '', locationId: val(o, 'niLoc'), vlanRef: val(o, 'niVlan'), ip: val(o, 'niIp'), hostname: val(o, 'niHost'), role: val(o, 'niRole'), assignment: val(o, 'niAssign'), mac: val(o, 'niMac'), switchPort: val(o, 'niPort'), assetId: val(o, 'niAsset'), notes: val(o, 'niNotes') }, 'Address saved.'); } }], 'wide');
    const nb = ov.querySelector('#niNext'); if (nb) nb.onclick = () => { const v = list('vlans').find(r => r.id === val(ov, 'niVlan')); if (!v) { toast('Choose the VLAN first.', 'warn'); return; } const n = nextFree(v); if (!n) { toast('No free address left in ' + v.subnet + '.', 'warn'); return; } ov.querySelector('#niIp').value = n; ov.querySelector('#niLoc').value = v.locationId; ov.querySelector('#niLoc').dispatchEvent(new Event('change')); };
  };
  window.netUpsEdit = function (id) {
    const u = id ? JSON.parse(JSON.stringify(list('upsUnits').find(r => r.id === id))) : { locationId: defLoc(), source: 'MAINS', batteryLifeYears: 4, loads: [] };
    const ups = list('upsUnits').filter(r => r.status !== 'RETIRED' && r.id !== id).map(r => [r.id, nm('locations', r.locationId) + ' · ' + r.name]);
    const aopts = Q.list('items').filter(i => i.categoryId === 'CAT-ASSET' && !isFinalStage(i)).map(i => [i.id, i.tag + ' – ' + i.name]);
    const devOptions = () => { const loc = document.getElementById('nuLoc') ? document.getElementById('nuLoc').value : u.locationId; return [['', '— choose —']].concat(ipsOf(loc).map(x => ['IP:' + x.id, (x.hostname || lbl(ROLES, x.role)) + ' – ' + x.ip])).concat(Q.list('items').filter(i => i.categoryId === 'CAT-ASSET' && !isFinalStage(i) && i.locationId === loc).map(i => ['ASSET:' + i.id, i.tag + ' – ' + i.name])).concat([['OTHER:', 'Other device (type the name)']]); };
    const row = (l, i) => { const key = l.kind === 'OTHER' ? 'OTHER:' : (l.kind || '') + ':' + (l.refId || ''); return `<tr data-i="${i}"><td><select class="inp nuDev" data-nosearch>${opt(devOptions(), l.refId || l.kind === 'OTHER' ? key : '')}</select><input class="inp nuName" style="margin-top:3px;${l.kind === 'OTHER' ? '' : 'display:none'}" placeholder="Device name" value="${esc(l.kind === 'OTHER' ? l.name || '' : '')}"></td><td><input class="inp nuOut" value="${esc(l.outlet || '')}" placeholder="e.g. 1"></td><td><input class="inp nuW" type="number" min="0" value="${esc(l.watts == null ? '' : l.watts)}"></td><td><button type="button" class="btn sm" onclick="this.closest('tr').remove();netUpsTotal()">✕</button></td></tr>`; };
    const ov = openModal(id ? 'UPS – ' + u.name : 'Add UPS', `<div class="fgrid">${fld('nuLoc', 'Location *', sel('nuLoc', locOptions(), u.locationId, 'Choose…'))}${fld('nuName', 'Name *', inp('nuName', u.name, 'placeholder="UPS-KOL-01 server rack"'))}${fld('nuBrand', 'Brand', inp('nuBrand', u.brand))}${fld('nuModel', 'Model', inp('nuModel', u.model))}
      ${fld('nuVA', 'Capacity (VA) *', inp('nuVA', u.capacityVA, 'type="number" min="1"'))}${fld('nuW', 'Capacity (W) – blank = 80 % of VA', inp('nuW', u.capacityW, 'type="number" min="1"'))}${fld('nuSrc', 'Input', sel('nuSrc', SOURCES, u.source))}${fld('nuPar', 'Fed by UPS (when input is another UPS)', sel('nuPar', ups, u.parentUpsId, '—'))}
      ${fld('nuIp', 'Management IP (network card)', inp('nuIp', u.mgmtIp))}${fld('nuAsset', 'Asset (from the asset register)', sel('nuAsset', aopts, u.assetId, '— none —'))}${fld('nuBat', 'Battery installed on', inp('nuBat', u.batteryDate, 'type="date"'))}${fld('nuLife', 'Battery life (years)', inp('nuLife', u.batteryLifeYears, 'type="number" min="1" max="10"'))}
      ${fld('nuTest', 'Last self-test / runtime test', inp('nuTest', u.lastTestDate, 'type="date"'))}${fld('nuRt', 'Runtime at full load (minutes, from the data sheet)', inp('nuRt', u.runtimeFullMin, 'type="number" min="1"'))}</div>
      <h4 style="margin:12px 0 4px">Devices on this UPS <span class="small muted" id="nuTot"></span></h4><div class="tbl-wrap"><table class="t" id="nuLoads"><thead><tr><th>Device</th><th style="width:90px">Outlet</th><th style="width:100px">Watts</th><th style="width:40px"></th></tr></thead><tbody>${(u.loads || []).map(row).join('')}</tbody></table></div>
      <button type="button" class="btn sm" id="nuAdd" style="margin-top:6px">${ic('plus')}Add device</button>
      ${fld('nuNotes', 'Notes', `<textarea class="inp" id="nuNotes">${esc(u.notes || '')}</textarea>`, 1)}
      <p class="small muted" style="margin:6px 0 0">Watts: from the device label or data sheet (typical: switch 30–60 W, router 15–30 W, server 200–400 W, PC 60–120 W, NVR 30–60 W, POS 40–60 W).</p>`,
    [{ label: 'Cancel' }, { label: 'Save', cls: 'pri', onClick: o => {
      const loads = [...o.querySelectorAll('#nuLoads tbody tr')].map(tr => { const [kind, ref] = tr.querySelector('.nuDev').value.split(':'); return { kind: kind || '', refId: kind === 'OTHER' ? '' : ref || '', name: kind === 'OTHER' ? tr.querySelector('.nuName').value : '', outlet: tr.querySelector('.nuOut').value, watts: tr.querySelector('.nuW').value }; }).filter(l => l.kind);
      doSave('net.ups.save', { id: id || '', locationId: val(o, 'nuLoc'), name: val(o, 'nuName'), brand: val(o, 'nuBrand'), model: val(o, 'nuModel'), capacityVA: val(o, 'nuVA'), capacityW: val(o, 'nuW'), source: val(o, 'nuSrc'), parentUpsId: val(o, 'nuPar'), mgmtIp: val(o, 'nuIp'), assetId: val(o, 'nuAsset'), batteryDate: val(o, 'nuBat'), batteryLifeYears: val(o, 'nuLife'), lastTestDate: val(o, 'nuTest'), runtimeFullMin: val(o, 'nuRt'), notes: val(o, 'nuNotes'), loads }, 'UPS saved.');
    } }], 'wide');
    const tb = ov.querySelector('#nuLoads tbody');
    const wire = tr => { const s = tr.querySelector('.nuDev'); s.onchange = () => { tr.querySelector('.nuName').style.display = s.value === 'OTHER:' ? '' : 'none'; }; tr.querySelector('.nuW').oninput = netUpsTotal; };
    tb.querySelectorAll('tr').forEach(wire);
    ov.querySelector('#nuAdd').onclick = () => { tb.insertAdjacentHTML('beforeend', row({ kind: '', watts: '' }, tb.children.length)); wire(tb.lastElementChild); };
    ov.querySelector('#nuLoc').addEventListener('change', () => { tb.querySelectorAll('.nuDev').forEach(s => { const v = s.value; s.innerHTML = opt(devOptions(), v); }); });
    ['nuVA', 'nuW'].forEach(k => ov.querySelector('#' + k).addEventListener('input', netUpsTotal));
    netUpsTotal();
  };
  window.netUpsTotal = function () {
    const t = document.getElementById('nuTot'); if (!t) return;
    const w = [...document.querySelectorAll('#nuLoads .nuW')].reduce((n, e) => n + num(e.value), 0), cap = num(document.getElementById('nuW').value) || Math.round(num(document.getElementById('nuVA').value) * 0.8);
    const p = cap ? Math.round(w / cap * 100) : 0;
    t.innerHTML = `– ${w} W of ${cap || '?'} W (${p}%) ` + (p > 100 ? badge('Overloaded', 'red') : p >= 80 ? badge('Above 80 %', 'amber') : badge('OK', 'green'));
  };

  /* ---------------------------------------------------------------- Excel export and import */
  window.netExcel = function () {
    const vl = scoped(vlansOf()), ips = scoped(ipsOf()), ups = scoped(upsOf());
    const sheets = [
      { name: 'VLANs', rows: [['Location', 'VLAN ID', 'Name', 'Purpose', 'Subnet', 'Mask', 'Gateway', 'DHCP', 'DHCP start', 'DHCP end', 'DNS', 'Used %', 'Next free', 'Notes']].concat(vl.map(v => { const c = cidr(v.subnet) || {}; return [nm('locations', v.locationId), num(v.vlanId), v.name, lbl(PURPOSES, v.purpose), v.subnet, c.mask || '', v.gateway || '', lbl(DHCP, v.dhcp), v.dhcpStart || '', v.dhcpEnd || '', v.dns || '', usage(v).pct, nextFree(v), v.notes || '']; })) },
      { name: 'IP addresses', rows: [['Location', 'IP address', 'Host name', 'Device role', 'VLAN ID', 'MAC address', 'Asset tag', 'Assignment', 'Switch / port', 'UPS', 'Notes']].concat(ips.sort((a, b) => num(a.ipNum) - num(b.ipNum)).map(x => { const v = list('vlans').find(y => y.id === x.vlanRef); const u = ups.find(z => (z.loads || []).some(l => l.kind === 'IP' && l.refId === x.id)); return [nm('locations', x.locationId), x.ip, x.hostname || '', lbl(ROLES, x.role), v ? num(v.vlanId) : '', x.mac || '', assetTag(x.assetId), lbl(ASSIGN, x.assignment), x.switchPort || '', u ? u.name : '', x.notes || '']; })) },
      { name: 'UPS', rows: [['Location', 'UPS', 'Brand / model', 'VA', 'W', 'Input', 'Load W', 'Load %', 'Battery installed', 'Battery due', 'Last test', 'Devices']].concat(ups.map(u => [nm('locations', u.locationId), u.name, [u.brand, u.model].filter(Boolean).join(' '), num(u.capacityVA), upsW(u), lbl(SOURCES, u.source), upsLoad(u), upsPct(u), u.batteryDate || '', batteryDue(u), u.lastTestDate || '', (u.loads || []).map(l => loadName(l) + ' ' + num(l.watts) + ' W').join('; ')])) },
      { name: 'Health check', rows: [['Severity', 'Area', 'Location', 'Finding']].concat(issues().map(i => [i.sev, i.area, nm('locations', i.loc), i.text])) }];
    saveFile('Network_and_power_' + today() + '.xlsx', buildXlsx(sheets));
  };
  if (typeof IMPORT_DEFS !== 'undefined') {
    const locOf = v => { const l = findRef('locations', v); if (!l) throw new Error('Location "' + v + '" not found.'); return l.id; };
    IMPORT_DEFS.netvlans = { l: 'Network – VLANs and subnets', perm: 'NETWORK_MANAGE', cols: [['Location', 'location', 1], ['VLAN ID', 'vlanId', 1], ['Name', 'name', 1], ['Purpose', 'purpose'], ['Subnet (CIDR)', 'subnet', 1], ['Gateway', 'gateway'], ['DHCP served by', 'dhcp'], ['DHCP start', 'dhcpStart'], ['DHCP end', 'dhcpEnd'], ['DNS servers', 'dns'], ['Notes', 'notes']],
      run: r => { const loc = locOf(r.location); const ex = vlansOf(loc).find(v => Number(v.vlanId) === Number(r.vlanId)); return ['net.vlan.save', { id: ex ? ex.id : '', locationId: loc, vlanId: r.vlanId, name: r.name, purpose: byCodeName(PURPOSES, r.purpose) || 'DATA', subnet: r.subnet, gateway: r.gateway, dhcp: byCodeName(DHCP, r.dhcp) || 'NONE', dhcpStart: r.dhcpStart, dhcpEnd: r.dhcpEnd, dns: r.dns, notes: r.notes }]; } };
    IMPORT_DEFS.netips = { l: 'Network – IP addresses', perm: 'NETWORK_MANAGE', cols: [['Location', 'location', 1], ['IP address', 'ip', 1], ['Host name', 'hostname'], ['Device role', 'role'], ['VLAN ID', 'vlan'], ['MAC address', 'mac'], ['Asset tag', 'asset'], ['Assignment', 'assignment'], ['Switch / port', 'switchPort'], ['Notes', 'notes']],
      run: r => { const loc = locOf(r.location); const v = r.vlan !== '' && r.vlan != null ? vlansOf(loc).find(x => Number(x.vlanId) === Number(r.vlan)) : null; if (r.vlan !== '' && r.vlan != null && !v) throw new Error('VLAN ' + r.vlan + ' is not recorded at ' + r.location + '.'); const a = r.asset ? Q.list('items').find(i => lc(i.tag) === lc(r.asset)) : null; if (r.asset && !a) throw new Error('Asset ' + r.asset + ' not found.'); const ex = ipsOf(loc).find(x => x.ip === String(r.ip).trim()); return ['net.ip.save', { id: ex ? ex.id : '', locationId: loc, ip: r.ip, hostname: r.hostname, role: byCodeName(ROLES, r.role) || 'OTHER', vlanRef: v ? v.id : '', mac: r.mac, assetId: a ? a.id : '', assignment: byCodeName(ASSIGN, r.assignment) || 'STATIC', switchPort: r.switchPort, notes: r.notes }]; } };
    window.SPAR_IMPORT_LISTS = Object.assign(window.SPAR_IMPORT_LISTS || {}, {
      netvlans: { location: '@loc', purpose: PURPOSES.map(x => x[1]), dhcp: DHCP.map(x => x[1]) },
      netips: { location: '@loc', role: ROLES.map(x => x[1]), assignment: ASSIGN.map(x => x[1]), vlan: () => [...new Set(vlansOf().map(v => String(v.vlanId)))].sort((a, b) => a - b), asset: () => Q.list('items').filter(i => i.categoryId === 'CAT-ASSET' && !isFinalStage(i)).map(i => i.tag).sort() },
    });
  }

  /* ---------------------------------------------------------------- asset page: network and power of this asset */
  const baseAsset = VIEWS['as-asset'];
  VIEWS['as-asset'] = function () {
    const html = baseAsset(); const a = Q.get('items', ROUTE.p.id);
    if (!a || !hasPermission('NETWORK_VIEW') && !hasPermission('NETWORK_MANAGE') || (ROUTE.p.tab && ROUTE.p.tab !== 'overview')) return html;
    const ips = list('ipAddresses').filter(x => x.assetId === a.id), ipIds = new Set(ips.map(x => x.id));
    const feeds = list('upsUnits').filter(u => u.status !== 'RETIRED' && (u.loads || []).some(l => (l.kind === 'ASSET' && l.refId === a.id) || (l.kind === 'IP' && ipIds.has(l.refId))));
    const asUps = list('upsUnits').find(u => u.status !== 'RETIRED' && u.assetId === a.id);
    if (!ips.length && !feeds.length && !asUps) return html;
    return html + `<div class="panel"><h3>Network &amp; power</h3><div class="pb"><dl class="kv">${ips.map(x => `<dt>IP address</dt><dd class="mono">${esc(x.ip)}${x.hostname ? ' · ' + esc(x.hostname) : ''}${x.mac ? ' · ' + esc(x.mac) : ''} <span class="small muted">${esc(vlanName(list('vlans').find(v => v.id === x.vlanRef)))}</span></dd>`).join('')}
      ${feeds.map(u => `<dt>Powered by</dt><dd>${esc(u.name)} ${levelBadge(u)}</dd>`).join('')}${asUps ? `<dt>This UPS</dt><dd>${upsLoad(asUps)} W of ${upsW(asUps)} W · ${(asUps.loads || []).length} device(s) · battery: ${esc(batteryState(asUps)[1])}</dd>` : ''}</dl>
      <button class="btn sm" onclick="netGo('diagram',{loc:'${a.locationId}'})">Power diagram</button></div></div>`;
  };
  window.SPAR_NET = { PURPOSES, cidr, ip2n, n2ip, nextFree, issues, upsLoad, upsPct, upsW, upsLevel, batteryState, diagramSvg, ROLES, SOURCES, lbl, scoped, vlansOf, ipsOf, upsOf, can, locOptions, defLoc, vlanName };
})();
