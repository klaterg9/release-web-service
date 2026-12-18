/* Shared helpers for portal pages. */
const CSRF = document.querySelector('meta[name="csrf"]')?.content || '';
// Site name and optional uploaded logo (admin console › 설정), filled in by the server.
const BRAND = document.querySelector('meta[name="brand"]')?.content || 'RWS';
const BRAND_LOGO = document.querySelector('meta[name="brand-logo"]')?.content || '';

const ICONS = {
  logo: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 7 9 12 4 17"/><line x1="12" y1="18" x2="20" y2="18"/></svg>',
  server: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="3" width="18" height="7" rx="1"/><rect x="3" y="14" width="18" height="7" rx="1"/><line x1="7" y1="6.5" x2="7.01" y2="6.5"/><line x1="7" y1="17.5" x2="7.01" y2="17.5"/></svg>',
  chart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 17 9 11 13 15 21 7"/><polyline points="15 7 21 7 21 13"/></svg>',
  list: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>',
  compare: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="6" y1="20" x2="6" y2="10"/><line x1="10" y1="20" x2="10" y2="4"/><line x1="16" y1="20" x2="16" y2="13"/><line x1="20" y1="20" x2="20" y2="8"/><line x1="3" y1="20" x2="22" y2="20"/></svg>',
  pie: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21.2 15.9A10 10 0 1 1 8 2.8"/><path d="M22 12A10 10 0 0 0 12 2v10z"/></svg>',
  gear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
  logout: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>',
  user: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>',
  copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="1"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/></svg>',
  check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>',
  refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><path d="M20.5 15a9 9 0 1 1-2.1-9.4L23 10"/></svg>',
  external: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>',
  eye: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>',
  eyeOff: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.9 17.9A10 10 0 0 1 12 20c-7 0-11-8-11-8a18 18 0 0 1 5.1-5.9M9.9 4.2A9 9 0 0 1 12 4c7 0 11 8 11 8a18 18 0 0 1-2.2 3.2M14.1 14.1a3 3 0 1 1-4.2-4.2"/><line x1="1" y1="1" x2="23" y2="23"/></svg>',
  ok: '<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="7" fill="currentColor"/><path d="M4.8 8.2l2.1 2.1 4.3-4.6" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  err: '<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="7" fill="currentColor"/><path d="M5.5 5.5l5 5m0-5l-5 5" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/></svg>',
  off: '<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" stroke-width="1.6"/><rect x="5.5" y="5.5" width="5" height="5" rx=".5" fill="currentColor"/></svg>',
  pending: '<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M8 4.5V8l2.4 1.6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  warn: '<svg viewBox="0 0 16 16"><path d="M8 1.5L15 14H1z" fill="currentColor"/><path d="M8 6v3.5M8 11.6v.1" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/></svg>',
  info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="11"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>',
  alert: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="7" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>',
  close: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>',
  caret: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>',
  search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.6" y2="16.6"/></svg>',
  download: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>',
  plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>',
  terminal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="18" rx="2"/><polyline points="6 9 10 12 6 15"/><line x1="12" y1="15" x2="17" y2="15"/></svg>',
  globe: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>',
  book: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5z"/><path d="M4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5"/></svg>',
  key: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="7.5" cy="15.5" r="5.5"/><path d="M11.5 11.5L22 1m-4 4l3 3m-6 0l2 2"/></svg>',
};

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

async function api(method, url, body) {
  const opts = { method, headers: { 'X-CSRF-Token': CSRF }, credentials: 'same-origin' };
  if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(url, opts);
  // A failed login is also a 401; only treat 401 as an expired session for other calls.
  if (res.status === 401 && !url.startsWith('/api/auth/login')) { location.href = '/login'; throw new Error(tx('세션이 만료되었습니다.')); }
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text();
  if (!res.ok) throw new Error((data && data.detail) || `${tx('요청 실패 ({0})', res.status)}`);
  return data;
}

/* Downloads need the CSRF header too, so fetch as a blob instead of linking. */
async function download(url, fallbackName) {
  const res = await fetch(url, { headers: { 'X-CSRF-Token': CSRF } });
  if (!res.ok) throw new Error(`${tx('다운로드 실패 ({0})', res.status)}`);
  const blob = await res.blob();
  const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') || '')?.[1] || fallbackName;
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/* ---------- formatting ---------- */
// YYYY-MM-DD HH:MM:SS in the server's time zone, whatever the UI language.
const TIME_FMT = new Intl.DateTimeFormat('en-US', { timeZone: SERVER_TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
function fmtTime(ts) {
  if (!ts) return '—';
  const d = typeof ts === 'number' ? new Date(ts * 1000) : new Date(ts);
  if (isNaN(d)) return '—';
  const p = Object.fromEntries(TIME_FMT.formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
}
function fmtAgo(ts) {
  if (!ts) return '—';
  const s = Math.floor(Date.now() / 1000 - ts);
  if (s < 60) return tx('방금 전');
  if (s < 3600) return `${tx('{0}분 전', Math.floor(s / 60))}`;
  if (s < 86400) return `${tx('{0}시간 전', Math.floor(s / 3600))}`;
  return `${tx('{0}일 전', Math.floor(s / 86400))}`;
}
function fmtDuration(fromIso) {
  if (!fromIso || fromIso.startsWith('0001')) return '—';
  const s = Math.max(0, Math.floor((Date.now() - new Date(fromIso)) / 1000));
  const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60);
  return d ? `${tx('{0}일 {1}시간', d, h)}` : h ? `${tx('{0}시간 {1}분', h, m)}` : `${tx('{0}분', m)}`;
}
function fmtBytes(b, digits = 1) {
  if (b == null || isNaN(b)) return '—';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (Math.abs(b) >= 1024 && i < u.length - 1) { b /= 1024; i++; }
  return `${b.toFixed(i ? digits : 0)} ${u[i]}`;
}
const fmtRate = (bps) => `${fmtBytes(bps)}/s`;
const fmtPct = (v, d = 1) => `${(v || 0).toFixed(d)}%`;
const fmtNum = (n) => (n || 0).toLocaleString(LOCALE);

/* ---------- status indicators ---------- */
function statusHtml(kind, text) {
  const icon = { ok: ICONS.ok, err: ICONS.err, off: ICONS.off, info: ICONS.pending, warn: ICONS.warn, busy: '<span class="spinner"></span>' }[kind];
  return `<span class="status ${kind === 'busy' ? 'info' : kind}">${icon}${esc(text)}</span>`;
}
const CONTAINER_STATUS = {
  running: ['ok', tx('실행 중')], exited: ['off', tx('중지됨')], created: ['off', tx('생성됨')],
  restarting: ['info', tx('재시작 중')], paused: ['warn', tx('일시정지')], dead: ['err', tx('오류')], none: ['off', tx('미생성')],
};
const BUSY_LABEL = { approve: tx('승인 처리 중'), revoke: tx('승인 취소 중'), start: tx('시작 중'), stop: tx('중지 중'), restart: tx('재시작 중'), reset: tx('초기화 중'), reset_password: tx('비밀번호 초기화 중'), ssh_password: tx('SSH 비밀번호 재발급 중'), kick: tx('세션 종료 중') };
function containerStatus(status, busyAction) {
  if (busyAction) return statusHtml('busy', BUSY_LABEL[busyAction] || tx('처리 중'));
  const [k, t] = CONTAINER_STATUS[status] || ['warn', status];
  return statusHtml(k, t);
}

function progressHtml(used, total, label) {
  const pct = total ? Math.min(100, used / total * 100) : 0;
  const cls = pct >= 90 ? 'err' : pct >= 75 ? 'warn' : '';
  return `<div class="progress"><div class="progress-bar"><i class="${cls}" style="width:${pct.toFixed(1)}%"></i></div>
    <div class="progress-text"><span>${label ?? `${fmtBytes(used)} / ${fmtBytes(total)}`}</span><span>${pct.toFixed(0)}%</span></div></div>`;
}

/* ---------- copy ---------- */
async function copyText(text, btn) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = Object.assign(document.createElement('textarea'), { value: text });
    document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
  }
  if (btn) {
    const old = btn.innerHTML;
    btn.innerHTML = ICONS.check;
    setTimeout(() => (btn.innerHTML = old), 1200);
  }
}
const copyBtn = (text, cls = 'inline-copy') => `<button class="${cls}" type="button" title="${tx('복사')}" data-copy="${esc(text)}">${ICONS.copy}</button>`;
const codeBox = (text, dark = false) => `<div class="codebox${dark ? ' dark' : ''}"><code>${esc(text)}</code><button type="button" title="${tx('복사')}" data-copy="${esc(text)}">${ICONS.copy}</button></div>`;
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-copy]');
  if (b) copyText(b.dataset.copy, b);
});

/* ---------- flash messages ---------- */
function flash(type, msg, ms = 4500) {
  let bar = $('.flashbar');
  if (!bar) { bar = document.createElement('div'); bar.className = 'flashbar'; document.body.appendChild(bar); }
  const el = document.createElement('div');
  el.className = `flash ${type}`;
  el.innerHTML = `${type === 'success' ? ICONS.ok : type === 'error' ? ICONS.err : ICONS.info}<div class="msg">${esc(msg)}</div><button aria-label="${tx('닫기')}">${ICONS.close}</button>`;
  el.querySelector('button').onclick = () => el.remove();
  bar.appendChild(el);
  if (ms) setTimeout(() => el.remove(), ms);
}

/* ---------- modal ---------- */
function modal({ title, body, confirmText = tx('확인'), cancelText = tx('취소'), danger = false, onConfirm, confirmMatch }) {
  return new Promise((resolve) => {
    const bd = document.createElement('div');
    bd.className = 'modal-backdrop';
    bd.innerHTML = `<div class="modal${danger ? ' danger' : ''}" role="dialog" aria-modal="true">
      <div class="modal-header"><h2>${esc(title)}</h2><button class="btn btn-link btn-icon" data-x aria-label="${tx('닫기')}">${ICONS.close}</button></div>
      <div class="modal-body">${body}${confirmMatch ? `<div class="field mt-4"><label>${tx('확인을 위해 <code>{0}</code> 을(를) 입력하세요.', esc(confirmMatch))}</label><input class="input" data-match autocomplete="off"></div>` : ''}<div class="field" data-err hidden><span class="error-text"></span></div></div>
      <div class="modal-footer"><button class="btn btn-link" data-x>${esc(cancelText)}</button><button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-ok>${esc(confirmText)}</button></div></div>`;
    document.body.appendChild(bd);
    const ok = bd.querySelector('[data-ok]');
    const match = bd.querySelector('[data-match]');
    if (match) { ok.disabled = true; match.oninput = () => (ok.disabled = match.value !== confirmMatch); setTimeout(() => match.focus()); }
    const close = (v) => { bd.remove(); document.removeEventListener('keydown', onKey); resolve(v); };
    const onKey = (e) => { if (e.key === 'Escape') close(false); };
    document.addEventListener('keydown', onKey);
    bd.querySelectorAll('[data-x]').forEach((b) => (b.onclick = () => close(false)));
    bd.addEventListener('mousedown', (e) => { if (e.target === bd) close(false); });
    ok.onclick = async () => {
      if (!onConfirm) return close(true);
      ok.disabled = true;
      const old = ok.innerHTML;
      ok.innerHTML = `<span class="spinner"></span>${esc(confirmText)}`;
      try {
        const r = await onConfirm(bd);
        close(r ?? true);
      } catch (err) {
        const box = bd.querySelector('[data-err]');
        box.hidden = false; box.querySelector('span').textContent = err.message;
        ok.disabled = false; ok.innerHTML = old;
      }
    };
  });
}

/* ---------- dropdowns ---------- */
document.addEventListener('click', (e) => {
  const toggle = e.target.closest('[data-dropdown]');
  $$('.dropdown-menu').forEach((m) => { if (!toggle || m !== toggle.nextElementSibling) m.hidden = true; });
  if (!toggle || toggle.disabled) return;
  const menu = toggle.nextElementSibling;
  menu.hidden = !menu.hidden;
  if (menu.hidden) return;
  // Fixed positioning lets the menu escape scrollable table containers.
  const r = toggle.getBoundingClientRect();
  Object.assign(menu.style, { position: 'fixed', right: `${window.innerWidth - r.right}px`, top: `${r.bottom + 4}px`, bottom: 'auto' });
  const h = menu.offsetHeight;
  if (r.bottom + 4 + h > window.innerHeight && r.top - 4 - h > 0) Object.assign(menu.style, { top: 'auto', bottom: `${window.innerHeight - r.top + 4}px` });
});
window.addEventListener('scroll', () => $$('.dropdown-menu').forEach((m) => (m.hidden = true)), true);

/* ---------- shell (top nav + side nav) ---------- */
function brandMark() {
  return BRAND_LOGO ? `<span class="brand-mark has-logo"><img src="${esc(BRAND_LOGO)}" alt=""></span>` : `<span class="brand-mark">${ICONS.logo}</span>`;
}
function renderShell({ user, role, title, nav, footer }) {
  const top = document.createElement('header');
  top.className = 'topnav';
  top.innerHTML = `
    <a class="brand" href="/">${brandMark()}${esc(BRAND)}<small>${esc(title)}</small></a>
    <div class="spacer"></div>
    <span class="nav-item nav-user">${ICONS.user}<span class="label">${esc(user)}</span><span class="nav-role">${role === 'admin' ? tx('관리자') : tx('학생')}</span></span>
    <button class="nav-item" id="logoutBtn">${tx('{0}<span class="label">로그아웃</span>', ICONS.logout)}</button>`;
  document.body.prepend(top);
  $('#logoutBtn').onclick = async () => {
    try { await api('POST', '/api/auth/logout'); } catch {}
    location.href = '/login';
  };
  const side = $('.sidenav');
  if (side && nav) {
    side.innerHTML = `<div class="sidenav-title">${esc(nav.title)}</div>` + nav.items.map((it) =>
      it.section ? `<div class="sidenav-section">${esc(it.section)}</div>`
        : it.divider ? '<div class="divider"></div>'
          : `<a href="${it.href}" data-nav="${it.key}"${it.external ? ' target="_blank" rel="noopener"' : ''}>${ICONS[it.icon] || ''}<span>${esc(it.label)}</span>${it.external ? ICONS.external.replace('<svg', '<svg style="width:12px;height:12px;margin-left:auto"') : ''}</a>`
    ).join('') + (footer ? `<div class="divider"></div><div class="sidenav-foot">${footer}</div>` : '');
  }
}
function setActiveNav(key) {
  $$('.sidenav a[data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === key));
}

/* ---------- charts ---------- */
const CHART_COLORS = ['#0073bb', '#ec7211', '#1d8102', '#8456ce', '#d13212', '#067f88', '#c33d69', '#687078'];
function lineChart(canvas, { labels, datasets, yFmt = (v) => v, yMax, stacked = false, integer = false }) {
  if (canvas._chart) canvas._chart.destroy();
  const ctx = canvas.getContext('2d');
  canvas._chart = new Chart(ctx, {
    type: 'line',
    data: {
      labels,
      datasets: datasets.map((d, i) => ({
        borderColor: d.color || CHART_COLORS[i], backgroundColor: (d.color || CHART_COLORS[i]) + (d.fill ? '22' : '00'),
        borderWidth: 2, pointRadius: 0, pointHoverRadius: 3, tension: 0.25, fill: !!d.fill, spanGaps: true, ...d,
      })),
    },
    options: {
      responsive: true, maintainAspectRatio: false, animation: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: datasets.length > 1, position: 'bottom', align: 'start', labels: { boxWidth: 12, boxHeight: 2, font: { size: 12 }, color: '#545b64', padding: 12 } },
        tooltip: { backgroundColor: '#232f3e', titleFont: { size: 12 }, bodyFont: { size: 12 }, padding: 8, cornerRadius: 2,
          callbacks: { label: (c) => ` ${c.dataset.label}: ${yFmt(c.parsed.y)}` } },
      },
      scales: {
        x: { grid: { display: false }, ticks: { color: '#687078', font: { size: 11 }, maxTicksLimit: 8, maxRotation: 0 }, border: { color: '#d5dbdb' } },
        y: { stacked, beginAtZero: true, max: yMax, grid: { color: '#eaeded' }, border: { display: false },
          ticks: { color: '#687078', font: { size: 11 }, maxTicksLimit: 5, precision: integer ? 0 : undefined, callback: (v) => yFmt(v) } },
      },
    },
  });
  return canvas._chart;
}
function barChart(canvas, { labels, datasets, stacked = true, yFmt = (v) => v }) {
  if (canvas._chart) canvas._chart.destroy();
  canvas._chart = new Chart(canvas.getContext('2d'), {
    type: 'bar',
    data: { labels, datasets: datasets.map((d, i) => ({ backgroundColor: d.color || CHART_COLORS[i], borderRadius: 1, maxBarThickness: 28, ...d })) },
    options: {
      responsive: true, maintainAspectRatio: false, animation: false,
      plugins: {
        legend: { display: datasets.length > 1, position: 'bottom', align: 'start', labels: { boxWidth: 12, boxHeight: 12, font: { size: 12 }, color: '#545b64', padding: 12 } },
        tooltip: { backgroundColor: '#232f3e', padding: 8, cornerRadius: 2, mode: 'index', intersect: false },
      },
      scales: {
        x: { stacked, grid: { display: false }, ticks: { color: '#687078', font: { size: 11 }, maxRotation: 0, autoSkip: true, maxTicksLimit: 15 }, border: { color: '#d5dbdb' } },
        y: { stacked, beginAtZero: true, grid: { color: '#eaeded' }, border: { display: false }, ticks: { color: '#687078', font: { size: 11 }, maxTicksLimit: 5, precision: 0, callback: (v) => yFmt(v) } },
      },
    },
  });
}
const tsLabel = (ts, long) => {
  const d = new Date(ts * 1000);
  const o = long ? { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' } : { hour: '2-digit', minute: '2-digit' };
  return d.toLocaleString(LOCALE, { timeZone: SERVER_TZ, hour12: false, ...o });
};

/* ---------- sortable tables ----------
   Every <table class="table"> with a <thead> sorts by clicking a header: ascending → descending → original order.
   A cell sorts by its data-sort attribute when present, else an <input>'s value, else its text
   ("1.2 GB", "35%", "3분 전" / "3 min ago", "2026-12-04 15:30" and plain numbers compare by value; '—' and blanks go last).
   Pages redraw tables with innerHTML on every poll, so the chosen column is remembered per page + table
   and re-applied whenever a header without aria-sort shows up again.
   Opt out: class "no-sort" on the table or a <th>. Checkbox and empty headers never sort. */
const TABLE_SORT_KEY = 'rws.tableSort';
const BYTE_UNITS = { B: 1, KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3, TB: 1024 ** 4 };
const AGO_UNITS = { 분: 60, 시간: 3600, 일: 86400, min: 60, h: 3600, d: 86400 };

function sortStates() {
  try { return JSON.parse(sessionStorage.getItem(TABLE_SORT_KEY)) || {}; } catch { return {}; }
}
function tableSortId(table) {
  const host = table.id ? table : table.closest('[id]');
  const n = host ? [...document.querySelectorAll(`#${CSS.escape(host.id)} table.table`)].indexOf(table) : 0;
  return `${location.pathname}#${host ? host.id : ''}:${n}`;
}
function sortableHeader(th) {
  return th && !th.classList.contains('no-sort') && !th.classList.contains('col-check') && th.textContent.trim() !== '' && th.colSpan === 1;
}
function sortableTable(table) {
  return table.matches('table.table:not(.no-sort)') && table.tHead && table.tBodies[0]
    && !table.tBodies[0].querySelector('tr.group-row');
}
function cellSortValue(td) {
  if (!td) return null;
  if (td.dataset.sort !== undefined) {
    const n = Number(td.dataset.sort);
    return td.dataset.sort === '' ? null : Number.isFinite(n) ? n : td.dataset.sort;
  }
  const input = td.querySelector('input:not([type=checkbox]), select');
  const t = (input ? input.value : td.textContent).replace(/\s+/g, ' ').trim();
  if (!t || t === '—' || t === '-') return null;
  if (t === tx('방금 전')) return -1;
  let m = t.match(/^(\d+)\s*(분|시간|일) 전/) || t.match(/^(\d+)\s*(min|h|d) ago/);
  if (m) return -(m[1] * AGO_UNITS[m[2]]);        // "3분 전" is newer (larger) than "2일 전"
  m = t.match(/^(-?[\d,]*\.?\d+)\s*(B|KB|MB|GB|TB)\b/);
  if (m) return parseFloat(m[1].replace(/,/g, '')) * BYTE_UNITS[m[2]];
  if (/^\d{4}-\d\d-\d\d/.test(t)) return t;        // timestamps sort as text
  m = t.match(/^-?[\d,]*\.?\d+(?=$|[\s%개회번초분건×/→]|[^\d.,:-])/);
  if (m) return parseFloat(m[0].replace(/,/g, ''));
  return t;
}
const SORT_COLLATOR = new Intl.Collator(LOCALE, { numeric: true, sensitivity: 'base' });

function applyTableSort(table, col, dir) {
  const body = table.tBodies[0];
  const rows = [...body.rows];
  if (rows.length < 2 || rows.some((r) => r.cells.length === 1 && r.cells[0].colSpan > 1)) {
    markSortHeader(table, col, dir);
    return;
  }
  rows.forEach((r, i) => { if (r.dataset.origIndex === undefined) r.dataset.origIndex = i; });
  const keyed = rows.map((r) => ({ r, v: dir ? cellSortValue(r.cells[col]) : null }));
  keyed.sort((a, b) => {
    if (!dir) return a.r.dataset.origIndex - b.r.dataset.origIndex;
    if (a.v === null || b.v === null) return (a.v === null) - (b.v === null);     // blanks last either way
    const c = typeof a.v === 'number' && typeof b.v === 'number' ? a.v - b.v : SORT_COLLATOR.compare(String(a.v), String(b.v));
    return dir === 'asc' ? c : -c;
  });
  body.append(...keyed.map((k) => k.r));
  markSortHeader(table, col, dir);
}
function markSortHeader(table, col, dir) {
  [...table.tHead.rows[0].cells].forEach((th, i) => {
    if (!sortableHeader(th)) return;
    th.classList.add('sortable');
    th.setAttribute('aria-sort', i === col && dir ? (dir === 'asc' ? 'ascending' : 'descending') : 'none');
  });
}
function prepareTables() {
  const states = sortStates();
  document.querySelectorAll('table.table').forEach((table) => {
    if (!sortableTable(table)) return;
    const head = table.tHead.rows[0];
    if (!head || head.querySelector('th[aria-sort]')) return;      // already prepared since the last redraw
    const s = states[tableSortId(table)];
    if (s && sortableHeader(head.cells[s.col])) applyTableSort(table, s.col, s.dir);
    else markSortHeader(table, -1, null);
  });
}
document.addEventListener('click', (e) => {
  const th = e.target.closest('table.table > thead > tr > th');
  if (!th || e.target.closest('input, button, a, label, select') || !sortableHeader(th)) return;
  const table = th.closest('table');
  if (!sortableTable(table)) return;
  const col = th.cellIndex;
  const cur = th.getAttribute('aria-sort');
  const dir = cur === 'ascending' ? 'desc' : cur === 'descending' ? null : 'asc';
  const states = sortStates(), id = tableSortId(table);
  if (dir) states[id] = { col, dir }; else delete states[id];
  try { sessionStorage.setItem(TABLE_SORT_KEY, JSON.stringify(states)); } catch {}
  applyTableSort(table, col, dir);
});
let sortScan = 0;
new MutationObserver(() => { if (!sortScan) sortScan = requestAnimationFrame(() => { sortScan = 0; prepareTables(); }); })
  .observe(document.documentElement, { childList: true, subtree: true });
