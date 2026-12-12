/* =====================================================================
   SPAR Workplace – ELV diagram designer and standards
     • Network diagrams and power diagrams per location (collection
       elvDiagrams): drag IT and power components from the palette,
       connect them with cable / power types, label ports and outlets,
       link each component to the register (IP address, asset, UPS).
     • "Generate from the register" draws a first version from the IP
       plan (internet → router / firewall → switches → devices) or the
       UPS register (mains / generator → ATS → UPS → devices).
     • Save (every version kept by the server), export as SVG picture,
       print. Network administrators edit; network viewers read.
     • Standards tab of each menu: the international standards that
       apply, what they require and how SPAR follows them, with
       reference diagrams (structured cabling, segmentation, labelling;
       power chain, UPS topologies, redundancy).
   ===================================================================== */
'use strict';
(function () {
  const N = () => window.SPAR_NET;
  const list = k => (DB[k] || (DB[k] = []));
  const num = v => Number(v) || 0;
  const can = () => hasPermission('NETWORK_MANAGE');
  const opt = (arr, cur) => arr.map(o => `<option value="${esc(o[0])}" ${String(o[0]) === String(cur == null ? '' : cur) ? 'selected' : ''}>${esc(o[1])}</option>`).join('');

  /* ---------------------------------------------------------------- component catalogue
     Symbols drawn in a 32 × 32 box. Power: IEC 60617 graphical symbols for diagrams (earth: IEC 60417-5017).
     Network: the widely used Cisco-style icon conventions (router = circle with arrows, switch = box with
     arrows, firewall = brick wall …), so any IT engineer can read the drawing. */
  const CAT = { wan: '#1B5B9E', net: '#0B6E4F', sec: '#B42318', srv: '#5B3FA0', end: '#3d4a43', pas: '#6b7a72', src: '#9A5B00', pwr: '#8A5A00', ups: '#00843E' };
  const TX = (x, y, t, s) => `<text x="${x}" y="${y}" font-size="${s || 9}" font-family="Arial,Helvetica,sans-serif" font-weight="700" text-anchor="middle" fill="currentColor" stroke="none">${t}</text>`;
  const SWARROWS = 'M6 10h9M15 10l-2.6-2.2M15 10l-2.6 2.2M17 10h9M26 10l-2.6-2.2M26 10l-2.6 2.2M26 22h-9M17 22l2.6-2.2M17 22l2.6 2.2M15 22H6M6 22l2.6-2.2M6 22l2.6 2.2';
  const SYM = {
    INTERNET: '<path d="M9 24h15a5.5 5.5 0 0 0 .6-11A8 8 0 0 0 9.4 12.4 5.8 5.8 0 0 0 9 24z"/>',
    CLOUD: '<path d="M9 24h15a5.5 5.5 0 0 0 .6-11A8 8 0 0 0 9.4 12.4 5.8 5.8 0 0 0 9 24z"/><path d="M12 19h8M12 16h8" stroke-width="1.2"/>',
    MODEM: '<rect x="3" y="13" width="26" height="10" rx="2"/><path d="M9 13V6M23 13V6M7 18h2M11 18h2M15 18h2"/>',
    ROUTER: '<circle cx="16" cy="16" r="13"/><path d="M7.6 7.6L13 13M13 13H9.4M13 13V9.4M24.4 24.4L19 19M19 19h3.6M19 19v3.6M19 13l5.4-5.4M24.4 7.6h-3.6M24.4 7.6v3.6M13 19l-5.4 5.4M7.6 24.4h3.6M7.6 24.4v-3.6"/>',
    SWITCH: `<rect x="3" y="5" width="26" height="22" rx="2"/><path d="${SWARROWS}"/>`,
    CORE: '<rect x="3" y="3" width="26" height="26" rx="2"/><path d="M16 16V7M16 7l-2.6 3M16 7l2.6 3M16 16v9M16 25l-2.6-3M16 25l2.6-3M16 16H7M7 16l3-2.6M7 16l3 2.6M16 16h9M25 16l-3-2.6M25 16l-3 2.6"/>',
    POE: `<rect x="3" y="5" width="26" height="22" rx="2"/><path d="M26 22h-9M17 22l2.6-2.2M17 22l2.6 2.2M15 22H6M6 22l2.6-2.2M6 22l2.6 2.2"/>${TX(16, 15, 'PoE', 8)}`,
    FIREWALL: '<rect x="3" y="6" width="26" height="20"/><path d="M3 12.7h26M3 19.3h26M11 6v6.7M21 6v6.7M7 12.7v6.6M16 12.7v6.6M25 12.7v6.6M11 19.3V26M21 19.3V26"/>',
    AP: '<circle cx="16" cy="21" r="2.2"/><path d="M11 16.5a7 7 0 0 1 10 0M7.5 13a12 12 0 0 1 17 0M4 9.5a17 17 0 0 1 24 0M16 23.2V29M11 29h10"/>',
    SERVER: '<rect x="9" y="3" width="14" height="26" rx="1.5"/><path d="M12 8h8M12 12h8M12 16h8"/><circle cx="16" cy="24" r="1.3"/>',
    NAS: '<ellipse cx="16" cy="8" rx="10" ry="3.5"/><path d="M6 8v16c0 2 4.5 3.5 10 3.5s10-1.5 10-3.5V8M6 16c0 2 4.5 3.5 10 3.5s10-1.5 10-3.5"/>',
    NVR: '<rect x="3" y="9" width="26" height="14" rx="2"/><circle cx="9" cy="16" r="2.6"/><path d="M14 13h11M14 16h11M14 19h11"/>',
    PATCH: '<rect x="2" y="10" width="28" height="12" rx="1"/><path d="M5 14h3v4H5zM10 14h3v4h-3zM15 14h3v4h-3zM20 14h3v4h-3zM25 14h3v4h-3z"/>',
    PC: '<rect x="3" y="5" width="26" height="17" rx="1.5"/><path d="M12 27h8M16 22v5"/>',
    POS: '<rect x="7" y="3" width="18" height="12" rx="1.5"/><path d="M5 19h22v8H5zM16 15v4M9 23h14"/>',
    PRINTER: '<path d="M9 11V4h14v7"/><rect x="4" y="11" width="24" height="11" rx="2"/><path d="M9 18h14v10H9z"/>',
    PHONE: '<rect x="4" y="10" width="24" height="17" rx="2"/><path d="M8 10V7c0-1.5 2-2.5 4-2.5h8c2 0 4 1 4 2.5v3M10 15h12M10 19h2M15 19h2M20 19h2M10 23h2M15 23h2M20 23h2"/>',
    CCTV: '<path d="M3 9l17-4 2.6 8.6-17 4z"/><path d="M22.6 11l6-1.6M12 16.5l1.2 5.5H6M6 19v7"/>',
    SCALE: '<path d="M4 22h24l-2 5H6z"/><rect x="8" y="6" width="16" height="9" rx="1"/><path d="M16 15v7"/>',
    IOT: '<circle cx="16" cy="16" r="5"/><path d="M16 3v6M16 23v6M3 16h6M23 16h6"/>',
    // ---- power: IEC 60617
    MAINS: '<circle cx="16" cy="16" r="12"/><path d="M9 16c2.3-4.5 4.7-4.5 7 0s4.7 4.5 7 0"/>',
    GEN: `<circle cx="16" cy="16" r="12"/>${TX(16, 17, 'G', 11)}<path d="M12 21.5c1.3-2 2.7-2 4 0s2.7 2 4 0"/>`,
    SOLAR: '<rect x="5" y="9" width="23" height="18"/><path d="M5 27L28 9M2 2l5 5M7 7H4M7 7V4M8 1l5 5M13 6h-3M13 6V3M19 21.5h6M19 24.5h6"/>',
    TRANSFORMER: '<circle cx="12" cy="16" r="8"/><circle cx="20" cy="16" r="8"/>',
    METER: `<rect x="4" y="7" width="24" height="18"/><path d="M4 12h24"/>${TX(16, 22, 'kWh', 8)}`,
    ATS: '<path d="M8 2v7M24 2v7M16 30v-7"/><circle cx="8" cy="10.5" r="1.6"/><circle cx="24" cy="10.5" r="1.6"/><circle cx="16" cy="21.5" r="1.6"/><path d="M16 21.5L23 11.8"/>',
    BREAKER: '<path d="M16 2v9M16 30v-9M16 21L9.6 10.2M13.8 8.8l4.4 4.4M18.2 8.8l-4.4 4.4"/>',
    DB: '<rect x="3" y="4" width="26" height="24"/><path d="M7 10h18" stroke-width="3"/><path d="M10 10v11M16 10v11M22 10v11"/><circle cx="10" cy="23" r="1.3"/><circle cx="16" cy="23" r="1.3"/><circle cx="22" cy="23" r="1.3"/>',
    SPD: '<rect x="11" y="6" width="10" height="14"/><path d="M16 1.5V6M16 20v4M9 24h14M11.5 27h9M14 30h4M16 8.5v9M16 17.5l-2.2-3M16 17.5l2.2-3"/>',
    UPS: '<rect x="2" y="8" width="28" height="16"/><path d="M16 8v16M2 24L16 8M16 24L30 8M4 12.5c1-1.6 2-1.6 3 0s2 1.6 3 0M9.5 19.5h4M9.5 21.5h4M18 11h4M18 13h4M22.5 20.5c1-1.6 2-1.6 3 0s2 1.6 3 0"/>',
    BATT: `<path d="M2 16h9M30 16h-9M11 7v18M14 11v10M18 7v18M21 11v10"/>${TX(7, 10, '+', 8)}${TX(26, 10, '−', 9)}`,
    PDU: '<rect x="2" y="9" width="28" height="14" rx="2"/><path d="M5 19a3 3 0 0 1 6 0M8 16v-3M13 19a3 3 0 0 1 6 0M16 16v-3M21 19a3 3 0 0 1 6 0M24 16v-3"/>',
    EARTH: '<path d="M16 3v13M6 16h20M9.5 21h13M13 26h6"/>',
    DEVICE: `<rect x="4" y="7" width="24" height="18"/>${TX(16, 19.5, 'LOAD', 7)}`,
    ZONE: '<rect x="3" y="5" width="26" height="22" rx="3" stroke-dasharray="4 3"/>',
    NOTE: '<path d="M6 4h20v24H6zM10 10h12M10 15h12M10 20h8"/>',
  };
  /** A symbol as SVG markup in a size × size box at (x, y). */
  function symbol(k, color, x, y, size) {
    const s = (size || 32) / 32;
    return `<g transform="translate(${x || 0},${y || 0}) scale(${s})" color="${color || '#1d2a24'}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${SYM[k] || SYM.DEVICE}</g>`;
  }
  const symIcon = (k, color, px) => `<svg width="${px || 22}" height="${px || 22}" viewBox="0 0 32 32" aria-hidden="true">${symbol(k, color)}</svg>`;
  const IC = { // 24×24 line icons (kept for older references)
    cloud: 'M7 18h10a4 4 0 0 0 0-8 6 6 0 0 0-11.5 1.5A3.5 3.5 0 0 0 7 18z', router: 'M4 14h16v5H4zM8 14V9M16 14V9M6 7l2-2 2 2M14 7l2-2 2 2', switch: 'M3 8h18v8H3zM6 12h1M9 12h1M12 12h1M15 12h1M18 12h1',
    firewall: 'M3 5h18v14H3zM3 10h18M3 15h18M9 5v5M15 10v5M9 15v4', server: 'M5 3h14v5H5zM5 10h14v5H5zM5 17h14v4H5zM8 5.5h1M8 12.5h1', pc: 'M3 4h18v12H3zM9 20h6M12 16v4',
    pos: 'M5 3h14v10H5zM8 13l-2 8h12l-2-8M9 7h6', printer: 'M6 9V3h12v6M5 9h14v8H5zM8 14h8v7H8z', camera: 'M3 8h12l4-3v14l-4-3H3z', ap: 'M12 20a1 1 0 1 0 0-.1M8 16a6 6 0 0 1 8 0M5 12.5a11 11 0 0 1 14 0M2 9a16 16 0 0 1 20 0',
    phone: 'M7 3h10v18H7zM10 18h4', storage: 'M4 5h16v14H4zM4 9h16M4 13h16M7 16h1', patch: 'M2 9h20v6H2zM5 12h1M8 12h1M11 12h1M14 12h1M17 12h1', box: 'M4 4h16v16H4z',
    bolt: 'M13 2L4 14h7l-1 8 9-12h-7z', gen: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM14 9h-4v6h4v-3h-2', ats: 'M4 7h6M4 17h6M10 7l6 5M16 12h4', db: 'M5 3h14v18H5zM8 7h8M8 11h8M8 15h8',
    ups: 'M4 6h14v12H4zM18 10h2v4h-2M10 8l-3 5h4l-2 4', batt: 'M3 7h16v10H3zM19 10h2v4h-2M6 12h4M8 10v4M13 12h3', pdu: 'M3 9h18v6H3zM6 12h1M10 12h1M14 12h1M18 12h1', spd: 'M12 2v5M12 17v5M8 7h8v10H8zM13 9l-3 4h4l-3 4', sun: 'M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10zM12 1v3M12 20v3M1 12h3M20 12h3', note: 'M5 4h14v16H5zM8 8h8M8 12h8M8 16h5', iot: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v4M12 18v4M2 12h4M18 12h4' };
  const T = (k, l, c, i, kinds, std) => ({ k, l, c, i, kinds, std: std || (kinds.includes('N') ? 'Network icon (Cisco convention)' : 'IEC 60617') });
  const TYPES = [
    T('INTERNET', 'Internet / ISP', 'wan', 'cloud', 'N'), T('MODEM', 'Fibre / 4G modem', 'wan', 'router', 'N'), T('CLOUD', 'Cloud service', 'wan', 'cloud', 'N'),
    T('ROUTER', 'Router', 'net', 'router', 'NP'), T('FIREWALL', 'Firewall', 'sec', 'firewall', 'NP'), T('CORE', 'Core / layer-3 switch', 'net', 'switch', 'NP'), T('SWITCH', 'Switch', 'net', 'switch', 'NP'), T('POE', 'PoE switch', 'net', 'switch', 'NP'),
    T('AP', 'Wi-Fi access point', 'net', 'ap', 'NP'), T('SERVER', 'Server', 'srv', 'server', 'NP'), T('NAS', 'NAS / storage', 'srv', 'storage', 'NP'), T('PATCH', 'Patch panel', 'pas', 'patch', 'N', 'ISO/IEC 11801 distributor'),
    T('PC', 'PC / laptop', 'end', 'pc', 'NP'), T('POS', 'POS terminal', 'end', 'pos', 'NP'), T('PRINTER', 'Printer', 'end', 'printer', 'NP'), T('PHONE', 'IP phone', 'end', 'phone', 'NP'),
    T('CCTV', 'CCTV camera', 'sec', 'camera', 'NP'), T('NVR', 'NVR / DVR', 'sec', 'storage', 'NP'), T('SCALE', 'Scale / store device', 'end', 'box', 'NP'), T('IOT', 'IoT / sensor', 'end', 'iot', 'NP'),
    T('MAINS', 'Mains supply (AC)', 'src', 'bolt', 'P', 'IEC 60617 – AC source'), T('GEN', 'Generator', 'src', 'gen', 'P', 'IEC 60617 – AC generator G~'), T('SOLAR', 'Solar PV / inverter', 'src', 'sun', 'P', 'IEC 60617 – photovoltaic generator'),
    T('TRANSFORMER', 'Transformer', 'src', 'box', 'P', 'IEC 60617 – two-winding transformer'), T('METER', 'Energy meter (kWh)', 'pwr', 'box', 'P', 'IEC 60617 – integrating meter'),
    T('ATS', 'ATS / changeover', 'pwr', 'ats', 'P', 'IEC 60617 – two-way (changeover) contact'), T('BREAKER', 'Circuit breaker (MCB / MCCB)', 'pwr', 'box', 'P', 'IEC 60617 – circuit breaker'),
    T('DB', 'Distribution board', 'pwr', 'db', 'P', 'IEC 60617 – busbar with outgoing ways'), T('SPD', 'Surge protector (SPD)', 'pwr', 'spd', 'P', 'IEC 60617 – surge arrester · IEC 61643'), T('UPS', 'UPS (double conversion)', 'ups', 'ups', 'P', 'IEC 60617 – rectifier + inverter · IEC 62040'),
    T('BATT', 'Battery bank', 'ups', 'batt', 'P', 'IEC 60617 – battery of cells'), T('PDU', 'PDU / socket outlets', 'pwr', 'pdu', 'P', 'IEC 60617 – socket outlets'), T('EARTH', 'Earth / ground bar', 'pwr', 'box', 'P', 'IEC 60417-5017 – earth'),
    T('DEVICE', 'Other device (load)', 'end', 'box', 'P', 'IEC 60617 – equipment (load)'), T('ZONE', 'Zone / rack (box)', 'pas', 'box', 'NP', 'Boundary (ISO 128 dashed line)'), T('NOTE', 'Text note', 'pas', 'note', 'NP', '')];
  const typeOf = k => TYPES.find(t => t.k === k) || TYPES.find(t => t.k === 'DEVICE');
  const LINKS = {
    NETWORK: [['CAT6', 'Copper (Cat6 / Cat6A)', '#0B6E4F', ''], ['FIBRE', 'Fibre', '#E07A00', ''], ['POE', 'PoE (power over Ethernet)', '#5B3FA0', ''], ['WIFI', 'Wi-Fi', '#1B5B9E', '6 4'], ['WAN', 'WAN / internet', '#1B5B9E', ''], ['VPN', 'VPN tunnel', '#B42318', '2 4']],
    POWER: [['POWER', 'Power cable', '#9A5B00', ''], ['UPSOUT', 'UPS-protected output', '#00843E', ''], ['BACKUP', 'Standby / backup feed', '#B42318', '6 4'], ['DC', 'DC / battery', '#5B3FA0', '']],
  };
  const linkStyle = (kind, t) => (LINKS[kind].find(x => x[0] === t) || LINKS[kind][0]);
  const NW = 150, NH = 54, GRID = 10, snap = v => Math.round(v / GRID) * GRID;

  /* ---------------------------------------------------------------- rendering (editor and export use the same drawing) */
  function nodeSvg(n, selected, from) {
    const t = typeOf(n.type), c = CAT[t.c];
    if (n.type === 'ZONE') {
      const w = num(n.w) || 320, h = num(n.h) || 200;
      return `<g data-node="${esc(n.id)}" transform="translate(${n.x},${n.y})" style="cursor:move"><rect width="${w}" height="${h}" rx="10" fill="#F4F8F5" fill-opacity=".55" stroke="${selected ? '#1B5B9E' : '#6b7a72'}" stroke-width="${selected ? 2.5 : 1.5}" stroke-dasharray="8 5"/>
        <text x="10" y="18" font-size="12" font-weight="700" fill="#3d4a43">${esc(n.label || 'Zone')}</text>${n.sub ? `<text x="10" y="33" font-size="10.5" fill="#55635b">${esc(n.sub)}</text>` : ''}${selected ? `<rect data-resize="${esc(n.id)}" x="${w - 10}" y="${h - 10}" width="14" height="14" fill="#1B5B9E" style="cursor:nwse-resize"/>` : ''}</g>`;
    }
    if (n.type === 'NOTE') return `<g data-node="${esc(n.id)}" transform="translate(${n.x},${n.y})" style="cursor:move"><rect x="-4" y="-14" width="${Math.max(60, String(n.label || '').length * 7 + 8)}" height="${n.sub ? 34 : 20}" fill="${selected ? '#E8F0FA' : 'transparent'}" stroke="${selected ? '#1B5B9E' : 'none'}"/><text font-size="12" font-style="italic" fill="#1d2a24">${esc(n.label || 'Note')}</text>${n.sub ? `<text y="14" font-size="10.5" fill="#55635b">${esc(n.sub)}</text>` : ''}</g>`;
    const lab = String(n.label || t.l), sub = String(n.sub || t.l);
    return `<g data-node="${esc(n.id)}" transform="translate(${n.x},${n.y})" style="cursor:move">
      <rect width="${NW}" height="${NH}" rx="9" fill="#fff" stroke="${from ? '#E07A00' : selected ? '#1B5B9E' : c}" stroke-width="${selected || from ? 3 : 1.8}"/><rect width="8" height="${NH}" rx="4" fill="${c}"/>
      ${symbol(t.k, c, 12, 11, 32)}
      <text x="48" y="23" font-size="12" font-weight="700" fill="#1d2a24">${esc(lab.length > 14 ? lab.slice(0, 13) + '…' : lab)}</text>
      <text x="48" y="40" font-size="10" fill="#55635b">${esc(sub.length > 18 ? sub.slice(0, 17) + '…' : sub)}</text>${n.ref && n.ref.id ? `<circle cx="${NW - 9}" cy="9" r="4" fill="${c}"><title>Linked to the register</title></circle>` : ''}</g>`;
  }
  const centre = n => n.type === 'ZONE' ? { x: n.x + (num(n.w) || 320) / 2, y: n.y + (num(n.h) || 200) / 2 } : n.type === 'NOTE' ? { x: n.x + 20, y: n.y } : { x: n.x + NW / 2, y: n.y + NH / 2 };
  function edge(n, toward) { // point on the node border in the direction of another point
    const c = centre(n); if (n.type === 'NOTE' || n.type === 'ZONE') return c;
    const dx = toward.x - c.x, dy = toward.y - c.y; if (!dx && !dy) return c;
    const sx = (NW / 2) / Math.abs(dx || 1e-9), sy = (NH / 2) / Math.abs(dy || 1e-9), s = Math.min(sx, sy);
    return { x: c.x + dx * s, y: c.y + dy * s };
  }
  function linkSvg(kind, l, nodes, selected) {
    const a = nodes.find(n => n.id === l.from), b = nodes.find(n => n.id === l.to); if (!a || !b) return '';
    const st = linkStyle(kind, l.type), p1 = edge(a, centre(b)), p2 = edge(b, centre(a)), mx = (p1.x + p2.x) / 2, my = (p1.y + p2.y) / 2;
    return `<g data-link="${esc(l.id)}" style="cursor:pointer"><line x1="${p1.x}" y1="${p1.y}" x2="${p2.x}" y2="${p2.y}" stroke="transparent" stroke-width="12"/><line x1="${p1.x}" y1="${p1.y}" x2="${p2.x}" y2="${p2.y}" stroke="${selected ? '#1B5B9E' : st[2]}" stroke-width="${selected ? 3.5 : 2.2}" ${st[3] ? `stroke-dasharray="${st[3]}"` : ''} marker-end="url(#arr-${esc(l.type || 'x')})"/>
      ${l.label ? `<rect x="${mx - String(l.label).length * 3.2 - 4}" y="${my - 9}" width="${String(l.label).length * 6.4 + 8}" height="15" rx="3" fill="#fff" stroke="${st[2]}" stroke-width=".8"/><text x="${mx}" y="${my + 2}" font-size="10" text-anchor="middle" fill="#1d2a24">${esc(l.label)}</text>` : ''}</g>`;
  }
  /** Area actually drawn on (for printing: the sheet shows the drawing, not the empty canvas). */
  function bounds(d) {
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    d.nodes.forEach(n => {
      const w = n.type === 'ZONE' ? num(n.w) || 320 : n.type === 'NOTE' ? Math.max(60, String(n.label || '').length * 7 + 8) : NW;
      const h = n.type === 'ZONE' ? num(n.h) || 200 : n.type === 'NOTE' ? 34 : NH, y = n.type === 'NOTE' ? n.y - 14 : n.y;
      x0 = Math.min(x0, n.x); y0 = Math.min(y0, y); x1 = Math.max(x1, n.x + w); y1 = Math.max(y1, y + h);
    });
    if (x0 > x1) return { x: 0, y: 0, w: num(d.width) || 1400, h: num(d.height) || 900 };
    return { x: x0 - 24, y: y0 - 24, w: x1 - x0 + 48, h: y1 - y0 + 48 };
  }
  function svgDoc(d, opts) {
    opts = opts || {}; const kind = d.kind, W = num(d.width) || 1400, H = num(d.height) || 900;
    if (opts.fit) {
      const b = bounds(d);
      const body = `${d.nodes.filter(n => n.type === 'ZONE').map(n => nodeSvg(n, false)).join('')}${d.links.map(l => linkSvg(kind, l, d.nodes, false)).join('')}${d.nodes.filter(n => n.type !== 'ZONE').map(n => nodeSvg(n, false)).join('')}`;
      const marks = LINKS[kind].map(x => `<marker id="arr-${x[0]}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="${kind === 'POWER' ? 7 : 0.01}" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" fill="${x[2]}"/></marker>`).join('') + '<marker id="arr-x" viewBox="0 0 10 10" refX="9" refY="5" markerWidth=".01" markerHeight=".01"><path d="M0 0"/></marker>';
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${b.x} ${b.y} ${b.w} ${b.h}" width="100%" height="100%" preserveAspectRatio="xMidYMid meet" style="font-family:Arial,Helvetica,sans-serif" role="img" aria-label="${esc(d.name)}"><defs>${marks}</defs>${body}</svg>`;
    }
    const marks = LINKS[kind].map(x => `<marker id="arr-${x[0]}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="${kind === 'POWER' ? 7 : 0.01}" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" fill="${x[2]}"/></marker>`).join('') + '<marker id="arr-x" viewBox="0 0 10 10" refX="9" refY="5" markerWidth=".01" markerHeight=".01"><path d="M0 0"/></marker>';
    const zones = d.nodes.filter(n => n.type === 'ZONE'), rest = d.nodes.filter(n => n.type !== 'ZONE');
    const S = opts.sel || {};
    const legend = opts.legend ? `<g transform="translate(16,${H - 30})"><rect x="-8" y="-16" width="${LINKS[kind].length * 170 + 10}" height="28" rx="6" fill="#fff" stroke="#b7cbbf"/>${LINKS[kind].map((x, i) => `<line x1="${i * 170}" y1="-2" x2="${i * 170 + 30}" y2="-2" stroke="${x[2]}" stroke-width="2.5" ${x[3] ? `stroke-dasharray="${x[3]}"` : ''}/><text x="${i * 170 + 36}" y="2" font-size="10.5">${esc(x[1])}</text>`).join('')}</g>` : '';
    const title = opts.title ? `<text x="16" y="24" font-size="15" font-weight="700" fill="#0B4F2C">${esc(d.name)}</text><text x="16" y="42" font-size="11" fill="#55635b">${esc(nm('locations', d.locationId))} · ${kind === 'NETWORK' ? 'Network' : 'Power'} diagram · saved ${esc(fdt(d.modifiedDate || d.createdDate))}</text>` : '';
    return `<svg xmlns="http://www.w3.org/2000/svg" ${opts.id ? `id="${opts.id}"` : ''} viewBox="0 0 ${W} ${H}" width="${opts.width || W}" ${opts.width ? '' : `height="${H}"`} style="font-family:Segoe UI,Arial,sans-serif;background:#fff;${opts.style || ''}" role="img" aria-label="${esc(d.name)}"><defs>${marks}${opts.grid ? '<pattern id="elvgrid" width="20" height="20" patternUnits="userSpaceOnUse"><path d="M20 0H0V20" fill="none" stroke="#e4ece7" stroke-width="1"/></pattern>' : ''}</defs>
      <rect width="${W}" height="${H}" fill="${opts.grid ? 'url(#elvgrid)' : '#fff'}"/>${title}${zones.map(n => nodeSvg(n, S.type === 'node' && S.id === n.id)).join('')}${d.links.map(l => linkSvg(kind, l, d.nodes, S.type === 'link' && S.id === l.id)).join('')}${rest.map(n => nodeSvg(n, S.type === 'node' && S.id === n.id, opts.from === n.id)).join('')}${legend}</svg>`;
  }

  /* ---------------------------------------------------------------- list of diagrams */
  const diagrams = kind => N().scoped(list('elvDiagrams')).filter(d => d.kind === kind && d.status !== 'RETIRED');
  const tabKey = kind => kind === 'NETWORK' ? 'ndiagrams' : 'pdiagrams';
  function listTab(kind) {
    const rows = diagrams(kind).sort((a, b) => nm('locations', a.locationId).localeCompare(nm('locations', b.locationId)) || a.name.localeCompare(b.name));
    return `<div class="panel"><div class="pb" style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">${can() ? `<button class="btn pri" onclick="elvNew('${kind}')">${ic('plus')}New ${kind === 'NETWORK' ? 'network' : 'power'} diagram</button>` : ''}<button class="btn" onclick="elvPack()">Print site architecture pack</button>
      <span class="small muted">Drag components from the palette, connect them, label ports and outlets, and link each item to the register. Every saved version is kept.${kind === 'POWER' ? ' The automatic power diagram (previous tab) is always up to date from the UPS register.' : ''}</span></div>
      ${table([{ h: 'Diagram', f: d => `<b>${esc(d.name)}</b>${d.notes ? `<div class="small muted">${esc(d.notes)}</div>` : ''}` }, { h: 'Location', f: d => esc(nm('locations', d.locationId)) }, { h: 'Items', num: 1, f: d => (d.nodes || []).length }, { h: 'Connections', num: 1, f: d => (d.links || []).length }, { h: 'Last saved', f: d => esc(fdt(d.modifiedDate || d.createdDate)) + `<div class="small muted">${esc(userName(d.modifiedBy || d.createdBy))}</div>` },
        { h: '', f: d => `<button class="btn sm pri" onclick="stop(event);netGo('${tabKey(kind)}',{d:'${d.id}'})">${can() ? 'Open / edit' : 'Open'}</button>${can() ? ` <button class="btn sm" onclick="stop(event);elvCopy('${d.id}')">Copy</button> <button class="btn sm" onclick="stop(event);elvRetire('${d.id}')">Retire</button>` : ''}` }], rows,
      { onRow: d => `netGo('${tabKey(kind)}',{d:'${d.id}'})`, empty: can() ? 'No diagrams yet – click New diagram (you can start from the register).' : 'No diagrams yet.' })}</div>`;
  }
  window.elvNew = function (kind) {
    if (!can()) return; const locs = N().locOptions();
    openModal(kind === 'NETWORK' ? 'New network diagram' : 'New power diagram', `<div class="fgrid"><div><label class="f" for="edLoc">Location *</label><select class="inp" id="edLoc"><option value="">Choose…</option>${opt(locs, N().defLoc())}</select></div>
      <div><label class="f" for="edName">Name *</label><input class="inp" id="edName" placeholder="${kind === 'NETWORK' ? 'e.g. Kollupitiya – LAN and CCTV' : 'e.g. Kollupitiya – power and UPS'}"></div>
      <div class="full"><label class="f">Start with</label><label class="chk"><input type="radio" name="edStart" value="REG" checked> A first version drawn from the register (${kind === 'NETWORK' ? 'IP addresses and their switches' : 'UPS units, their input and devices'})</label><label class="chk"><input type="radio" name="edStart" value="BLANK"> An empty canvas</label></div></div>`,
    [{ label: 'Cancel' }, { label: 'Create', cls: 'pri', onClick: ov => {
      const loc = ov.querySelector('#edLoc').value, name = ov.querySelector('#edName').value.trim() || (kind === 'NETWORK' ? 'Network' : 'Power') + ' – ' + nm('locations', loc);
      if (!loc) throw new Error('Choose the location.');
      const start = ov.querySelector('input[name=edStart]:checked').value;
      const g = start === 'REG' ? (kind === 'NETWORK' ? genNetwork(loc) : genPower(loc)) : { nodes: [], links: [] };
      const d = stamp({ id: uid('ELD'), kind, locationId: loc, name, notes: '', width: Math.max(1400, g.width || 0), height: Math.max(900, g.height || 0), nodes: g.nodes, links: g.links, status: 'ACTIVE' }, true);
      list('elvDiagrams').push(d); AuditService.log('ELV_DIAGRAM_CREATED', 'elvDiagrams', d.id, d.name + ' (' + d.nodes.length + ' items)', loc); saveDB();
      setTimeout(() => netGo(tabKey(kind), { d: d.id }), 0);
    } }]);
  };
  window.elvCopy = function (id) { const s = list('elvDiagrams').find(x => x.id === id); if (!s || !can()) return; const d = stamp(Object.assign(JSON.parse(JSON.stringify(s)), { id: uid('ELD'), name: s.name + ' (copy)' }), true); list('elvDiagrams').push(d); AuditService.log('ELV_DIAGRAM_CREATED', 'elvDiagrams', d.id, 'Copy of ' + s.name, d.locationId); saveDB(); render(); };
  window.elvRetire = function (id) { const d = list('elvDiagrams').find(x => x.id === id); if (!d || !can()) return; confirmDlg('Retire the diagram "' + d.name + '"? It stays in the change history.', () => { d.status = 'RETIRED'; stamp(d); AuditService.log('ELV_DIAGRAM_RETIRED', 'elvDiagrams', d.id, d.name, d.locationId); saveDB(); render(); }, { danger: 1, yes: 'Retire' }); };

  /* ---------------------------------------------------------------- first version from the register */
  const ROLE_TYPE = { ROUTER: 'ROUTER', FIREWALL: 'FIREWALL', SWITCH: 'SWITCH', AP: 'AP', SERVER: 'SERVER', NAS: 'NAS', PC: 'PC', POS: 'POS', PRINTER: 'PRINTER', CCTV: 'CCTV', NVR: 'NVR', PHONE: 'PHONE', SCALE: 'SCALE', IOT: 'IOT', UPS: 'UPS', OTHER: 'DEVICE' };
  const nid = () => uid('N').slice(-8);
  function genNetwork(loc) {
    const ips = N().ipsOf(loc), nodes = [], links = [], add = (type, label, sub, ref) => { const n = { id: nid(), type, x: 0, y: 0, label, sub, ref }; nodes.push(n); return n; };
    const link = (a, b, type, label) => { if (a && b && a !== b) links.push({ id: nid(), from: a.id, to: b.id, type, label: label || '' }); };
    const inet = add('INTERNET', 'Internet', 'ISP link');
    const byRole = r => ips.filter(x => x.role === r).map(x => ({ x, n: add(ROLE_TYPE[x.role] || 'DEVICE', x.hostname || x.ip, x.ip, { c: 'ipAddresses', id: x.id }) }));
    const routers = byRole('ROUTER'), fws = byRole('FIREWALL'), sws = byRole('SWITCH');
    const rest = ips.filter(x => !['ROUTER', 'FIREWALL', 'SWITCH'].includes(x.role)).map(x => ({ x, n: add(ROLE_TYPE[x.role] || 'DEVICE', x.hostname || x.ip, x.ip, { c: 'ipAddresses', id: x.id }) }));
    const edgeDev = (routers[0] || fws[0]); link(inet, edgeDev && edgeDev.n, 'WAN', 'WAN');
    if (routers[0] && fws[0]) link(routers[0].n, fws[0].n, 'CAT6');
    const core = (fws[0] || routers[0] || {}).n;
    sws.forEach(s => link(core, s.n, 'CAT6', s.x.switchPort || ''));
    rest.forEach(r => { const port = String(r.x.switchPort || ''); const sw = sws.find(s => s.x.hostname && port.toLowerCase().includes(String(s.x.hostname).toLowerCase())) || sws[0]; link(sw ? sw.n : core, r.n, r.x.role === 'AP' || r.x.role === 'CCTV' || r.x.role === 'PHONE' ? 'POE' : 'CAT6', (sw && sw.x.hostname ? port.split(sw.x.hostname).join('') : port).trim()); });
    // tiers top to bottom
    const tiers = [[inet], routers.map(r => r.n), fws.map(r => r.n), sws.map(r => r.n), rest.filter(r => ['SERVER', 'NAS', 'NVR'].includes(r.x.role)).map(r => r.n), rest.filter(r => !['SERVER', 'NAS', 'NVR'].includes(r.x.role)).map(r => r.n)].filter(t => t.length);
    const PER = 7, rows = []; tiers.forEach(t => { for (let i = 0; i < t.length; i += PER) rows.push(t.slice(i, i + PER)); });
    const maxW = Math.max(190, ...rows.map(r => r.length * 190)); let y = 40;
    rows.forEach(row => { const w = row.length * 190; row.forEach((n, j) => { n.x = snap(30 + j * 190 + (maxW - w) / 2); n.y = y; }); y += 110; });
    return { nodes, links, width: Math.max(1400, maxW + 80), height: Math.max(900, y + 80) };
  }
  function genPower(loc) {
    const ups = N().upsOf(loc), nodes = [], links = [], add = (type, label, sub, ref, x, y) => { const n = { id: nid(), type, x, y, label, sub, ref }; nodes.push(n); return n; };
    const link = (a, b, type, label) => { if (a && b && a !== b) links.push({ id: nid(), from: a.id, to: b.id, type, label: label || '' }); };
    const needMains = ups.some(u => ['MAINS', 'MAINS_GEN'].includes(u.source)), needGen = ups.some(u => ['GENERATOR', 'MAINS_GEN'].includes(u.source));
    const mains = needMains ? add('MAINS', 'Mains supply', 'Utility (CEB / LECO)', null, 40, 80) : null, gen = needGen ? add('GEN', 'Generator', 'Standby', null, 40, 240) : null;
    const ats = mains && gen ? add('ATS', 'ATS / changeover', 'Automatic transfer', null, 240, 160) : null;
    if (ats) { link(mains, ats, 'POWER'); link(gen, ats, 'BACKUP'); }
    let y = 60; const un = new Map();
    ups.forEach(u => { const n = add('UPS', u.name, `${num(u.capacityVA)} VA · ${N().upsPct(u)}% load`, { c: 'upsUnits', id: u.id }, 460, y); un.set(u.id, n);
      (u.loads || []).forEach((l, i) => { const r = l.kind === 'IP' ? list('ipAddresses').find(x => x.id === l.refId) : null, a = l.kind === 'ASSET' ? Q.get('items', l.refId) : null;
        const d = add(r ? ROLE_TYPE[r.role] || 'DEVICE' : 'DEVICE', r ? (r.hostname || r.ip) : a ? a.tag : (l.name || 'Device'), `${num(l.watts)} W`, r ? { c: 'ipAddresses', id: r.id } : a ? { c: 'items', id: a.id } : null, 720, y + i * 70);
        link(n, d, 'UPSOUT', l.outlet ? 'outlet ' + l.outlet : ''); });
      y += Math.max(120, (u.loads || []).length * 70 + 40); });
    ups.forEach(u => { const n = un.get(u.id); if (u.source === 'UPS') link(un.get(u.parentUpsId), n, 'UPSOUT', 'feeds');
      else if (ats) link(ats, n, 'POWER'); else if (u.source === 'GENERATOR') link(gen, n, 'POWER'); else link(mains, n, 'POWER'); });
    return { nodes, links, width: 1400, height: Math.max(900, y + 60) };
  }

  /* ---------------------------------------------------------------- the editor */
  let E = null; // { id, d (working copy), sel, mode, from, linkType, dirty, zoom }
  function editor(id) {
    const src = list('elvDiagrams').find(x => x.id === id);
    if (!src) return '<div class="alert err">Diagram not found.</div>';
    if (!E || E.id !== id) E = { id, d: JSON.parse(JSON.stringify(src)), sel: {}, mode: 'select', from: null, linkType: LINKS[src.kind][0][0], dirty: false, zoom: 1 };
    const d = E.d, edit = can(), kind = d.kind;
    const palette = TYPES.filter(t => t.kinds.includes(kind === 'NETWORK' ? 'N' : 'P')).sort((a, b) => kind === 'POWER' ? (a.kinds === 'P' ? 0 : 1) - (b.kinds === 'P' ? 0 : 1) : 0);
    setTimeout(wire, 0);
    return pageHead(d.name, `${esc(nm('locations', d.locationId))} · ${kind === 'NETWORK' ? 'network' : 'power'} diagram${edit ? ' – drag components, use Connect to draw cables, click an item to edit it.' : ''}`,
      `${edit ? `<span id="edDirty" class="badge" style="${E.dirty ? '' : 'display:none'}">Unsaved changes</span><button class="btn pri" onclick="elvSave()">Save</button>` : ''}<button class="btn" onclick="elvSvg()">${ic('download')}Picture (SVG)</button><button class="btn" onclick="elvPrint()">Print</button><button class="btn" onclick="elvBack()">Back to the list</button>`) +
      `<style>.ed-wrap{display:grid;grid-template-columns:${edit ? '180px ' : ''}minmax(0,1fr) 260px;gap:10px;align-items:start}.ed-pal{max-height:72vh;overflow:auto;border:1px solid var(--line);border-radius:8px;padding:6px}.ed-pal button{display:flex;align-items:center;gap:6px;width:100%;border:0;background:none;padding:5px 6px;border-radius:6px;cursor:pointer;color:var(--ink);font:inherit;font-size:12.5px;text-align:left}.ed-pal button:hover{background:var(--line)}.ed-pal svg{flex:none;background:#fff;border-radius:5px;padding:1px}
        .ed-can{overflow:auto;max-height:72vh;border:1px solid var(--line);border-radius:8px;background:#fff;touch-action:none}.ed-props{border:1px solid var(--line);border-radius:8px;padding:10px;max-height:72vh;overflow:auto}.ed-tool{display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-bottom:8px}.ed-tool .on{background:var(--green);color:#fff;border-color:var(--green)}
        @media (max-width:1000px){.ed-wrap{grid-template-columns:1fr}.ed-pal{max-height:none;display:flex;flex-wrap:wrap}.ed-pal button{width:auto}}</style>
      ${edit ? `<div class="ed-tool"><button class="btn sm ${E.mode === 'select' ? 'on' : ''}" onclick="elvMode('select')">Select / move</button><button class="btn sm ${E.mode === 'connect' ? 'on' : ''}" onclick="elvMode('connect')">Connect</button>
        <select class="inp" style="max-width:220px" aria-label="Cable type" data-nosearch onchange="E_linkType(this.value)">${opt(LINKS[kind].map(x => [x[0], x[1]]), E.linkType)}</select>
        <button class="btn sm" onclick="elvDelete()">Delete selected</button><button class="btn sm" onclick="elvZoom(1.15)">Zoom +</button><button class="btn sm" onclick="elvZoom(1/1.15)">Zoom −</button><button class="btn sm" onclick="elvGrow()">Bigger canvas</button>
        <span class="small muted" id="edHint">${E.mode === 'connect' ? (E.from ? 'Now click the second item.' : 'Click the first item, then the second.') : 'Drag to move · Delete key removes the selected item.'}</span></div>` : ''}
      <div class="ed-wrap">${edit ? `<div class="ed-pal" aria-label="Components">${palette.map(t => `<button onclick="elvAdd('${t.k}')" title="Add ${esc(t.l)} – ${esc(t.std)}">${symIcon(t.k, CAT[t.c], 24)}${esc(t.l)}</button>`).join('')}</div>` : ''}
        <div class="ed-can" id="edCan">${svgDoc(d, { id: 'edSvg', grid: edit, sel: E.sel, from: E.from, width: Math.round((num(d.width) || 1400) * E.zoom) })}</div>
        <div class="ed-props" id="edProps">${propsHtml()}</div></div>`;
  }
  const redraw = () => { const c = document.getElementById('edCan'); if (!c || !E) return; const sx = c.scrollLeft, sy = c.scrollTop; c.innerHTML = svgDoc(E.d, { id: 'edSvg', grid: can(), sel: E.sel, from: E.from, width: Math.round((num(E.d.width) || 1400) * E.zoom) }); c.scrollLeft = sx; c.scrollTop = sy; wire(); };
  const dirty = () => { E.dirty = true; const b = document.getElementById('edDirty'); if (b) b.style.display = ''; };
  const refreshProps = () => { const p = document.getElementById('edProps'); if (p) p.innerHTML = propsHtml(); };
  const hint = t => { const h = document.getElementById('edHint'); if (h) h.textContent = t; };
  function refOptions(kind, loc) {
    const ips = N().ipsOf(loc).map(x => ['ipAddresses:' + x.id, 'IP ' + x.ip + ' – ' + (x.hostname || N().lbl(N().ROLES, x.role))]);
    const ups = N().upsOf(loc).map(u => ['upsUnits:' + u.id, 'UPS ' + u.name]);
    const assets = Q.list('items').filter(i => i.categoryId === 'CAT-ASSET' && i.locationId === loc && !isFinalStage(i)).map(i => ['items:' + i.id, 'Asset ' + i.tag + ' – ' + i.name]);
    return [['', '— not linked —']].concat(kind === 'POWER' ? ups.concat(ips, assets) : ips.concat(assets, ups));
  }
  function refInfo(ref) {
    if (!ref || !ref.id) return '';
    if (ref.c === 'ipAddresses') { const x = list('ipAddresses').find(r => r.id === ref.id); if (!x) return '<p class="small muted">Linked record no longer exists.</p>'; const v = list('vlans').find(y => y.id === x.vlanRef); return `<dl class="kv small"><dt>IP</dt><dd class="mono">${esc(x.ip)}</dd><dt>VLAN</dt><dd>${esc(N().vlanName(v))}</dd><dt>MAC</dt><dd class="mono">${esc(x.mac || '—')}</dd><dt>Port</dt><dd>${esc(x.switchPort || '—')}</dd></dl>`; }
    if (ref.c === 'upsUnits') { const u = list('upsUnits').find(r => r.id === ref.id); if (!u) return '<p class="small muted">Linked UPS no longer exists.</p>'; return `<dl class="kv small"><dt>Capacity</dt><dd>${num(u.capacityVA)} VA / ${N().upsW(u)} W</dd><dt>Load</dt><dd>${N().upsLoad(u)} W (${N().upsPct(u)}%)</dd><dt>Battery</dt><dd>${esc(N().batteryState(u)[1])}</dd></dl>`; }
    if (ref.c === 'items') { const a = Q.get('items', ref.id); return a ? `<dl class="kv small"><dt>Asset</dt><dd>${esc(a.tag)} ${esc(a.name)}</dd><dt>Serial</dt><dd class="mono">${esc(a.serialNo || '—')}</dd></dl>` : '<p class="small muted">Linked asset no longer exists.</p>'; }
    return '';
  }
  function propsHtml() {
    if (!E) return ''; const d = E.d, edit = can(), dis = edit ? '' : 'disabled';
    if (E.sel.type === 'node') {
      const n = d.nodes.find(x => x.id === E.sel.id); if (!n) return '';
      const types = TYPES.filter(t => t.kinds.includes(d.kind === 'NETWORK' ? 'N' : 'P')).map(t => [t.k, t.l]);
      return `<h4 style="margin:0 0 6px">${esc(typeOf(n.type).l)}</h4>
        <label class="f" for="epLabel">Name / label</label><input class="inp" id="epLabel" value="${esc(n.label || '')}" ${dis} oninput="elvProp('label',this.value)">
        <label class="f" for="epSub">Second line</label><input class="inp" id="epSub" value="${esc(n.sub || '')}" ${dis} placeholder="IP, model, watts…" oninput="elvProp('sub',this.value)">
        <label class="f" for="epType">Type</label><select class="inp" id="epType" data-nosearch ${dis} onchange="elvProp('type',this.value)">${opt(types, n.type)}</select>
        ${n.type === 'ZONE' ? `<div class="fgrid"><div><label class="f" for="epW">Width</label><input class="inp" id="epW" type="number" min="80" step="10" value="${num(n.w) || 320}" ${dis} oninput="elvProp('w',this.value)"></div><div><label class="f" for="epH">Height</label><input class="inp" id="epH" type="number" min="60" step="10" value="${num(n.h) || 200}" ${dis} oninput="elvProp('h',this.value)"></div></div>` : ''}
        ${!['ZONE', 'NOTE'].includes(n.type) ? `<label class="f" for="epRef">Linked to the register</label><select class="inp" id="epRef" data-nosearch ${dis} onchange="elvRef(this.value)">${opt(refOptions(d.kind, d.locationId), n.ref && n.ref.id ? n.ref.c + ':' + n.ref.id : '')}</select>${refInfo(n.ref)}` : ''}
        <label class="f" for="epNotes">Notes</label><textarea class="inp" id="epNotes" ${dis} oninput="elvProp('notes',this.value)">${esc(n.notes || '')}</textarea>
        <p class="small muted">Connections: ${d.links.filter(l => l.from === n.id || l.to === n.id).length}</p>${edit ? '<button class="btn sm dan" onclick="elvDelete()">Delete this item</button>' : ''}`;
    }
    if (E.sel.type === 'link') {
      const l = d.links.find(x => x.id === E.sel.id); if (!l) return '';
      const a = d.nodes.find(n => n.id === l.from), b = d.nodes.find(n => n.id === l.to);
      return `<h4 style="margin:0 0 6px">Connection</h4><p class="small" style="margin:0 0 6px">${esc(a ? a.label || typeOf(a.type).l : '?')} → ${esc(b ? b.label || typeOf(b.type).l : '?')}</p>
        <label class="f" for="elType">Type</label><select class="inp" id="elType" data-nosearch ${dis} onchange="elvLinkProp('type',this.value)">${opt(LINKS[d.kind].map(x => [x[0], x[1]]), l.type)}</select>
        <label class="f" for="elLabel">Label (port, outlet, length…)</label><input class="inp" id="elLabel" value="${esc(l.label || '')}" ${dis} placeholder="${d.kind === 'NETWORK' ? 'Gi1/0/12 · 35 m' : 'outlet 3 · 16 A'}" oninput="elvLinkProp('label',this.value)">
        ${edit ? '<div class="actions" style="margin-top:8px"><button class="btn sm" onclick="elvReverse()">Reverse direction</button><button class="btn sm dan" onclick="elvDelete()">Delete connection</button></div>' : ''}`;
    }
    const iss = checkDiagram(d);
    return `<h4 style="margin:0 0 6px">Diagram</h4>
      <label class="f" for="edN">Name</label><input class="inp" id="edN" value="${esc(d.name)}" ${dis} oninput="elvMeta('name',this.value)">
      <label class="f" for="edNotes">Notes</label><textarea class="inp" id="edNotes" ${dis} oninput="elvMeta('notes',this.value)">${esc(d.notes || '')}</textarea>
      <details style="margin-top:8px" ${d.drawingNo ? '' : 'open'}><summary class="small" style="cursor:pointer;font-weight:600">Drawing title block (ISO 7200)</summary>
        <div class="fgrid" style="grid-template-columns:1fr 1fr;gap:6px 8px;margin-top:6px">
        <div class="full"><label class="f" for="edDno">Drawing no.</label><input class="inp" id="edDno" value="${esc(d.drawingNo || defaultDrawingNo(d))}" ${dis} oninput="elvMeta('drawingNo',this.value)"></div>
        <div><label class="f" for="edRev">Revision</label><input class="inp" id="edRev" value="${esc(d.revision || 'A')}" maxlength="6" ${dis} oninput="elvMeta('revision',this.value)"></div>
        <div><label class="f" for="edSt">Status</label><select class="inp" id="edSt" data-nosearch ${dis} onchange="elvMeta('docStatus',this.value)">${opt(DOC_STATUS, d.docStatus || 'DRAFT')}</select></div>
        <div><label class="f" for="edChk">Checked by</label><input class="inp" id="edChk" value="${esc(d.checkedBy || '')}" ${dis} oninput="elvMeta('checkedBy',this.value)"></div>
        <div><label class="f" for="edApp">Approved by</label><input class="inp" id="edApp" value="${esc(d.approvedBy || '')}" ${dis} oninput="elvMeta('approvedBy',this.value)"></div></div></details>
      <p class="small">${d.nodes.length} items · ${d.links.length} connections</p>
      ${iss.length ? `<div class="alert warn small" style="margin:6px 0">${iss.map(esc).join('<br>')}</div>` : '<p class="small muted">No obvious gaps.</p>'}
      <p class="small muted">Click an item or a connection to edit it.</p>`;
  }
  function checkDiagram(d) {
    const out = [], linked = new Set(d.links.flatMap(l => [l.from, l.to]));
    const loose = d.nodes.filter(n => !['ZONE', 'NOTE'].includes(n.type) && !linked.has(n.id)); if (loose.length) out.push(loose.length + ' item(s) not connected.');
    const gone = d.nodes.filter(n => n.ref && n.ref.id && !(n.ref.c === 'items' ? Q.get('items', n.ref.id) : list(n.ref.c).find(x => x.id === n.ref.id))); if (gone.length) out.push(gone.length + ' item(s) linked to records that no longer exist.');
    if (d.kind === 'NETWORK') { const ips = N().ipsOf(d.locationId), shown = new Set(d.nodes.filter(n => n.ref && n.ref.c === 'ipAddresses').map(n => n.ref.id)); const miss = ips.filter(x => !shown.has(x.id)).length; if (miss) out.push(miss + ' recorded IP device(s) of this location are not on the diagram.'); }
    else { const ups = N().upsOf(d.locationId), shown = new Set(d.nodes.filter(n => n.ref && n.ref.c === 'upsUnits').map(n => n.ref.id)); const miss = ups.filter(u => !shown.has(u.id)).length; if (miss) out.push(miss + ' recorded UPS unit(s) of this location are not on the diagram.'); }
    return out;
  }
  window.elvDirty = () => dirty();
  window.elvMeta = (k, v) => { if (!E || !can()) return; E.d[k] = v; dirty(); };
  window.E_linkType = v => { if (E) E.linkType = v; };
  window.elvMode = m => { if (!E) return; E.mode = m; E.from = null; render(); };
  window.elvZoom = f => { if (!E) return; E.zoom = Math.min(2.5, Math.max(0.4, E.zoom * f)); redraw(); };
  window.elvGrow = () => { if (!E) return; E.d.width = (num(E.d.width) || 1400) + 400; E.d.height = (num(E.d.height) || 900) + 300; dirty(); redraw(); };
  window.elvAdd = function (type) {
    if (!E || !can()) return; const c = document.getElementById('edCan');
    const x = snap(((c ? c.scrollLeft : 0) + 60) / E.zoom + Math.random() * 40), y = snap(((c ? c.scrollTop : 0) + 60) / E.zoom + Math.random() * 40);
    const t = typeOf(type), n = { id: nid(), type, x, y, label: type === 'NOTE' ? 'Note' : type === 'ZONE' ? 'Zone' : t.l, sub: '', ref: null };
    if (type === 'ZONE') { n.w = 320; n.h = 200; }
    E.d.nodes.push(n); E.sel = { type: 'node', id: n.id }; dirty(); redraw(); refreshProps();
  };
  window.elvProp = function (k, v) { if (!E || !can()) return; const n = E.d.nodes.find(x => x.id === E.sel.id); if (!n) return; n[k] = ['w', 'h'].includes(k) ? Math.max(60, num(v)) : v; dirty(); redraw(); if (k === 'type') refreshProps(); };
  window.elvRef = function (v) {
    if (!E || !can()) return; const n = E.d.nodes.find(x => x.id === E.sel.id); if (!n) return;
    const [c, id] = v.split(':'); n.ref = id ? { c, id } : null;
    if (id && c === 'ipAddresses') { const x = list('ipAddresses').find(r => r.id === id); if (x) { n.label = x.hostname || x.ip; n.sub = x.ip; if (ROLE_TYPE[x.role] && TYPES.find(t => t.k === ROLE_TYPE[x.role] && t.kinds.includes(E.d.kind === 'NETWORK' ? 'N' : 'P'))) n.type = ROLE_TYPE[x.role]; } }
    if (id && c === 'upsUnits') { const u = list('upsUnits').find(r => r.id === id); if (u) { n.label = u.name; n.sub = num(u.capacityVA) + ' VA'; if (E.d.kind === 'POWER') n.type = 'UPS'; } }
    if (id && c === 'items') { const a = Q.get('items', id); if (a) { n.label = a.tag; n.sub = a.name; } }
    dirty(); redraw(); refreshProps();
  };
  window.elvLinkProp = function (k, v) { if (!E || !can()) return; const l = E.d.links.find(x => x.id === E.sel.id); if (!l) return; l[k] = v; dirty(); redraw(); };
  window.elvReverse = function () { const l = E && E.d.links.find(x => x.id === E.sel.id); if (!l) return; [l.from, l.to] = [l.to, l.from]; dirty(); redraw(); };
  window.elvDelete = function () {
    if (!E || !can() || !E.sel.id) return;
    if (E.sel.type === 'node') { E.d.nodes = E.d.nodes.filter(n => n.id !== E.sel.id); E.d.links = E.d.links.filter(l => l.from !== E.sel.id && l.to !== E.sel.id); }
    else E.d.links = E.d.links.filter(l => l.id !== E.sel.id);
    E.sel = {}; dirty(); redraw(); refreshProps();
  };
  window.elvSave = function () {
    if (!E || !can()) return; const d = list('elvDiagrams').find(x => x.id === E.id); if (!d) return;
    if (!String(E.d.name || '').trim()) { toast('Give the diagram a name.', 'warn'); return; }
    Object.assign(d, { name: E.d.name.trim(), notes: E.d.notes || '', nodes: E.d.nodes, links: E.d.links, width: E.d.width, height: E.d.height,
      drawingNo: String(E.d.drawingNo || defaultDrawingNo(E.d)).trim(), revision: String(E.d.revision || 'A').trim(), docStatus: E.d.docStatus || 'DRAFT', checkedBy: E.d.checkedBy || '', approvedBy: E.d.approvedBy || '' });
    stamp(d); AuditService.log('ELV_DIAGRAM_SAVED', 'elvDiagrams', d.id, `${d.name}: ${d.nodes.length} items, ${d.links.length} connections`, d.locationId); saveDB();
    E.d = JSON.parse(JSON.stringify(d)); E.dirty = false; const b = document.getElementById('edDirty'); if (b) b.style.display = 'none'; toast('Diagram saved.');
  };
  window.elvBack = function () { if (E && E.dirty && !window.confirm('Leave without saving the changes to this diagram?')) return; const k = E ? E.d.kind : 'NETWORK'; E = null; netGo(tabKey(k), {}); };
  const exportSvg = () => svgDoc(E.d, { title: true, legend: true });
  window.elvSvg = function () { if (!E) return; saveFile(String(E.d.name).replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_') + '.svg', exportSvg(), 'image/svg+xml'); };
  window.elvPrint = function () { if (!E) return; printDialog(E.d.name, paper => printSheets([diagramSheet(E.d)], paper, E.d.name)); };

  /* ---------------------------------------------------------------- engineering print: ISO 5457 sheet, ISO 7200 title block, symbol legend
     Every sheet is A3 landscape (420 × 297 mm; A4 prints the same sheet scaled to 71 %): frame with a 20 mm filing margin, grid
     reference zones 1–8 / A–F, symbol legend bottom left and the title block (180 mm wide) bottom right. */
  const DOC_STATUS = [['DRAFT', 'Draft'], ['FOR_REVIEW', 'For review'], ['APPROVED', 'Approved / issued'], ['AS_BUILT', 'As-built']];
  const locCode = loc => { const l = byId('locations', loc); return String((l && (l.code || l.name)) || 'LOC').toUpperCase().replace(/[^A-Z0-9]+/g, '').slice(0, 8) || 'LOC'; };
  function defaultDrawingNo(d) {
    const same = list('elvDiagrams').filter(x => x.kind === d.kind && x.locationId === d.locationId).sort((a, b) => String(a.createdDate).localeCompare(String(b.createdDate)));
    const i = same.findIndex(x => x.id === d.id);
    return `SPAR-ELV-${locCode(d.locationId)}-${d.kind === 'NETWORK' ? 'NW' : 'PW'}-${String(i < 0 ? 0 : i + 1).padStart(2, '0')}`;
  }
  const orgName = () => (DB.settings && (DB.settings.orgName || DB.settings.organisation)) || 'SPAR Sri Lanka';
  const clip = (s, n) => { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, Math.max(1, n - 1)) + '…' : s; };
  const STD_LINE = { NETWORK: 'Symbols: Cisco icon convention · ISO/IEC 11801 · TIA-606 labels', POWER: 'Symbols: IEC 60617 / IEC 60417 · IEC 62040 UPS', PACK: 'ISO 7200 · ISO 5457 · IEC 60617 · ISO/IEC 11801' };
  function cell(x, y, w, h, label, value, size) {
    const fs = size || 2.6;
    return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#fff" stroke="#000" stroke-width=".35"/><text x="${x + 1.2}" y="${y + 2.5}" font-size="1.75" fill="#333">${esc(label)}</text><text x="${x + 1.2}" y="${y + h - 1.5}" font-size="${fs}" font-weight="700">${esc(clip(value, Math.floor((w - 2) / (fs * 0.55))))}</text>`;
  }
  function legendFor(kind, types, linkTypes) {
    const items = types.map(k => typeOf(k)).filter(t => t.k !== 'NOTE').map(t => ({ k: t.k, c: CAT[t.c], l: t.l, s: t.std }));
    (linkTypes || []).forEach(lt => { const x = (LINKS[kind] || []).find(y => y[0] === lt); if (x) items.push({ line: x, l: x[1], s: kind === 'POWER' ? 'ISO 128 line · ' + (lt === 'BACKUP' ? 'dashed = standby' : 'solid = normal feed') : 'ISO 128 line' }); });
    return items;
  }
  function frameSvg(m, legend) {
    let s = '<g fill="none" stroke="#000" stroke-width=".25">';
    for (let i = 1; i < 8; i++) { const x = 20 + i * 48.75; s += `<path d="M${x} 10V4M${x} 287v6"/>`; }
    for (let j = 1; j < 6; j++) { const y = 10 + j * 277 / 6; s += `<path d="M20 ${y}h-6M410 ${y}h6"/>`; }
    s += '</g><g font-size="2.6" text-anchor="middle">';
    for (let i = 0; i < 8; i++) { const x = 20 + i * 48.75 + 24.375; s += `<text x="${x}" y="8.2">${i + 1}</text><text x="${x}" y="291.6">${i + 1}</text>`; }
    for (let j = 0; j < 6; j++) { const y = 10 + j * 277 / 6 + 277 / 12 + 0.9; s += `<text x="17" y="${y}">${'ABCDEF'[j]}</text><text x="413" y="${y}">${'ABCDEF'[j]}</text>`; }
    s += '</g><rect x="20" y="10" width="390" height="277" fill="none" stroke="#000" stroke-width=".7"/>';
    // legend / notes, bottom left
    s += '<rect x="20" y="241" width="210" height="46" fill="#fff" stroke="#000" stroke-width=".35"/>';
    if (legend && legend.length) {
      s += `<text x="22" y="244.6" font-size="2.3" font-weight="700">LEGEND – SYMBOLS AND LINES</text>`;
      const max = 28, shown = legend.slice(0, max);
      shown.forEach((it, i) => {
        const col = Math.floor(i / 7), row = i % 7, x = 22 + col * 52, y = 246.3 + row * 5.7;
        s += it.line ? `<line x1="${x + 0.3}" y1="${y + 2.3}" x2="${x + 5}" y2="${y + 2.3}" stroke="${it.line[2]}" stroke-width=".6" ${it.line[3] ? `stroke-dasharray="${it.line[3].split(' ').map(v => v * 0.25).join(' ')}"` : ''}/>`
          : `<svg x="${x}" y="${y}" width="5" height="5" viewBox="0 0 32 32">${symbol(it.k, it.c)}</svg>`;
        s += `<text x="${x + 6.3}" y="${y + 2.2}" font-size="1.95" font-weight="700">${esc(clip(it.l, 30))}</text><text x="${x + 6.3}" y="${y + 4.4}" font-size="1.45" fill="#333">${esc(clip(it.s, 40))}</text>`;
      });
      if (legend.length > max) s += `<text x="228" y="285.6" font-size="1.6" text-anchor="end">+${legend.length - max} more – see the symbol sheet</text>`;
    } else {
      s += `<text x="22" y="244.6" font-size="2.3" font-weight="700">NOTES</text>`;
      String(m.notes || '').split('\n').slice(0, 9).forEach((ln, i) => { s += `<text x="22" y="${249 + i * 4.2}" font-size="2">${esc(clip(ln, 120))}</text>`; });
    }
    // title block (ISO 7200), bottom right, 180 mm wide
    const X = 230;
    s += cell(X, 241, 62, 10, 'Owner', orgName(), 3.2) + cell(X + 62, 241, 118, 10, 'Responsible department', m.dept || 'Information Technology – ELV systems', 2.6);
    s += cell(X, 251, 180, 12, 'Title' + (m.docType ? ' – ' + m.docType : ''), m.title, 3.8);
    s += cell(X, 263, 70, 8, 'Location', m.location) + cell(X + 70, 263, 62, 8, 'Drawing no.', m.drawingNo) + cell(X + 132, 263, 18, 8, 'Rev.', m.revision || 'A') + cell(X + 150, 263, 30, 8, 'Sheet', m.sheet || '1 / 1');
    s += cell(X, 271, 45, 8, 'Prepared by', m.prepared, 2.2) + cell(X + 45, 271, 45, 8, 'Checked by', m.checked || '', 2.2) + cell(X + 90, 271, 45, 8, 'Approved by', m.approved || '', 2.2) + cell(X + 135, 271, 45, 8, 'Date of issue', m.date, 2.4);
    s += cell(X, 279, 95, 8, 'Standards', m.standards || '', 1.9) + cell(X + 95, 279, 20, 8, 'Scale', 'NTS', 2.4) + cell(X + 115, 279, 40, 8, 'Status', m.status || 'Draft', 2.4) + cell(X + 155, 279, 25, 8, 'Lang.', 'en', 2.4);
    return s;
  }
  function sheetHtml(content, legend, m) {
    return `<section class="sheet"><svg class="frm" viewBox="0 0 420 297" xmlns="http://www.w3.org/2000/svg" font-family="Arial,Helvetica,sans-serif">${frameSvg(m, legend)}</svg><div class="area">${content}</div></section>`;
  }
  const stLabel = v => (DOC_STATUS.find(x => x[0] === v) || DOC_STATUS[0])[1];
  function metaOfDiagram(d) {
    return { title: d.name, docType: d.kind === 'NETWORK' ? 'Network architecture diagram' : 'Power single-line diagram', location: nm('locations', d.locationId), drawingNo: d.drawingNo || defaultDrawingNo(d),
      revision: d.revision || 'A', prepared: userName(d.modifiedBy || d.createdBy || (CU && CU.id)), checked: d.checkedBy, approved: d.approvedBy, date: fd(d.modifiedDate || d.createdDate || nowIso()), status: stLabel(d.docStatus), standards: STD_LINE[d.kind], notes: d.notes };
  }
  /** A diagram as one sheet: { content, legend, m } (sheet number filled in by printSheets). */
  function diagramSheet(d, extra) {
    const types = [...new Set(d.nodes.map(n => n.type))], lts = [...new Set(d.links.map(l => l.type))];
    return { content: svgDoc(d, { fit: true }), legend: legendFor(d.kind, types, lts), m: Object.assign(metaOfDiagram(d), extra || {}) };
  }
  function printSheets(sheets, paper, title) {
    const w = window.open('', '_blank'); if (!w) { toast('Allow pop-ups to print.', 'warn'); return; }
    const n = sheets.length, a4 = paper === 'A4';
    const html = sheets.map((s, i) => sheetHtml(s.content, s.legend, Object.assign({}, s.m, { sheet: (i + 1) + ' / ' + n }))).join('');
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
      @page{size:${a4 ? 'A4' : 'A3'} landscape;margin:0}html,body{margin:0;background:#7d8781}
      .sheet{position:relative;width:420mm;height:297mm;background:#fff;overflow:hidden;font-family:Arial,Helvetica,sans-serif;color:#000;margin:6mm auto;box-shadow:0 2px 10px rgba(0,0,0,.45);${a4 ? 'zoom:.7071;' : ''}-webkit-print-color-adjust:exact;print-color-adjust:exact}
      .frm{position:absolute;left:0;top:0;width:420mm;height:297mm}.area{position:absolute;left:22mm;top:12mm;width:386mm;height:227mm;overflow:hidden}.area>svg{width:100%;height:100%;display:block}
      table.pt{border-collapse:collapse;width:100%;font-size:8.6pt}.pt th,.pt td{border:.25mm solid #000;padding:1mm 1.5mm;text-align:left;vertical-align:top}.pt th{background:#e4e4e4;font-weight:700}.pt td.n{text-align:right}
      h1.pk{font-size:24pt;margin:0 0 1mm}h2.pk{font-size:12.5pt;margin:5mm 0 2mm;border-bottom:.4mm solid #000;padding-bottom:.6mm}.pk-sum{display:grid;grid-template-columns:repeat(5,1fr);gap:3mm;margin:4mm 0}.pk-sum div{border:.3mm solid #000;padding:2mm 3mm}.pk-sum b{display:block;font-size:18pt}
      .mono{font-family:Consolas,monospace}.cols2{display:grid;grid-template-columns:1.25fr 1fr;gap:8mm}.sym-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:1.6mm 6mm;font-size:9pt}.sym-grid>div{display:flex;gap:2.5mm;align-items:center;border-bottom:.2mm solid #bbb;padding:1mm 0}.sym-grid small{display:block;color:#333;font-size:7.5pt}
      .bar{position:sticky;top:0;background:#1d2a24;color:#fff;padding:8px 14px;font:13px Arial;z-index:2}.bar button{font:inherit;padding:4px 14px;margin-left:10px;cursor:pointer}
      @media print{html,body{background:#fff}.bar{display:none}.sheet{margin:0;box-shadow:none;break-after:page;page-break-after:always}.sheet:last-of-type{break-after:auto;page-break-after:auto}}
      </style></head><body><div class="bar">${esc(title)} – ${n} sheet${n === 1 ? '' : 's'} · ${a4 ? 'A4' : 'A3'} landscape<button onclick="print()">Print</button></div>${html}<script>window.onload=()=>setTimeout(()=>print(),500)<\/script></body></html>`);
    w.document.close();
  }
  function printDialog(title, run) {
    openModal('Print – ' + title, `<p class="small muted" style="margin-top:0">Engineering drawing sheet: frame with grid references (ISO 5457), title block (ISO 7200) and a legend of the symbols used (IEC 60617 for power; standard network icons). Fill in the drawing number, revision and approvals in the diagram panel before printing.</p>
      <label class="f">Paper</label><label class="chk"><input type="radio" name="elvPaper" value="A3" checked> A3 landscape (recommended)</label><label class="chk"><input type="radio" name="elvPaper" value="A4"> A4 landscape (same sheet, scaled to 71 %)</label>`,
    [{ label: 'Cancel' }, { label: 'Open print preview', cls: 'pri', onClick: ov => { const p = ov.querySelector('input[name=elvPaper]:checked').value; setTimeout(() => run(p), 0); } }], 'narrow');
  }

  /* ---------------------------------------------------------------- site architecture pack: every drawing and register of one location */
  function tableHtml(head, rows) { return `<table class="pt"><thead><tr>${head.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`; }
  function buildPack(loc, opts) {
    const net = N(), L = nm('locations', loc), code = locCode(loc), sc = a => net.scoped(a);
    const vlans = sc(net.vlansOf(loc)).sort((a, b) => num(a.vlanId) - num(b.vlanId)), ips = sc(net.ipsOf(loc)).sort((a, b) => net.ip2n(a.ip) - net.ip2n(b.ip)), ups = sc(net.upsOf(loc));
    const base = { location: L, prepared: CU.name, date: fd(nowIso()), revision: opts.revision || 'A', status: stLabel(opts.status), standards: STD_LINE.PACK };
    const out = []; let seq = 0; const no = () => `SPAR-ELV-${code}-PK-${String(++seq).padStart(2, '0')}`;
    const pushDiagrams = kind => {
      let ds = list('elvDiagrams').filter(d => d.kind === kind && d.locationId === loc && d.status !== 'RETIRED');
      if (!ds.length) { const g = kind === 'NETWORK' ? genNetwork(loc) : genPower(loc); if (g.nodes.length > (kind === 'NETWORK' ? 1 : 0)) ds = [{ id: 'GEN-' + kind, kind, locationId: loc, name: (kind === 'NETWORK' ? 'Network' : 'Power') + ' – ' + L + ' (drawn from the register)', nodes: g.nodes, links: g.links, notes: 'Generated automatically from the register on ' + fd(nowIso()) + '. Draw and save a reviewed diagram in the designer.' }]; }
      ds.forEach(d => out.push(diagramSheet(d, d.id.startsWith('GEN-') ? { drawingNo: no(), revision: base.revision, status: base.status, prepared: CU.name, date: base.date } : {})));
    };
    if (opts.network) pushDiagrams('NETWORK');
    if (opts.power) pushDiagrams('POWER');
    const notes = 'Data from the SPAR register, printed ' + fdt(nowIso()) + ' by ' + CU.name + '.\nThe register is the master record: update it first, then reprint this sheet.\nIP plan and VLAN data are confidential (ISO/IEC 27001 A.5.12) – do not leave printed copies unattended.';
    if (opts.vlans) out.push({ content: `<h2 class="pk" style="margin-top:0">VLAN register – ${esc(L)} (IEEE 802.1Q)</h2>` + (vlans.length ? tableHtml(['VLAN ID', 'Name', 'Purpose', 'Subnet (CIDR)', 'Gateway', 'DHCP', 'DNS', 'Devices', 'Notes'], vlans.map(v => [`<b>${esc(v.vlanId)}</b>`, esc(v.name || ''), esc(net.lbl(net.PURPOSES || [], v.purpose) || v.purpose || ''), `<span class="mono">${esc(v.subnet || '')}</span>`, `<span class="mono">${esc(v.gateway || '')}</span>`, esc(v.dhcp || '') + (v.dhcpStart ? `<br><span class="mono">${esc(v.dhcpStart)} – ${esc(v.dhcpEnd || '')}</span>` : ''), `<span class="mono">${esc(v.dns || '')}</span>`, ips.filter(x => x.vlanRef === v.id).length, esc(v.notes || '')])) : '<p>No VLANs recorded for this location.</p>'), legend: null, m: Object.assign({}, base, { title: 'VLAN register – ' + L, docType: 'Schedule', drawingNo: no(), notes }) });
    if (opts.ips) {
      const per = 30, chunks = []; for (let i = 0; i < ips.length; i += per) chunks.push(ips.slice(i, i + per)); if (!chunks.length) chunks.push([]);
      chunks.forEach((ch, ci) => out.push({ content: `<h2 class="pk" style="margin-top:0">IP address plan – ${esc(L)}${chunks.length > 1 ? ` (part ${ci + 1} of ${chunks.length})` : ''}</h2>` + (ch.length ? tableHtml(['IP address', 'Host name', 'Role', 'VLAN', 'MAC', 'Switch / port (TIA-606 label)', 'Assignment', 'Asset', 'Notes'], ch.map(x => { const v = vlans.find(y => y.id === x.vlanRef), a = x.assetId ? Q.get('items', x.assetId) : null; return [`<span class="mono"><b>${esc(x.ip)}</b></span>`, esc(x.hostname || ''), esc(net.lbl(net.ROLES, x.role)), esc(v ? v.vlanId + ' ' + (v.name || '') : ''), `<span class="mono">${esc(x.mac || '')}</span>`, esc(x.switchPort || ''), esc(x.assignment || ''), esc(a ? a.tag : ''), esc(clip(x.notes || '', 40))]; })) : '<p>No IP addresses recorded for this location.</p>'), legend: null, m: Object.assign({}, base, { title: 'IP address plan – ' + L + (chunks.length > 1 ? ` (${ci + 1}/${chunks.length})` : ''), docType: 'Schedule', drawingNo: no(), notes }) }));
    }
    if (opts.ups) out.push({ content: `<h2 class="pk" style="margin-top:0">UPS schedule – ${esc(L)} (IEC 62040)</h2>` + (ups.length ? tableHtml(['UPS', 'Brand / model', 'Capacity', 'Input', 'Load', 'Battery', 'Runtime (full load)', 'Mgmt IP', 'Devices powered'], ups.map(u => { const par = u.source === 'UPS' ? list('upsUnits').find(p => p.id === u.parentUpsId) : null; return [`<b>${esc(u.name)}</b>`, esc([u.brand, u.model].filter(Boolean).join(' ')), `${num(u.capacityVA)} VA / ${net.upsW(u)} W`, esc(par ? 'UPS ' + par.name : net.lbl(net.SOURCES, u.source)), `${net.upsLoad(u)} W (${net.upsPct(u)} %)`, esc((u.batteryDate ? fd(u.batteryDate) + ' – ' : '') + net.batteryState(u)[1]), u.runtimeFullMin ? esc(u.runtimeFullMin) + ' min' : '', `<span class="mono">${esc(u.mgmtIp || '')}</span>`, esc(clip((u.loads || []).map(l => l.name || (l.kind === 'IP' ? ((list('ipAddresses').find(x => x.id === l.refId) || {}).hostname || 'device') : 'device')).join(', '), 140)) + ` (${(u.loads || []).length})`]; })) : '<p>No UPS units recorded for this location.</p>'), legend: null, m: Object.assign({}, base, { title: 'UPS schedule – ' + L, docType: 'Schedule', drawingNo: no(), notes }) });
    if (opts.symbols) {
      const grp = kind => TYPES.filter(t => t.k !== 'NOTE' && t.kinds.includes(kind === 'NETWORK' ? 'N' : 'P') && (kind === 'POWER' ? !t.kinds.includes('N') || t.k === 'ZONE' : true));
      const cellsOf = (kind) => grp(kind).map(t => `<div>${symIcon(t.k, CAT[t.c], 34)}<div><b>${esc(t.l)}</b><small>${esc(t.std)}</small></div></div>`).join('') + LINKS[kind].map(x => `<div><svg width="34" height="14"><line x1="2" y1="7" x2="32" y2="7" stroke="${x[2]}" stroke-width="2.4" ${x[3] ? `stroke-dasharray="${x[3]}"` : ''}/></svg><div><b>${esc(x[1])}</b><small>Line (ISO 128)</small></div></div>`).join('');
      out.push({ content: `<h2 class="pk" style="margin-top:0">Symbol sheet – network (standard icons)</h2><div class="sym-grid">${cellsOf('NETWORK')}</div><h2 class="pk">Symbol sheet – power (IEC 60617 / IEC 60417)</h2><div class="sym-grid">${cellsOf('POWER')}</div>`, legend: null, m: Object.assign({}, base, { title: 'Symbols and line types', docType: 'Legend', drawingNo: no(), notes: 'Power symbols follow IEC 60617 (graphical symbols for diagrams); earth IEC 60417-5017.\nNetwork devices use the common Cisco-style icon convention.\nLine types follow ISO 128: solid = normal path, dashed = standby / wireless / logical.' }) });
    }
    // cover sheet with the drawing register (sheet 1)
    const totalLoad = ups.reduce((s, u) => s + net.upsLoad(u), 0);
    const reg = out.map((s, i) => [String(i + 2), `<span class="mono">${esc(s.m.drawingNo)}</span>`, esc(s.m.title), esc(s.m.docType || ''), esc(s.m.revision || base.revision), esc(s.m.status || base.status)]);
    const cover = `<div class="cols2"><div><div style="font-size:10pt;letter-spacing:.08em">${esc(orgName().toUpperCase())} · INFORMATION TECHNOLOGY</div><h1 class="pk">Site ELV architecture pack</h1><div style="font-size:16pt;font-weight:700">${esc(L)}</div>
      <p style="font-size:10pt">Network and power architecture of the location, drawn from the SPAR register: diagrams, VLAN and IP plan, UPS schedule and symbol legend. Prepared by ${esc(CU.name)} on ${esc(fd(nowIso()))}.</p>
      <div class="pk-sum"><div><b>${vlans.length}</b>VLANs</div><div><b>${ips.length}</b>IP devices</div><div><b>${ups.length}</b>UPS units</div><div><b>${totalLoad}</b>W on UPS</div><div><b>${out.filter(s => s.legend).length}</b>diagrams</div></div>
      <h2 class="pk">Drawing register</h2>${tableHtml(['Sheet', 'Drawing no.', 'Title', 'Type', 'Rev.', 'Status'], [['1', `<span class="mono">SPAR-ELV-${esc(code)}-PK-00</span>`, 'Cover and drawing register', 'Index', esc(base.revision), esc(base.status)]].concat(reg))}</div>
      <div><h2 class="pk" style="margin-top:0">Standards applied</h2>${tableHtml(['Standard', 'Used for'], [['ISO 7200', 'Title block data fields'], ['ISO 5457', 'Sheet sizes, frame, grid reference zones'], ['ISO 128', 'Line types and conventions'], ['IEC 60617 · IEC 60417', 'Graphical symbols for power diagrams; earth'], ['ISO/IEC 11801 · TIA-568', 'Structured cabling'], ['ANSI/TIA-606', 'Labels of racks, panels, ports, cables'], ['IEEE 802.1Q', 'VLANs'], ['IEC 62040', 'UPS classification'], ['ISO/IEC 27001 A.8.20–22', 'Network security and segregation']])}
      <h2 class="pk">Revision record</h2>${tableHtml(['Rev.', 'Date', 'Description', 'By', 'Approved'], [[esc(base.revision), esc(base.date), esc(opts.description || 'Issued from the register'), esc(CU.name), esc(opts.approved || '')], ['', '', '', '', ''], ['', '', '', '', '']])}</div></div>`;
    out.unshift({ content: cover, legend: null, m: Object.assign({}, base, { title: 'Site ELV architecture pack – ' + L, docType: 'Cover and drawing register', drawingNo: `SPAR-ELV-${code}-PK-00`, approved: opts.approved || '', notes: 'This pack is a controlled copy only on the date printed.\nCheck the drawing register for the current revision of every sheet.' }) });
    return out;
  }
  window.elvPack = function () {
    const net = N(), locs = net.locOptions(); if (!locs.length) { toast('No locations in your scope.', 'warn'); return; }
    const pref = typeof locFilterOn === 'function' && locFilterOn() ? LOCF.loc : net.defLoc();
    const ck = (k, l, on) => `<label class="chk"><input type="checkbox" id="pk_${k}" ${on ? 'checked' : ''}> ${esc(l)}</label>`;
    openModal('Print the site architecture pack', `<p class="small muted" style="margin-top:0">One printable set for a location: cover with drawing register, network and power diagrams (saved ones, or drawn from the register if none are saved), VLAN register, IP plan, UPS schedule and the symbol sheet – every sheet with frame and ISO 7200 title block.</p>
      <div class="fgrid"><div><label class="f" for="pkLoc">Location</label><select class="inp" id="pkLoc">${opt(locs, pref)}</select></div><div><label class="f" for="pkPaper">Paper</label><select class="inp" id="pkPaper" data-nosearch><option value="A3">A3 landscape</option><option value="A4">A4 landscape (scaled)</option></select></div>
      <div><label class="f" for="pkRev">Revision</label><input class="inp" id="pkRev" value="A" maxlength="6"></div><div><label class="f" for="pkSt">Status</label><select class="inp" id="pkSt" data-nosearch>${opt(DOC_STATUS, 'DRAFT')}</select></div>
      <div class="full"><label class="f" for="pkApp">Approved by (optional)</label><input class="inp" id="pkApp"></div>
      <div class="full"><label class="f">Include</label>${ck('network', 'Network diagrams', true)}${ck('power', 'Power diagrams', true)}${ck('vlans', 'VLAN register', true)}${ck('ips', 'IP address plan', true)}${ck('ups', 'UPS schedule', true)}${ck('symbols', 'Symbol sheet', true)}</div></div>`,
    [{ label: 'Cancel' }, { label: 'Open print preview', cls: 'pri', onClick: ov => {
      const g = id => ov.querySelector('#' + id), loc = g('pkLoc').value; if (!loc) throw new Error('Choose the location.');
      const o = { revision: g('pkRev').value.trim() || 'A', status: g('pkSt').value, approved: g('pkApp').value.trim() };
      ['network', 'power', 'vlans', 'ips', 'ups', 'symbols'].forEach(k => { o[k] = g('pk_' + k).checked; });
      const sheets = buildPack(loc, o), paper = g('pkPaper').value;
      AuditService.log('ELV_PACK_PRINTED', 'Location', loc, `Site architecture pack, ${sheets.length} sheets`, loc);
      setTimeout(() => printSheets(sheets, paper, 'Site ELV architecture pack – ' + nm('locations', loc)), 0);
    } }]);
  };
  /** Engineering print of any ready-made drawing (e.g. the automatic power diagram). */
  window.elvPrintSvg = function (svg, meta, legendTypes, kind) {
    printDialog(meta.title, paper => printSheets([{ content: svg, legend: legendFor(kind || 'POWER', legendTypes || [], kind === 'NETWORK' ? [] : ['POWER', 'UPSOUT', 'BACKUP']), m: Object.assign({ prepared: CU.name, date: fd(nowIso()), revision: 'A', status: 'Draft', standards: STD_LINE[kind || 'POWER'] }, meta) }], paper, meta.title));
  };
  // leaving the editor with unsaved changes asks first
  const baseGo = go;
  go = function (m, p) {
    if (E && E.dirty && !(p && p.d === E.id)) { if (!window.confirm('Leave without saving the changes to this diagram?')) return; E = null; }
    else if (E && !(p && p.d === E.id)) E = null;
    return baseGo.apply(this, arguments);
  };

  /* pointer handling: drag items, connect, select */
  let drag = null;
  /** Repaints the drawing inside the same <svg> element, so a drag in progress keeps its pointer capture. */
  function paint(svg) {
    const c = document.getElementById('edCan'), sx = c ? c.scrollLeft : 0, sy = c ? c.scrollTop : 0;
    const tmp = document.createElement('div'); tmp.innerHTML = svgDoc(E.d, { id: 'x', grid: can(), sel: E.sel, from: E.from }); svg.innerHTML = tmp.firstElementChild.innerHTML;
    if (c) { c.scrollLeft = sx; c.scrollTop = sy; }
  }
  function wire() {
    const svg = document.getElementById('edSvg'); if (!svg || !E) return;
    const pt = ev => { const m = svg.getScreenCTM(); if (!m) return { x: 0, y: 0 }; const p = svg.createSVGPoint(); p.x = ev.clientX; p.y = ev.clientY; const r = p.matrixTransform(m.inverse()); return { x: r.x, y: r.y }; };
    svg.onpointerdown = ev => {
      const rz = ev.target.closest('[data-resize]'), ng = ev.target.closest('[data-node]'), lg = ev.target.closest('[data-link]');
      if (rz && can()) { const n = E.d.nodes.find(x => x.id === rz.getAttribute('data-resize')); const p = pt(ev); drag = { n, resize: true, ox: p.x - (n.x + (num(n.w) || 320)), oy: p.y - (n.y + (num(n.h) || 200)) }; try { svg.setPointerCapture(ev.pointerId); } catch (e) { /* synthetic */ } ev.preventDefault(); return; }
      if (ng) {
        const id = ng.getAttribute('data-node');
        if (E.mode === 'connect' && can()) {
          if (!E.from) { E.from = id; hint('Now click the second item.'); paint(svg); return; }
          if (E.from !== id && !E.d.links.some(l => (l.from === E.from && l.to === id) || (l.from === id && l.to === E.from))) { const l = { id: nid(), from: E.from, to: id, type: E.linkType, label: '' }; E.d.links.push(l); E.sel = { type: 'link', id: l.id }; dirty(); }
          E.from = null; hint('Click the first item, then the second.'); paint(svg); refreshProps(); return;
        }
        E.sel = { type: 'node', id }; refreshProps();
        if (can()) { const n = E.d.nodes.find(x => x.id === id), p = pt(ev); drag = { n, ox: p.x - n.x, oy: p.y - n.y }; try { svg.setPointerCapture(ev.pointerId); } catch (e) { /* synthetic */ } ev.preventDefault(); }
        paint(svg); return;
      }
      if (lg) { E.sel = { type: 'link', id: lg.getAttribute('data-link') }; refreshProps(); paint(svg); return; }
      E.sel = {}; if (E.from) { E.from = null; hint('Click the first item, then the second.'); } refreshProps(); paint(svg);
    };
    svg.onpointermove = ev => {
      if (!drag) return; const p = pt(ev);
      if (drag.resize) { drag.n.w = Math.max(80, snap(p.x - drag.ox - drag.n.x)); drag.n.h = Math.max(60, snap(p.y - drag.oy - drag.n.y)); }
      else { const nx = Math.max(0, snap(p.x - drag.ox)), ny = Math.max(0, snap(p.y - drag.oy)); if (nx === drag.n.x && ny === drag.n.y) return; drag.n.x = nx; drag.n.y = ny; }
      dirty(); paint(svg);
    };
    svg.onpointerup = svg.onpointercancel = () => { if (drag && drag.resize) refreshProps(); drag = null; };
  }
  document.addEventListener('keydown', ev => {
    if (!E || !document.getElementById('edSvg') || /^(INPUT|TEXTAREA|SELECT)$/.test((ev.target && ev.target.tagName) || '')) return;
    if ((ev.key === 'Delete' || ev.key === 'Backspace') && E.sel.id) { ev.preventDefault(); elvDelete(); wire(); }
    if (ev.key === 'Escape' && E.from) { E.from = null; redraw(); wire(); }
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's') { ev.preventDefault(); elvSave(); }
  });

  /* ---------------------------------------------------------------- standards with reference diagrams */
  function refDiagram(spec) {
    const W = spec.w || 900, H = spec.h || 260, B = {}; spec.boxes.forEach(b => { B[b.id] = Object.assign({ w: 150, h: 50 }, b); });
    const anchor = (a, b) => { const ac = { x: a.x + a.w / 2, y: a.y + a.h / 2 }, bc = { x: b.x + b.w / 2, y: b.y + b.h / 2 }, dx = bc.x - ac.x, dy = bc.y - ac.y;
      if (Math.abs(dx) * a.h >= Math.abs(dy) * a.w) return [{ x: dx > 0 ? a.x + a.w : a.x, y: ac.y }, { x: dx > 0 ? b.x : b.x + b.w, y: bc.y }];
      return [{ x: ac.x, y: dy > 0 ? a.y + a.h : a.y }, { x: bc.x, y: dy > 0 ? b.y : b.y + b.h }]; };
    let s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="100%" style="max-width:${W}px;font-family:Segoe UI,Arial,sans-serif;background:#fff;border:1px solid #d5e2da;border-radius:6px" role="img" aria-label="${esc(spec.title || 'Reference diagram')}"><defs><marker id="ra${spec.key}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" fill="#3d4a43"/></marker></defs>`;
    (spec.zones || []).forEach(z => { s += `<rect x="${z.x}" y="${z.y}" width="${z.w}" height="${z.h}" rx="8" fill="${z.fill || '#F4F8F5'}" stroke="#8aa596" stroke-dasharray="6 4"/><text x="${z.x + 8}" y="${z.y + 15}" font-size="10.5" font-weight="700" fill="#3d4a43">${esc(z.t)}</text>`; });
    (spec.arrows || []).forEach(([a, b, l, dash]) => { const [p, q] = anchor(B[a], B[b]); s += `<line x1="${p.x}" y1="${p.y}" x2="${q.x}" y2="${q.y}" stroke="#3d4a43" stroke-width="1.6" ${dash ? 'stroke-dasharray="5 4"' : ''} marker-end="url(#ra${spec.key})"/>${l ? `<text x="${(p.x + q.x) / 2}" y="${(p.y + q.y) / 2 - 5}" font-size="9.5" text-anchor="middle" fill="#55635b">${esc(l)}</text>` : ''}`; });
    Object.values(B).forEach(b => { const sx = 0; s += `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="8" fill="#fff" stroke="${b.c || '#0B6E4F'}" stroke-width="1.8"/><text x="${b.x + sx / 2 + b.w / 2}" y="${b.y + (b.s ? b.h / 2 - 3 : b.h / 2 + 4)}" font-size="11.5" font-weight="700" text-anchor="middle" fill="#1d2a24">${esc(b.t)}</text>${b.s ? `<text x="${b.x + sx / 2 + b.w / 2}" y="${b.y + b.h / 2 + 12}" font-size="9.5" text-anchor="middle" fill="#55635b">${esc(b.s)}</text>` : ''}`; });
    Object.values(B).forEach(b => { if (b.k) s += `<circle cx="${b.x + 4}" cy="${b.y + 4}" r="13" fill="#fff" stroke="${b.c || '#0B6E4F'}" stroke-width="1.2"/>${symbol(b.k, b.c || '#0B6E4F', b.x - 7, b.y - 7, 22)}`; });
    return s + '</svg>';
  }
  const STD = {
    NETWORK: {
      intro: 'International standards and good practice for the store and office networks. Follow them when you install, change or document the network; the register, health check and diagrams help you keep to them.',
      rows: [
        ['ISO/IEC 11801 · ANSI/TIA-568', 'Structured cabling', 'Star topology from the telecom room; horizontal channel at most 100 m (90 m permanent link + 10 m patch cords); Cat6 / Cat6A copper for new work; fibre for backbones and long runs; test and certify every link.', 'Record the switch / port of each device; draw cable types and lengths on the network diagram.'],
        ['ANSI/TIA-606', 'Administration and labelling', 'A unique label on every rack, patch panel, port and both ends of every cable; records kept up to date.', 'Use the labels in switch / port fields and connection labels, e.g. KOL-R01-PP1-24.'],
        ['ANSI/TIA-569 · ISO/IEC 14763-2', 'Pathways, spaces, installation', 'Dedicated, cooled, lockable telecom room / rack; data cables kept apart from power cables; bend radius and fill limits respected.', 'Show racks and rooms as zones on the diagram.'],
        ['IEEE 802.1Q', 'VLANs', 'VLAN IDs 1–4094; do not carry user data on VLAN 1; avoid 1002–1005; tag trunks between switches.', 'VLAN register with checks; VLAN map.'],
        ['IEEE 802.3af / at / bt', 'Power over Ethernet', 'Per-port power 15.4 W (af), 30 W (at), up to 60–90 W (bt); keep the PoE switch budget above the total of cameras, access points and phones.', 'Draw PoE connections; put PoE switches on the UPS.'],
        ['IEEE 802.11 · WPA3', 'Wi-Fi', 'WPA2 / WPA3 enterprise or strong pre-shared key; guest Wi-Fi isolated from company systems.', 'Guest VLAN purpose; segmentation check.'],
        ['RFC 1918 · RFC 4632', 'IP addressing', 'Private ranges (10/8, 172.16/12, 192.168/16) inside; CIDR subnets that do not overlap between sites.', 'Subnet checks, overlap warning, next free address.'],
        ['ISO/IEC 27001:2022 A.8.20–A.8.22, A.7.12', 'Network security', 'Networks managed and controlled, network services secured, groups of services segregated; cabling protected from interception or damage.', 'Health check, separated VLANs, access limited to network roles.'],
        ['PCI DSS v4.0 (Req. 1)', 'Card payment segmentation', 'POS / card systems in their own segment behind firewall rules; only the needed traffic allowed.', 'POS VLAN purpose; diagram of firewall zones.'],
        ['ITIL 4 · ISO/IEC 20000-1', 'Configuration management', 'Diagrams and registers are configuration records: update them with every change and review them regularly.', 'Every diagram version is kept; changes are audited.']],
      diagrams: [
        { key: 'sc', title: 'Structured cabling hierarchy (ISO/IEC 11801 / TIA-568)', w: 940, h: 210, boxes: [{ id: 'a', k: 'INTERNET', x: 10, y: 80, t: 'Entrance / ISP', s: 'fibre or copper hand-off', c: '#1B5B9E' }, { id: 'b', k: 'ROUTER', x: 200, y: 80, t: 'Main distributor', s: 'router · firewall · core switch' }, { id: 'c', k: 'SWITCH', x: 400, y: 80, t: 'Floor distributor', s: 'access switch · patch panel' }, { id: 'd', k: 'PATCH', x: 600, y: 80, t: 'Telecom outlet', s: 'labelled wall / floor box', c: '#6b7a72' }, { id: 'e', k: 'PC', x: 785, y: 80, w: 140, t: 'Device', s: 'PC · POS · AP · camera', c: '#3d4a43' }],
          arrows: [['a', 'b', 'entrance'], ['b', 'c', 'backbone (fibre)'], ['c', 'd', 'horizontal ≤ 90 m'], ['d', 'e', 'cord ≤ 5 m']], zones: [{ x: 190, y: 40, w: 390, h: 130, t: 'Telecom room / rack – channel total ≤ 100 m' }] },
        { key: 'sg', title: 'Network segmentation (ISO/IEC 27001 A.8.22, PCI DSS)', w: 940, h: 300, boxes: [{ id: 'i', k: 'INTERNET', x: 20, y: 125, w: 130, t: 'Internet', c: '#1B5B9E' }, { id: 'f', k: 'FIREWALL', x: 200, y: 125, w: 130, t: 'Firewall', s: 'rules between zones', c: '#B42318' },
          { id: 'z1', x: 420, y: 20, w: 200, t: 'Data / office', s: 'VLAN 10' }, { id: 'z2', x: 420, y: 95, w: 200, t: 'POS – card data', s: 'VLAN 20 · PCI scope', c: '#B42318' }, { id: 'z3', x: 420, y: 170, w: 200, t: 'CCTV / security', s: 'VLAN 30', c: '#5B3FA0' }, { id: 'z4', x: 420, y: 245, w: 200, t: 'Management', s: 'VLAN 99 · IT only', c: '#6b7a72' },
          { id: 'z5', x: 700, y: 60, w: 210, t: 'Voice', s: 'VLAN 40' }, { id: 'z6', x: 700, y: 200, w: 210, t: 'Guest Wi-Fi', s: 'VLAN 50 · internet only', c: '#9A5B00' }],
          arrows: [['i', 'f'], ['f', 'z1'], ['f', 'z2', 'only needed ports'], ['f', 'z3'], ['f', 'z4'], ['f', 'z5', '', 1], ['f', 'z6', 'isolated', 1]] },
        { key: 'lb', title: 'Labelling example (TIA-606)', w: 940, h: 150, boxes: [{ id: 'l1', x: 20, y: 50, w: 110, t: 'KOL', s: 'site' }, { id: 'l2', x: 190, y: 50, w: 110, t: 'R01', s: 'rack' }, { id: 'l3', x: 360, y: 50, w: 110, t: 'PP1', s: 'patch panel' }, { id: 'l4', x: 530, y: 50, w: 110, t: '24', s: 'port' }, { id: 'l5', x: 700, y: 50, w: 220, t: 'KOL-R01-PP1-24', s: 'same label on both cable ends', c: '#1B5B9E' }],
          arrows: [['l1', 'l2'], ['l2', 'l3'], ['l3', 'l4'], ['l4', 'l5']] }],
      checklist: ['Every device in the IP register with switch / port and asset link', 'A network diagram for every location, updated after each change', 'POS, CCTV, guest and management traffic in separate VLANs', 'All cables and ports labelled the same way on site and in the system', 'Core network devices on a UPS (see Power & UPS)']
    },
    POWER: {
      intro: 'International standards and good practice for power protection of the IT equipment in stores and offices.',
      rows: [
        ['IEC 62040-3', 'UPS performance classes', 'VFI (online double conversion) – output always from the inverter, best protection: servers, network racks, NVRs. VI (line-interactive) – regulated, short transfer: single PCs, POS. VFD (offline / standby) – basic: non-critical devices.', 'Record model and type; choose VFI for racks.'],
        ['IEC 62040-1 · IEC 62040-2', 'UPS safety and EMC', 'Installed as per the manufacturer; ventilation; battery room / cabinet safety; EMC category suitable for the site.', 'Notes on the UPS record.'],
        ['IEEE 1188 · IEEE 450', 'Battery maintenance', 'Inspect quarterly; capacity / runtime test yearly; replace when capacity falls to about 80 % or at the rated life (VRLA typically 3–5 years).', 'Battery date, life, due alerts, last test date.'],
        ['IEC 60364 · BS 7671', 'Electrical installations', 'Dedicated, correctly rated circuits for IT; RCD / earth-leakage protection where required; proper earthing; work by a qualified electrician.', 'Distribution board and circuit labels on the power diagram.'],
        ['ANSI/TIA-607 (J-STD-607)', 'Bonding and grounding', 'Racks, cable trays and equipment bonded to a telecom grounding bus; one common earth.', 'Show the earth bar on rack diagrams.'],
        ['IEC 61643', 'Surge protection', 'Surge protective devices at the main board and for sensitive equipment, including incoming data / CCTV lines.', 'SPD component on the power diagram.'],
        ['ANSI/TIA-942 · Uptime tiers', 'Redundancy', 'N (enough capacity), N+1 (one spare unit), 2N (two independent paths) – choose by business impact; dual-supply servers on two paths.', 'Draw redundancy on the diagram.'],
        ['ISO/IEC 27001:2022 A.7.11', 'Supporting utilities', 'Equipment protected from power failures; UPS and generator tested and maintained to the manufacturer’s schedule.', 'Load %, battery and test-date checks.']],
      diagrams: [
        { key: 'pc', title: 'Power chain for IT equipment', w: 940, h: 230, boxes: [{ id: 'm', k: 'MAINS', x: 10, y: 30, w: 130, t: 'Mains', s: 'CEB / LECO', c: '#9A5B00' }, { id: 'g', k: 'GEN', x: 10, y: 150, w: 130, t: 'Generator', s: 'standby', c: '#9A5B00' }, { id: 'a', k: 'ATS', x: 190, y: 90, w: 120, t: 'ATS', s: 'auto changeover', c: '#B7791F' }, { id: 's', k: 'SPD', x: 350, y: 90, w: 110, t: 'SPD', s: 'surge protection', c: '#B7791F' },
          { id: 'd', k: 'DB', x: 500, y: 90, w: 120, t: 'Main DB', s: 'dedicated IT circuit', c: '#B7791F' }, { id: 'u', k: 'UPS', x: 660, y: 90, w: 110, t: 'UPS', s: 'VFI online', c: '#00843E' }, { id: 'p', k: 'PDU', x: 810, y: 90, w: 120, t: 'PDU → IT load', s: 'rack · NVR · POS', c: '#3d4a43' }],
          arrows: [['m', 'a'], ['g', 'a', 'standby', 1], ['a', 's'], ['s', 'd'], ['d', 'u'], ['u', 'p', 'protected']] },
        { key: 'tp', title: 'UPS topologies (IEC 62040-3)', w: 940, h: 370, boxes: [
          { id: 'v1', x: 10, y: 20, w: 120, t: 'Input', c: '#9A5B00' }, { id: 'v2', x: 200, y: 20, w: 150, t: 'Rectifier', s: 'AC → DC + battery' }, { id: 'v3', x: 420, y: 20, w: 150, t: 'Inverter', s: 'DC → clean AC' }, { id: 'v4', x: 640, y: 20, w: 120, t: 'Load', c: '#3d4a43' }, { id: 'v5', x: 800, y: 20, w: 130, t: 'VFI – online', s: 'always via inverter', c: '#00843E' },
          { id: 'i1', x: 10, y: 110, w: 120, t: 'Input', c: '#9A5B00' }, { id: 'i2', x: 200, y: 110, w: 150, t: 'AVR', s: 'voltage regulation' }, { id: 'i4', x: 640, y: 110, w: 120, t: 'Load', c: '#3d4a43' }, { id: 'i3', x: 420, y: 175, w: 150, t: 'Inverter + battery', s: 'on mains failure' }, { id: 'i5', x: 800, y: 110, w: 130, t: 'VI – line-interactive', s: 'short transfer', c: '#1B5B9E' },
          { id: 'f1', x: 10, y: 250, w: 120, t: 'Input', c: '#9A5B00' }, { id: 'f4', x: 640, y: 250, w: 120, t: 'Load', c: '#3d4a43' }, { id: 'f3', x: 420, y: 312, w: 150, t: 'Inverter + battery', s: 'standby' }, { id: 'f5', x: 800, y: 250, w: 130, t: 'VFD – offline', s: 'basic', c: '#6b7a72' }],
          arrows: [['v1', 'v2'], ['v2', 'v3'], ['v3', 'v4'], ['i1', 'i2'], ['i2', 'i4', 'normal'], ['i3', 'i4', 'failure', 1], ['f1', 'f4', 'normal (direct)'], ['f3', 'f4', 'failure', 1]] },
        { key: 'rd', title: 'Redundancy (TIA-942)', w: 940, h: 200, boxes: [{ id: 'n1', k: 'UPS', x: 20, y: 30, w: 110, t: 'UPS', c: '#00843E' }, { id: 'n2', x: 20, y: 120, w: 110, t: 'Load', s: 'N', c: '#3d4a43' },
          { id: 'p1', k: 'UPS', x: 260, y: 30, w: 110, t: 'UPS 1', c: '#00843E' }, { id: 'p2', k: 'UPS', x: 400, y: 30, w: 110, t: 'UPS 2 (spare)', c: '#00843E' }, { id: 'p3', x: 330, y: 120, w: 110, t: 'Load', s: 'N+1', c: '#3d4a43' },
          { id: 'a1', k: 'UPS', x: 620, y: 30, w: 120, t: 'UPS path A', c: '#00843E' }, { id: 'a2', k: 'UPS', x: 800, y: 30, w: 120, t: 'UPS path B', c: '#1B5B9E' }, { id: 'a3', x: 700, y: 120, w: 140, t: 'Dual-PSU load', s: '2N', c: '#3d4a43' }],
          arrows: [['n1', 'n2'], ['p1', 'p3'], ['p2', 'p3'], ['a1', 'a3', 'A'], ['a2', 'a3', 'B']] }],
      checklist: ['Every UPS recorded with capacity, input, battery date and the devices it powers', 'Load at or below 80 %; runtime long enough for a safe shutdown or the generator start', 'Battery tested yearly and replaced on time', 'Racks and core network devices on VFI (online) UPS', 'Power diagram for every location, updated after each change']
    },
  };
  function standardsTab(kind) {
    const S = STD[kind];
    return `<div class="alert info">${esc(S.intro)}</div>
      <div class="panel"><h3>Standards that apply</h3>${table([{ h: 'Standard', f: r => `<b>${esc(r[0])}</b>` }, { h: 'Topic', f: r => esc(r[1]) }, { h: 'What it asks for', f: r => esc(r[2]) }, { h: 'How SPAR follows it', f: r => esc(r[3]) }], S.rows, { noTools: 1 })}</div>
      ${S.diagrams.map(d => `<div class="panel"><h3>${esc(d.title)}</h3><div class="pb" style="overflow:auto">${refDiagram(d)}</div></div>`).join('')}
      <div class="panel"><h3>Checklist</h3><div class="pb"><ul style="margin:0">${S.checklist.map(c => `<li>${esc(c)}</li>`).join('')}</ul><p class="small muted" style="margin:8px 0 0">Standard titles are given for reference; use the current edition and local regulations, and have electrical work done by a qualified electrician.</p></div></div>`;
  }

  window.ELV_DESIGN = { listTab, editor, standardsTab, genNetwork, genPower, svgDoc, TYPES, symbol, symIcon, printSheets, buildPack, diagramSheet, legendFor };
})();
