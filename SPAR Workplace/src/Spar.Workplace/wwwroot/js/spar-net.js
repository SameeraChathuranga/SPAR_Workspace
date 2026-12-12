/* SPAR Workplace – animated network background (3.15, 2026-12-08). Loaded last. Decoration only.
   Points drift slowly, nearby points are joined by thin lines and small "electric" pulses travel along the lines.
   • Sign-in page: full strength over a deep SPAR-green background.
   • Inside the system: very faint, behind the page content (light and dark mode).
   Only with the SPAR Workplace style. Light on the computer: at most ~30 frames a second, fewer points on small
   screens, stops while the tab is hidden; with "reduce motion" one still picture is drawn instead. */
(function () {
  'use strict';
  if (typeof document === 'undefined' || !window.requestAnimationFrame) return;
  const root = document.documentElement;
  const still = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  let cv = null, cx = null, W = 0, H = 0, DPR = 1, nodes = [], pulses = [], raf = 0, last = 0, lastPulse = 0, mode = '';

  const loginOn = () => { const l = document.getElementById('login'); return !!(l && !l.classList.contains('hidden')); };
  const wanted = () => root.dataset.ui === 'workplace' ? (loginOn() ? 'login' : (document.getElementById('app') && !document.getElementById('app').classList.contains('hidden') ? 'app' : '')) : '';
  const dark = () => root.dataset.theme === 'dark' || (!root.dataset.theme && window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches);

  // colours per place: lines, points, pulse core, pulse glow
  function palette() {
    // Electric Obsidian: electric cyan traces and pulses with a violet glow
    if (root.dataset.skin === 'obsidian') return mode === 'login'
      ? { line: 'rgba(0,217,255,', lineA: .22, node: 'rgba(91,231,255,.75)', pulse: '#CFF8FF', glow: 'rgba(0,217,255,' }
      : { line: 'rgba(0,217,255,', lineA: .07, node: 'rgba(0,217,255,.22)', pulse: 'rgba(160,240,255,.55)', glow: 'rgba(139,92,246,' };
    if (mode === 'login') return { line: 'rgba(120,235,175,', lineA: .30, node: 'rgba(150,245,195,.85)', pulse: '#C9FFE2', glow: 'rgba(90,240,160,' };
    if (dark()) return { line: 'rgba(90,210,150,', lineA: .10, node: 'rgba(110,220,165,.28)', pulse: 'rgba(160,255,205,.55)', glow: 'rgba(90,220,150,' };
    return { line: 'rgba(0,132,71,', lineA: .09, node: 'rgba(0,132,71,.20)', pulse: 'rgba(0,150,80,.55)', glow: 'rgba(0,160,85,' };
  }

  function ensure() {
    if (cv) return;
    cv = document.createElement('canvas'); cv.id = 'sparNet'; cv.setAttribute('aria-hidden', 'true');
    document.body.insertBefore(cv, document.body.firstChild);   // moved into the content area while signed in (place())
    cx = cv.getContext('2d');
    window.addEventListener('resize', () => { size(); kick(); }, { passive: true });
  }
  // signed in: inside the content area (under the page, over its light background); sign-in page: the green panel
  function place() {
    const main = document.getElementById('main'), lg = document.getElementById('login'), host = mode === 'app' && main ? main : mode === 'login' && lg ? lg : document.body;
    if (cv.parentElement !== host) host.insertBefore(cv, host.firstChild);
  }
  function size() {
    if (!cv) return;
    DPR = Math.min(window.devicePixelRatio || 1, 1.5);
    W = window.innerWidth; H = window.innerHeight;
    if (mode === 'login' && W > 860) W = Math.round(W * .62);   // the curved green panel (css #sparNet.login)
    cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR); cv.style.width = W + 'px'; cv.style.height = H + 'px';
    cx.setTransform(DPR, 0, 0, DPR, 0, 0);
    const want = Math.max(14, Math.min(mode === 'login' ? 64 : 40, Math.round(W * H / (mode === 'login' ? 26000 : 36000))));
    while (nodes.length < want) nodes.push(newNode());
    nodes.length = want;
    nodes.forEach(n => { if (n.x > W) n.x = Math.random() * W; if (n.y > H) n.y = Math.random() * H; });
  }
  const newNode = () => ({ x: Math.random() * (W || 1200), y: Math.random() * (H || 800), vx: (Math.random() - .5) * .12, vy: (Math.random() - .5) * .12, r: 1.2 + Math.random() * 1.6 });

  // each point joins its nearest neighbours (up to 3) within reach – a sparse, tidy network
  function edges() {
    const reach = Math.min(260, Math.max(150, Math.sqrt(W * H / nodes.length) * 1.35)), out = [], seen = new Set();
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i], near = [];
      for (let j = 0; j < nodes.length; j++) { if (i === j) continue; const b = nodes[j], d = Math.hypot(a.x - b.x, a.y - b.y); if (d < reach) near.push([d, j]); }
      near.sort((p, q) => p[0] - q[0]);
      near.slice(0, 3).forEach(([d, j]) => { const k = i < j ? i + ':' + j : j + ':' + i; if (!seen.has(k)) { seen.add(k); out.push([i, j, d, reach]); } });
    }
    return out;
  }

  function frame(t) {
    raf = 0;
    const m = wanted();
    if (m !== mode) { mode = m; if (cv) cv.className = mode ? 'on ' + mode : ''; pulses = []; if (mode) { ensure(); place(); cv.className = 'on ' + mode; size(); } }
    if (!mode) return;                                   // nothing to draw: wait for the next change
    if (cv && (!cv.isConnected || (mode === 'login' && cv.parentElement !== document.getElementById('login')) || (mode === 'app' && cv.parentElement !== document.getElementById('main')))) place();   // the page was redrawn
    if (document.hidden) return;                         // resumes on visibilitychange
    const moving = !still();
    if (moving && t - last < 33) { raf = requestAnimationFrame(frame); return; }   // about 30 frames a second
    const dt = last ? Math.min(60, t - last) : 16; last = t;
    const P = palette();
    if (moving) nodes.forEach(n => { n.x += n.vx * dt / 16; n.y += n.vy * dt / 16; if (n.x < -20 || n.x > W + 20) n.vx *= -1; if (n.y < -20 || n.y > H + 20) n.vy *= -1; });
    const E = edges();
    cx.clearRect(0, 0, W, H);
    cx.lineWidth = 1;
    E.forEach(([i, j, d, reach]) => { const a = nodes[i], b = nodes[j]; cx.strokeStyle = P.line + (P.lineA * (1 - d / reach * .7)).toFixed(3) + ')'; cx.beginPath(); cx.moveTo(a.x, a.y); cx.lineTo(b.x, b.y); cx.stroke(); });
    cx.fillStyle = P.node; nodes.forEach(n => { cx.beginPath(); cx.arc(n.x, n.y, n.r, 0, 6.283); cx.fill(); });
    // pulses: a bright head with a short fading tail, running from one point to the other
    if (moving && E.length && t - lastPulse > (mode === 'login' ? 260 : 700) && pulses.length < (mode === 'login' ? 14 : 6)) {
      const e = E[Math.floor(Math.random() * E.length)]; pulses.push({ a: e[0], b: e[1], p: 0, s: .0009 + Math.random() * .0008 }); lastPulse = t;
    }
    pulses = pulses.filter(q => q.p <= 1 && nodes[q.a] && nodes[q.b]);
    pulses.forEach(q => {
      if (moving) q.p += q.s * dt;
      const a = nodes[q.a], b = nodes[q.b], x = a.x + (b.x - a.x) * q.p, y = a.y + (b.y - a.y) * q.p;
      const tp = Math.max(0, q.p - .18), tx = a.x + (b.x - a.x) * tp, ty = a.y + (b.y - a.y) * tp;
      const g = cx.createLinearGradient(tx, ty, x, y); g.addColorStop(0, P.glow + '0)'); g.addColorStop(1, P.glow + (mode === 'login' ? '.9)' : '.45)'));
      cx.strokeStyle = g; cx.lineWidth = mode === 'login' ? 2 : 1.5; cx.beginPath(); cx.moveTo(tx, ty); cx.lineTo(x, y); cx.stroke();
      const h = cx.createRadialGradient(x, y, 0, x, y, mode === 'login' ? 9 : 6); h.addColorStop(0, P.pulse); h.addColorStop(1, P.glow + '0)');
      cx.fillStyle = h; cx.beginPath(); cx.arc(x, y, mode === 'login' ? 9 : 6, 0, 6.283); cx.fill();
      if (q.p >= 1) { nodes[q.b].flash = 1; }
    });
    // a point lights up briefly when a pulse arrives
    nodes.forEach(n => { if (n.flash > 0) { cx.fillStyle = P.glow + (n.flash * (mode === 'login' ? .8 : .35)).toFixed(2) + ')'; cx.beginPath(); cx.arc(n.x, n.y, n.r + 4 * n.flash, 0, 6.283); cx.fill(); n.flash -= .05; } });
    if (moving) raf = requestAnimationFrame(frame);
  }
  const kick = () => { if (!raf) { last = 0; raf = requestAnimationFrame(frame); } };
  document.addEventListener('visibilitychange', kick);
  new MutationObserver(kick).observe(root, { attributes: true, attributeFilter: ['data-ui', 'data-theme'] });
  const watch = () => { ['login', 'app'].forEach(id => { const el = document.getElementById(id); if (el) new MutationObserver(kick).observe(el, { attributes: true, attributeFilter: ['class'] }); }); kick(); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watch); else watch();
  if (window.matchMedia) { const mq = matchMedia('(prefers-reduced-motion: reduce)'); if (mq.addEventListener) mq.addEventListener('change', kick); }
})();
