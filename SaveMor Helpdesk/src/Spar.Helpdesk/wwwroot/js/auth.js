/* Sign-in, e-mail code, first-time setup, invitation / reset links, forgot password. */
'use strict';
function authFrame(inner) {
  const b = (S.status && S.status.brand) || {};
  return `<div class="auth">${S.status && S.status.site === 'Test' ? '<div class="env">TEST SITE – practice data</div>' : ''}<section class="brandside${b.picture ? ' has-pic' : ''}"${b.picture ? ` style="--pic:url('/api/brand/picture?v=${attr(b.picture)}')"` : ''}><div><div class="plate"><img src="/api/brand/logo" alt="${attr(b.name || 'SPAR SaveMor')}"></div>
    <h1>${esc(b.portalTitle || 'SaveMor Partner Portal')}</h1><p style="font-size:15px;opacity:.95;max-width:460px">${esc(b.tagline || '')}</p></div>
    <p class="small" style="opacity:.9">${esc(b.name || 'SPAR SaveMor')} · ${esc(b.support || 'SPAR IT Service Desk')}</p></section><section class="formside"><div class="auth-lang">${window.SparI18n ? SparI18n.pickerHtml() : ''}</div>${S.status && S.status.maintenance && S.status.maintenance.on && !inner.includes('alert info') ? `<div class="alert info" role="status">${esc(S.status.maintenance.message)}</div>` : ''}${inner}</section></div>`;
}
VIEW.auth = async which => {
  const app = $('#app'); app.dataset.ready = '';
  const q = S.route.q;
  if (which === 'setup') {
    app.innerHTML = authFrame(`<form data-submit="setup"><h2>First-time setup</h2><p class="muted">Create the first SPAR IT administrator. The setup key is in the service log and in App_Data\\setup-key.txt on the server.</p>
      <label class="f req" for="suK">Setup key</label><input class="inp" id="suK" required autocomplete="off">
      <label class="f req" for="suN">Your name</label><input class="inp" id="suN" required>
      <label class="f req" for="suU">User name</label><input class="inp" id="suU" required autocomplete="username">
      <label class="f" for="suE">E-mail</label><input class="inp" id="suE" type="email">
      <label class="f req" for="suP">Password</label><input class="inp" id="suP" type="password" required autocomplete="new-password"><div class="help">At least 10 characters with letters and numbers.</div>
      <div id="authErr" class="small" style="color:var(--red);min-height:20px;margin-top:8px" role="alert"></div><button class="btn pri" type="submit">Create administrator</button></form>`);
    return;
  }
  if (which === 'link') {
    app.innerHTML = authFrame(`<form data-submit="link"><h2>Choose your password</h2><p class="muted">Welcome to the SaveMor Partner Portal. Choose a password for your account.</p>
      <label class="f req" for="lkP">New password</label><input class="inp" id="lkP" type="password" required autocomplete="new-password"><div class="help">At least 10 characters with letters and numbers; not your user name.</div>
      <label class="f req" for="lkR">Repeat password</label><input class="inp" id="lkR" type="password" required autocomplete="new-password">
      <div id="authErr" class="small" style="color:var(--red);min-height:20px;margin-top:8px" role="alert"></div><button class="btn pri" type="submit">Save and sign in</button></form>`);
    return;
  }
  if (which === 'app') { app.innerHTML = authFrame(`<div class="box">${appInstallHtml(true)}</div>`); return; }
  if (which === 'privacy') {
    app.innerHTML = authFrame(`<div class="box"><h2>Privacy notice</h2><div id="pubNotice"><div class="empty">Loading…</div></div><p style="margin-top:14px"><a class="btn" href="#/signin">Back to sign in</a></p></div>`);
    try { $('#pubNotice').innerHTML = noticeHtml(await privacy()); } catch (e) { $('#pubNotice').innerHTML = `<div class="alert err">${esc(e.message)}</div>`; }
    return;
  }
  if (which === 'forgot') {
    app.innerHTML = authFrame(`<form data-submit="forgot"><h2>Forgot your password?</h2><p class="muted">Enter your user name or e-mail. We send a reset link to the e-mail on your account. If you have no e-mail, the SPAR IT service desk is told and will contact you.</p>
      <label class="f req" for="fgL">User name or e-mail</label><input class="inp" id="fgL" required autocomplete="username">
      <div id="authMsg" class="small" style="min-height:20px;margin-top:8px" role="status"></div><button class="btn pri" type="submit">Send</button> <a class="btn" href="#/signin">Back to sign in</a></form>`);
    return;
  }
  app.innerHTML = authFrame(`<form data-submit="signin" id="signinForm"><h2>Sign in</h2><p class="muted">Use the user name (or e-mail) and password from your invitation.</p>
    <label class="f" for="siL">User name or e-mail</label><input class="inp" id="siL" required autocomplete="username">
    <label class="f" for="siP">Password</label><input class="inp" id="siP" type="password" required autocomplete="current-password">
    <div id="authErr" class="small" style="color:var(--red);min-height:20px;margin-top:8px" role="alert"></div>
    <button class="btn pri" type="submit" style="min-width:140px">Sign in</button>
    <p class="small" style="margin-top:16px"><a href="#/forgot">Forgot your password?</a> · <a href="#/privacy">Privacy notice</a></p>
    <a class="get-app no-standalone" href="#/app">${ic('phone', 18)}<span><b>Get the mobile app</b><br><span class="muted">iPhone and Android – free, no app store needed</span></span></a></form>
    <form data-submit="mfa" id="mfaForm" class="hidden"><h2>Check your e-mail</h2><p class="muted">We sent a 6-digit code to your e-mail address. It is valid for 10 minutes.</p>
    <label class="f" for="mfC">Code</label><input class="inp" id="mfC" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required style="font-size:20px;letter-spacing:.3em;max-width:200px">
    <label class="chk"><input type="checkbox" id="mfT" checked> Remember this device for 30 days</label>
    <div id="mfaErr" class="small" style="color:var(--red);min-height:20px;margin-top:8px" role="alert"></div><button class="btn pri" type="submit">Continue</button> <a class="btn" href="#/signin">Back</a></form>`);
  setTimeout(() => { const i = $('#siL'); if (i) i.focus(); }, 30);
};
let MFA_TICKET = null;
ACT.signin = async f => {
  const e = $('#authErr'); e.textContent = ''; const b = f.querySelector('button[type=submit]'); b.disabled = true;
  try {
    const r = await api('POST', 'auth/login', { login: $('#siL').value, password: $('#siP').value });
    if (r.mfa) { MFA_TICKET = r.ticket; $('#signinForm').classList.add('hidden'); $('#mfaForm').classList.remove('hidden'); $('#mfC').focus(); return; }
    await enter();
  } catch (err) { e.textContent = err.message; $('#siP').value = ''; $('#siP').focus(); } finally { b.disabled = false; }
};
ACT.mfa = async f => {
  const e = $('#mfaErr'); e.textContent = '';
  try { await api('POST', 'auth/mfa', { ticket: MFA_TICKET, code: $('#mfC').value, trust: $('#mfT').checked }); await enter(); }
  catch (err) { e.textContent = err.message; }
};
ACT.setup = async () => {
  const e = $('#authErr'); e.textContent = '';
  try { await api('POST', 'setup', { setupKey: $('#suK').value.trim(), name: $('#suN').value, userName: $('#suU').value, email: $('#suE').value, password: $('#suP').value }); S.status.initialized = true; await enter(); }
  catch (err) { e.textContent = err.message; }
};
ACT.link = async () => {
  const e = $('#authErr'); e.textContent = '';
  if ($('#lkP').value !== $('#lkR').value) { e.textContent = 'The two passwords do not match.'; return; }
  try { await api('POST', 'auth/link', { token: S.route.parts[1] || '', password: $('#lkP').value }); toast('Password saved – welcome!'); await enter(); }
  catch (err) { e.textContent = err.message; }
};
ACT.forgot = async () => {
  const m = $('#authMsg');
  try { const r = await api('POST', 'auth/forgot', { login: $('#fgL').value }); m.style.color = ''; m.textContent = r.message; }
  catch (err) { m.style.color = 'var(--red)'; m.textContent = err.message; }
};
async function enter() { S.me = null; $('#app').innerHTML = ''; $('#app').dataset.ready = ''; await loadMe(); go('#/'); }
