/* Admin console: client-side routed pages under /admin. */
renderShell({
  user: 'admin', role: 'admin', title: tx('관리 콘솔'),
  nav: {
    title: `${BRAND} ${tx('관리')}`,
    items: [
      { key: 'setup', href: '/admin/setup', icon: 'check', label: tx('초기 설정') },
      { section: tx('실습 서버') },
      { key: 'instances', href: '/admin', icon: 'server', label: tx('인스턴스') },
      { key: 'proxies', href: '/admin/proxies', icon: 'globe', label: tx('리버스 프록시') },
      { key: 'monitoring', href: '/admin/monitoring', icon: 'chart', label: tx('서버 모니터링') },
      { section: tx('기록') },
      { key: 'events', href: '/admin/events', icon: 'list', label: tx('이벤트 로그') },
      { key: 'analytics', href: '/admin/analytics', icon: 'pie', label: tx('활동 분석') },
      { key: 'compare', href: '/admin/compare', icon: 'compare', label: tx('비교 분석') },
      { section: tx('구성') },
      { key: 'ports', href: '/admin/ports', icon: 'terminal', label: tx('SSH 포트') },
      { key: 'security', href: '/admin/security', icon: 'alert', label: tx('접속 차단') },
      { key: 'images', href: '/admin/images', icon: 'download', label: tx('워크스페이스 이미지') },
      { key: 'settings', href: '/admin/settings', icon: 'gear', label: tx('설정') },
      { key: 'password', href: '/password', icon: 'key', label: tx('관리자 비밀번호 변경') },
    ],
  },
  footer: tx('{0} 기준', SERVER_TZ),
});

const app = $('#app');
const DEFAULT_PW = document.querySelector('meta[name="default-pw"]')?.content || '';
let timer = null;
let pageToken = 0;

/* ---------- router ---------- */
const routes = [
  [/^\/admin\/?$/, 'instances', pageInstances],
  [/^\/admin\/instances\/(user\d{2})\/?$/, 'instances', pageInstance],
  [/^\/admin\/proxies\/?$/, 'proxies', pageProxies],
  [/^\/admin\/monitoring\/?$/, 'monitoring', pageMonitoring],
  [/^\/admin\/events\/?$/, 'events', pageEvents],
  [/^\/admin\/analytics\/?$/, 'analytics', pageAnalytics],
  [/^\/admin\/settings\/?$/, 'settings', pageSettings],
  [/^\/admin\/compare\/?$/, 'compare', pageCompare],
  [/^\/admin\/ports\/?$/, 'ports', pagePorts],
  [/^\/admin\/security\/?$/, 'security', pageSecurity],
  [/^\/admin\/images\/?$/, 'images', pageImages],
  [/^\/admin\/setup\/?$/, 'setup', pageSetup],
];
function navigate(path, push = true) {
  if (push) history.pushState({}, '', path);
  clearInterval(timer); timer = null;
  const token = ++pageToken;
  const [re, key, fn] = routes.find(([r]) => r.test(location.pathname)) || routes[0];
  const m = location.pathname.match(re);
  setActiveNav(key);
  app.innerHTML = tx('<div class="loading"><span class="spinner"></span>불러오는 중</div>');
  window.scrollTo(0, 0);
  fn(m?.[1], () => token === pageToken).catch((e) => {
    if (token === pageToken) app.innerHTML = `<div class="alert error">${ICONS.alert}<div class="alert-body">${esc(e.message)}</div></div>`;
  });
}
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[href^="/admin"]');
  if (a && !a.target && !e.metaKey && !e.ctrlKey && !e.shiftKey && e.button === 0) { e.preventDefault(); navigate(a.getAttribute('href')); }
});
window.addEventListener('popstate', () => navigate(location.pathname, false));
const poll = (fn, ms) => { clearInterval(timer); timer = setInterval(() => { if (!document.hidden && !$('.modal-backdrop') && !$('.dropdown-menu:not([hidden])')) fn(); }, ms); };

function crumbs(...parts) {
  return `<div class="breadcrumbs">${[BRAND, ...parts].map((p, i, a) => (i < a.length - 1 && typeof p === 'object') ? `<a href="${p.href}">${esc(p.label)}</a>` : `<span>${esc(p.label ?? p)}</span>`).join('<span class="sep">›</span>')}</div>`;
}
function pageHeader(title, desc, actions = '', extra = '') {
  return `<div class="page-header"><div><div class="title-row"><h1>${title}</h1>${extra}</div>${desc ? `<p class="desc">${desc}</p>` : ''}</div><div class="actions">${actions}</div></div>`;
}
const kv = (label, value) => `<div class="kv-item"><div class="kv-label">${esc(label)}</div><div class="kv-value">${value}</div></div>`;
const metric = (label, value, sub = '', extra = '') => `<div class="container metric"><div class="metric-label">${label}</div><div class="metric-value">${value}</div>${sub ? `<div class="metric-sub">${sub}</div>` : ''}${extra}</div>`;
const valUnit = (s) => { const [v, u] = String(s).split(' '); return `${v}<small>${u || ''}</small>`; };

// Workspace images (key -> label), loaded from the server's image registry.
let IMAGES = { codex: tx('Codex 실습 (Codex CLI 포함)'), basic: tx('기본 (Claude Code 실습용)') };
async function loadImages() {
  try { IMAGES = (await api('GET', '/api/admin/images/labels')).labels; } catch (_) { /* keep built-ins */ }
}
const imageBadge = (key) => `<span class="badge ${key === 'codex' ? 'blue' : ''}">${esc(key === 'codex' ? 'Codex' : key === 'basic' ? tx('기본') : key)}</span>`;
// What the container really runs; the configured image is only a plan until one exists.
const imageCell = (image, actual) => actual
  ? imageBadge(actual) + (actual !== image ? `<div class="mt-2"><span class="badge orange" title="${tx('설정된 이미지: {0}', esc(IMAGES[image] || image))}">${tx('설정과 다름</span>')}</div>` : '')
  : `<span class="muted" title="${tx('컨테이너가 아직 없습니다. 시작하면 이 이미지로 만들어집니다.')}">${esc(image === 'codex' ? 'Codex' : image === 'basic' ? tx('기본') : image)} ${tx('· 미생성</span>')}`;
const imageOptions = (cur) => Object.entries(IMAGES).map(([k, l]) => `<option value="${k}" ${k === cur ? 'selected' : ''}>${l}</option>`).join('');

const ACTIONS = {
  approve: { label: tx('승인'), done: tx('승인했습니다') },
  revoke: { label: tx('승인 취소'), done: tx('승인을 취소했습니다'), danger: true, confirm: tx('인스턴스가 중지되고 배포 주소가 비활성화됩니다. 파일은 유지됩니다.') },
  disable: { label: tx('계정 비활성화'), done: tx('비활성화했습니다'), danger: true, confirm: tx('로그인이 막히고 인스턴스가 중지되며 배포 주소가 비활성화됩니다. <strong>파일과 설정은 유지</strong>되고, 이 계정의 메모리는 전체 할당에서 빠져 다른 계정에 나눠 줄 수 있습니다.') },
  enable: { label: tx('계정 활성화'), done: tx('활성화했습니다 (승인 대기 상태)') },
  start: { label: tx('시작'), done: tx('시작했습니다') },
  stop: { label: tx('중지'), done: tx('중지했습니다'), confirm: tx('실행 중인 프로그램과 SSH 연결이 종료됩니다. 파일은 유지됩니다.') },
  restart: { label: tx('재시작'), done: tx('재시작했습니다'), confirm: tx('실행 중인 프로그램과 SSH 연결이 종료됩니다. 파일은 유지됩니다.') },
  reset: { label: tx('초기화'), done: tx('초기화했습니다'), danger: true, confirm: tx('<strong>홈 디렉터리의 모든 파일과 설치한 프로그램이 삭제</strong>되고 새 인스턴스로 다시 만들어집니다. 추가 배포 주소도 삭제되고 기본 배포 주소는 기본 포트로 돌아갑니다. <strong>로그인 비밀번호는 기본값으로, SSH 비밀번호는 새 값으로 초기화</strong>되고 웹 세션이 로그아웃됩니다. 되돌릴 수 없습니다.'), match: true },
  set_password: { label: tx('로그인 비밀번호 재설정…'), done: tx('로그인 비밀번호를 재설정했습니다') },
  reset_password: { label: tx('로그인 비밀번호 초기화 (기본값)'), done: `${tx('로그인 비밀번호를 기본값({0})으로 초기화했습니다', DEFAULT_PW)}`, confirm: `${tx('포털 로그인 비밀번호가 기본값 <code>{0}</code> 으로 초기화되고 웹 세션이 로그아웃됩니다. SSH 비밀번호는 바뀌지 않습니다.', esc(DEFAULT_PW))}` },
  ssh_password: { label: tx('SSH 비밀번호 재발급'), done: tx('SSH 비밀번호를 재발급했습니다'), confirm: tx('새 SSH 비밀번호가 생성되어 바로 적용됩니다. 접속 중인 세션은 유지되며, 학생은 포털에서 새 비밀번호를 확인해야 합니다.') },
  kick: { label: tx('웹 세션 종료'), done: tx('웹 세션을 종료했습니다'), confirm: tx('이 사용자의 포털 로그인 세션을 모두 종료합니다.') },
  set_image: { label: tx('이미지 변경…'), done: tx('이미지를 변경했습니다') },
  set_memory: { label: tx('메모리 설정…'), done: tx('메모리를 설정했습니다') },
};

async function runAction(action, names, after) {
  const a = ACTIONS[action];
  if (action === 'set_password') {
    return modal({
      title: `${tx('로그인 비밀번호 재설정 —')} ${names[0]}`, confirmText: tx('재설정'),
      body: `<p>${tx('학생이 포털 로그인 비밀번호를 잊었을 때 새 비밀번호를 지정합니다. 웹 세션은 로그아웃되고 SSH 비밀번호는 바뀌지 않습니다.')}</p>
        <div class="field mt-4"><label>${tx('새 로그인 비밀번호')}</label><input class="input" id="newPw" type="text" autocomplete="off" placeholder="${tx('4자 이상')}">${tx('<span class="hint">학생에게 전달한 뒤 본인이 변경하도록 안내하세요.</span>')}</div>`,
      onConfirm: async () => {
        await api('POST', `/api/admin/users/${names[0]}/password`, { password: $('#newPw').value });
        flash('success', `${names[0]}: ${a.done}.`);
        after && after();
      },
    });
  }
  const many = names.length > 1;
  const who = many ? `${tx('{0}개 계정', names.length)}` : names[0];
  if (action === 'set_memory') return distributeMemory(await api('GET', '/api/admin/overview'), names);
  if (action === 'set_image') {
    return modal({
      title: `${tx('이미지 변경 —')} ${who}`, confirmText: tx('변경'),
      body: `<p>${tx('선택한 이미지로 컨테이너를 다시 만듭니다. <strong>홈 디렉터리 파일은 유지</strong>되고, apt 로 설치한 패키지 등 홈 밖의 변경 사항은 사라집니다. 아직 컨테이너가 없는 계정은 다음 시작 때 적용됩니다.')}</p>
        ${many ? `<p class="text-muted text-sm">${names.map(esc).join(', ')}</p>` : ''}
        <div class="field mt-4"><label>${tx('이미지')}</label><select class="input" id="newImg">${imageOptions(many ? '' : ctxRows[names[0]]?.image)}</select></div>`,
      onConfirm: async () => {
        const image = $('#newImg').value;
        const res = await Promise.allSettled(names.map((n) => api('PATCH', `/api/admin/users/${n}`, { image })));
        const failed = names.filter((_, k) => res[k].status === 'rejected');
        if (failed.length) flash('error', `${tx('실패: {0} —', failed.join(', '))} ${res.find((r) => r.status === 'rejected').reason.message}`, 8000);
        else flash('success', `${who}: ${a.done}.`);
        after && after();
      },
    });
  }
  if (a.confirm || many) {
    const ok = await modal({
      title: `${a.label} — ${who}`, danger: !!a.danger, confirmText: a.label,
      body: `<p>${a.confirm || `${tx('{0}에 대해 ‘{1}’ 작업을 실행합니다.', who, a.label)}`}</p>${many ? `<p class="text-muted text-sm">${names.map(esc).join(', ')}</p>` : ''}`,
      confirmMatch: a.match ? (many ? tx('초기화') : names[0]) : undefined,
    });
    if (!ok) return;
  }
  try {
    if (many) {
      await api('POST', '/api/admin/bulk', { action, usernames: names });
      flash('info', `${tx('{0}에 대한 ‘{1}’ 작업을 시작했습니다. 진행 상황은 목록에서 확인하세요.', who, a.label)}`);
    } else {
      flash('info', `${tx('{0}: {1} 진행 중…', who, a.label)}`, 2500);
      await api('POST', `/api/admin/users/${names[0]}/action`, { action });
      flash('success', `${who}: ${a.done}.`);
    }
  } catch (e) { flash('error', e.message, 8000); }
  after && after();
}

function actionItems(id, u) {
  const item = (k, cond = true) => `<button data-act="${k}" data-users="${esc(id)}" ${cond ? '' : 'disabled'} ${ACTIONS[k].danger ? 'class="danger"' : ''}>${ACTIONS[k].label}</button>`;
  const running = u ? u.status === 'running' : true;
  const approved = u ? u.approved : true;
  const disabled = u ? u.disabled : false;
  return `<div class="group">${tx('인스턴스 상태')}</div>${item('start', !u || (approved && !running))}${item('stop', !u || running)}${item('restart', !u || (approved && running))}
      <div class="sep"></div><div class="group">${tx('계정')}</div>${item('approve', !u || (!approved && !disabled))}${item('set_image')}${item('set_memory', !disabled)}${item('set_password', !!u)}${item('reset_password')}${item('ssh_password')}${item('kick')}
      <div class="sep"></div>${item('revoke', !u || approved)}${item(disabled ? 'enable' : 'disable', true)}${u ? '' : item('enable')}${item('reset')}`;
}
function actionMenu(id, u, label = tx('작업'), primary = false) {
  return `<div class="dropdown"><button class="btn ${primary ? 'btn-primary' : ''}" data-dropdown>${label}${ICONS.caret}</button>
    <div class="dropdown-menu" hidden>${actionItems(id, u)}</div></div>`;
}

/* Right-click menu on instance rows: acts on the selection when the row is part of it. */
let ctxRows = {};
function openContextMenu(e, username) {
  closeContextMenu();
  const multi = selected.has(username) && selected.size > 1;
  const menu = document.createElement('div');
  menu.className = 'dropdown-menu context-menu';
  menu.innerHTML = `<div class="ctx-title">${multi ? `${tx('{0}개 선택됨', selected.size)}` : esc(username)}</div>
    ${actionItems(multi ? '__selected__' : username, multi ? null : ctxRows[username])}
    ${multi ? '' : `<div class="sep"></div><button data-open="${esc(username)}">${tx('상세 보기')}</button>`}`;
  document.body.appendChild(menu);
  const { innerWidth: W, innerHeight: H } = window;
  menu.style.left = `${Math.min(e.clientX, W - menu.offsetWidth - 8)}px`;
  menu.style.top = `${Math.max(8, Math.min(e.clientY, H - menu.offsetHeight - 8))}px`;
  e.target.closest('tr')?.classList.add('ctx-active');
  menu.querySelector('[data-open]')?.addEventListener('click', () => navigate(`/admin/instances/${username}`));
}
function closeContextMenu() {
  $$('.context-menu').forEach((m) => m.remove());
  $$('tr.ctx-active').forEach((t) => t.classList.remove('ctx-active'));
}
document.addEventListener('contextmenu', (e) => {
  const tr = e.target.closest('#tbl tbody tr[data-user]');
  if (!tr || e.shiftKey) return;  // Shift+right-click keeps the browser menu
  e.preventDefault();
  openContextMenu(e, tr.dataset.user);
});
document.addEventListener('click', (e) => { if (!e.target.closest('.context-menu') || e.target.closest('button:not([disabled])')) setTimeout(closeContextMenu); });
document.addEventListener('keydown', (e) => e.key === 'Escape' && closeContextMenu());
window.addEventListener('scroll', closeContextMenu, true);
window.addEventListener('resize', closeContextMenu);

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const names = b.dataset.users === '__selected__' ? [...selected] : [b.dataset.users];
  if (!names.length) return flash('info', tx('먼저 목록에서 계정을 선택하세요.'));
  runAction(b.dataset.act, names, () => navigate(location.pathname, false));
});

const approvalBadge = (u) => u.disabled ? tx('<span class="badge red">비활성</span>')
  : u.approved ? tx('<span class="badge green">승인됨</span>') : tx('<span class="badge">미승인</span>');

/* Set the memory limit of several active accounts at once (default: split what is free evenly). */
function distributeMemory(d, names) {
  const active = d.users.filter((u) => !u.disabled);
  const targets = (names && names.length ? active.filter((u) => names.includes(u.username)) : active);
  if (!targets.length) return flash('info', tx('메모리를 나눌 활성 계정이 없습니다.'));
  const tset = new Set(targets.map((u) => u.username));
  const others = active.filter((u) => !tset.has(u.username)).reduce((a, u) => a + u.mem_mb, 0);
  const cap = d.summary.mem_capacity_mb, max = d.summary.mem_max_mb;
  const even = Math.max(128, Math.min(max, Math.floor((cap - others) / targets.length / 64) * 64));
  const preview = () => {
    const v = +$('#distMem').value || 0;
    const total = others + v * targets.length;
    $('#distHint').innerHTML = total > cap
      ? `${tx('<span style="color:var(--error)">전체 할당 {0}MB · 수용량 {1}MB 초과 ({2}MB)</span>', total, cap, total - cap)}`
      : `${tx('전체 할당 {0} / {1}MB · 계정당 최대 {2}MB', total, cap, max)}`;
  };
  const disabledN = d.users.length - active.length;
  modal({
    title: `${tx('메모리 일괄 설정 — {0}개 계정', targets.length)}`, confirmText: tx('적용'),
    body: `<p>${tx('{0}의 메모리 한도를 같은 값으로 바꿉니다. 실행 중인 컨테이너에도 <strong>재시작 없이 바로 적용</strong>됩니다.', names && names.length ? tx('선택한 활성 계정') : tx('모든 활성 계정'))}
        ${disabledN ? `${tx('비활성 계정 {0}개는 계산에서 빠집니다.', disabledN)}` : ''}</p>
      <p class="text-muted text-sm">${targets.map((u) => esc(u.username)).join(', ')}</p>
      <div class="field mt-4"><label>${tx('계정당 메모리 (MB)')}</label><input class="input" id="distMem" type="number" step="64" min="128" max="${max}" value="${even}">
        ${tx('<span class="hint" id="distHint"></span><span class="hint">균등 분배 값: {0}MB (호스트 수용량 {1}MB{2})</span>', even, cap, others ? ` ${tx('− 다른 활성 계정 {0}MB', others)}` : '')}</div>`,
    onConfirm: async () => {
      const r = await api('POST', '/api/admin/memory/distribute', { usernames: targets.map((u) => u.username), mem_mb: +$('#distMem').value });
      const failed = Object.entries(r.failed || {});
      if (failed.length) flash('error', `${tx('일부 실패 (현재 사용량보다 낮게 줄일 수 없음 등):')} ${failed.map(([n, e]) => `${n} — ${e}`).join('; ')}`, 10000);
      flash(failed.length ? 'info' : 'success', `${tx('{0}개 계정의 메모리를 {1}MB로 설정했습니다.', r.updated.length, r.mem_mb)}`);
      if (r.warning) flash('error', r.warning, 10000);
      navigate(location.pathname, false);
    },
  });
  setTimeout(() => { preview(); $('#distMem').oninput = preview; });
}

/* =====================================================================
   Instances list
   ===================================================================== */
const selected = new Set();
let selAnchor = null;   // last row clicked; Shift+click or middle-click selects up to here
let listFilter = 'all';
let listQuery = '';

async function pageInstances(_, alive) {
  const data = await api('GET', '/api/admin/overview');
  if (!alive()) return;
  const s = data.summary, h = data.host;
  const setupFails = data.setup_fails || 0;
  app.innerHTML = `${crumbs(tx('관리 콘솔'), tx('인스턴스'))}
    ${pageHeader(`${tx('인스턴스 <span class="text-muted" style="font-weight:400">({0})</span>', s.total)}`, tx('학생 계정별 실습 서버(Docker 컨테이너)를 승인·관리합니다. 행을 우클릭하면 작업 메뉴가 열립니다.'))}
    <div class="stack">
      ${setupFails ? `<div class="alert error">${ICONS.alert}<div class="alert-body"><div class="alert-title">${tx('초기 설정에서 조치가 필요한 항목 {0}개', setupFails)}</div><div>${tx('<a href="/admin/setup">초기 설정</a>에서 확인하세요.')}</div></div></div>` : ''}
      ${s.pending_requests ? `<div class="alert warning">${ICONS.alert}<div class="alert-body"><div class="alert-title">${tx('승인 요청 {0}건', s.pending_requests)}</div><div>${tx('로그인 후 승인을 기다리는 학생이 있습니다.')} <button class="btn btn-sm mt-2" id="approveRequested">${tx('요청한 계정 모두 승인')}</button></div></div></div>` : ''}
      <div class="grid grid-6" id="tiles"></div>
      <div class="container">
        <div class="container-header"><div><h2>${tx('계정 및 인스턴스 <span class="counter" id="cnt"></span>')}</h2><div class="sub">${tx('SSH 호스트: <span class="mono">{0}</span> · 10초마다 자동 갱신 · 휠 클릭 또는 Shift+클릭으로 범위 선택', esc(data.ssh_host))}</div></div>
          <div class="actions"><button class="btn btn-icon" id="refresh" title="${tx('새로고침')}">${ICONS.refresh}</button><button class="btn" id="distMemBtn" title="${tx('선택한 계정(없으면 모든 활성 계정)의 메모리를 한 번에 설정')}">${tx('메모리 분배')}</button>${actionMenu('__selected__', null, tx('선택 항목 작업'))}</div></div>
        <div class="table-tools">
          <div class="search grow">${ICONS.search}<input class="input" id="q" placeholder="${tx('사용자 이름, 포트, 이미지, 메모로 검색')}" value="${esc(listQuery)}"></div>
          <div class="segmented" id="filter">
            ${[['all', tx('전체')], ['running', tx('실행 중')], ['requested', tx('승인 요청')], ['approved', tx('승인됨')], ['unapproved', tx('미승인')], ['disabled', tx('비활성')]].map(([k, l]) => `<button data-f="${k}" class="${listFilter === k ? 'active' : ''}">${l}</button>`).join('')}
          </div>
          <span class="text-muted text-sm" id="selInfo"></span>
        </div>
        <div class="table-wrap"><table class="table table-dense" id="tbl"></table></div>
      </div>
    </div>`;
  const renderTiles = (d) => {
    const s = d.summary, h = d.host;
    $('#tiles').innerHTML = [
      metric(tx('승인된 계정'), `${s.approved}<small>/ ${s.active}</small>`, s.active < s.total ? `${tx('활성 {0} · 비활성', s.active)} ${s.total - s.active}` : ''),
      metric(tx('실행 중'), `${tx('{0}<small>개</small>', s.running)}`),
      metric(tx('승인 요청'), `${tx('{0}<small>건</small>', s.pending_requests)}`),
      metric(tx('활성 SSH 세션'), `${s.ssh_sessions}`),
      metric(tx('호스트 CPU'), h ? `${h.cpu.toFixed(1)}<small>%</small>` : '—', h ? `load ${h.load1.toFixed(2)}` : ''),
      metric(tx('메모리 할당 (활성 계정 한도 합)'), `${(s.mem_allocated_mb / 1024).toFixed(1)}<small>/ ${(s.mem_capacity_mb / 1024).toFixed(1)} GB</small>`,
        s.mem_allocated_mb > s.mem_capacity_mb ? `${tx('<span style="color:var(--error);font-weight:700">초과 {0}MB</span>', s.mem_allocated_mb - s.mem_capacity_mb)}` : `${tx('여유 {0}MB · 실사용', s.mem_capacity_mb - s.mem_allocated_mb)} ${h ? fmtBytes(h.mem_used, 1) : '—'}`,
        progressHtml(s.mem_allocated_mb, s.mem_capacity_mb, ' ')),
    ].join('');
  };
  const renderTable = (d) => {
    ctxRows = Object.fromEntries(d.users.map((u) => [u.username, u]));
    let rows = d.users.filter((u) =>
      listFilter === 'all' || (listFilter === 'running' && u.status === 'running') ||
      (listFilter === 'requested' && !u.approved && u.requested_at) || (listFilter === 'approved' && u.approved) ||
      (listFilter === 'unapproved' && !u.approved && !u.disabled) || (listFilter === 'disabled' && u.disabled));
    if (listQuery) rows = rows.filter((u) => `${u.username} ${u.ssh_port} ${u.ssh_public_port || ''} ${u.container_image || u.image} ${IMAGES[u.container_image || u.image] || ''} ${u.note || ''}`.toLowerCase().includes(listQuery.toLowerCase()));
    $('#cnt').textContent = `(${rows.length})`;
    $('#selInfo').textContent = selected.size ? `${tx('{0}개 선택됨', selected.size)}` : '';
    const allSel = rows.length && rows.every((u) => selected.has(u.username));
    $('#tbl').innerHTML = `<thead><tr><th class="col-check"><label class="check"><input type="checkbox" id="selAll" ${allSel ? 'checked' : ''}></label></th>
      <th>${tx('사용자')}</th><th>${tx('이미지')}</th><th>${tx('승인')}</th><th>${tx('인스턴스 상태')}</th><th class="num" title="${tx('외부(게이트웨이) 포트 → 내부 포트')}">${tx('SSH 포트')}</th><th class="num">CPU</th><th>${tx('메모리')}</th><th>${tx('홈 디스크')}</th><th class="num">SSH</th><th>${tx('마지막 로그인')}</th><th>${tx('메모')}</th><th></th></tr></thead>
      <tbody>${rows.length ? rows.map((u) => `<tr data-user="${u.username}" class="${selected.has(u.username) ? 'selected' : ''}" ${u.disabled ? 'style="opacity:.55"' : ''}>
        <td class="col-check"><label class="check"><input type="checkbox" data-sel="${u.username}" ${selected.has(u.username) ? 'checked' : ''}></label></td>
        <td><a href="/admin/instances/${u.username}"><strong>${u.username}</strong></a></td>
        <td class="nowrap">${imageCell(u.image, u.container_image)}</td>
        <td>${u.disabled || u.approved ? approvalBadge(u) : u.requested_at ? `<span class="badge orange" title="${fmtTime(u.requested_at)}">${tx('요청됨</span>')} <button class="btn btn-sm" data-act="approve" data-users="${u.username}">${tx('승인')}</button>` : tx('<span class="badge">미승인</span>')}</td>
        <td>${containerStatus(u.status, u.busy)}</td>
        <td class="num mono nowrap">${u.ssh_public_port ? `<strong>${u.ssh_public_port}</strong>` : tx('<span class="badge orange">미지정</span>')}<div class="text-sm muted">→ ${u.ssh_port}</div></td>
        <td class="num">${u.status === 'running' ? fmtPct(u.cpu) : '<span class="muted">—</span>'}</td>
        <td>${u.status === 'running' ? progressHtml(u.mem, u.mem_mb * 1048576, fmtBytes(u.mem)) : '<span class="muted">—</span>'}</td>
        <td>${u.home_used || u.approved ? progressHtml(u.home_used, u.home_quota_mb * 1048576, fmtBytes(u.home_used)) : '<span class="muted">—</span>'}</td>
        <td class="num">${u.ssh_sessions || '<span class="muted">0</span>'}</td>
        <td class="nowrap muted" title="${fmtTime(u.last_login_at)}">${fmtAgo(u.last_login_at)}</td>
        <td class="muted">${esc(u.note || '')}</td>
        <td class="num">${actionMenu(u.username, u, tx('작업')).replace('class="btn "', 'class="btn btn-sm"')}</td>
      </tr>`).join('') : `<tr><td colspan="13"><div class="table-empty">${tx('<strong>일치하는 인스턴스가 없습니다</strong>필터나 검색어를 변경하세요.')}</div></td></tr>`}</tbody>`;
    $('#selAll').onchange = (e) => { rows.forEach((u) => e.target.checked ? selected.add(u.username) : selected.delete(u.username)); renderTable(d); };
    // Select every visible row between the anchor and `name` (inclusive).
    const selectRange = (name) => {
      const names = $$('#tbl tbody tr[data-user]').map((tr) => tr.dataset.user);   // on-screen order (columns can be re-sorted)
      const a = names.indexOf(selAnchor), b = names.indexOf(name);
      if (a < 0 || b < 0) selected.add(name);
      else names.slice(Math.min(a, b), Math.max(a, b) + 1).forEach((n) => selected.add(n));
      selAnchor = name;
      renderTable(d);
    };
    $$('[data-sel]').forEach((c) => (c.onclick = (e) => {
      const n = c.dataset.sel;
      if (e.shiftKey && selAnchor) return selectRange(n);
      c.checked ? selected.add(n) : selected.delete(n);
      selAnchor = n;
      renderTable(d);
    }));
    // Middle (wheel) click on a row: range-select from the last clicked row (no autoscroll, no new tab).
    const tbl = $('#tbl');
    tbl.onmousedown = (e) => { if (e.button === 1 && e.target.closest('tr[data-user]')) e.preventDefault(); };
    tbl.onauxclick = (e) => {
      const tr = e.button === 1 && e.target.closest('tr[data-user]');
      if (!tr) return;
      e.preventDefault();
      selectRange(tr.dataset.user);
    };
  };
  let current = data;
  renderTiles(data); renderTable(data);
  $('#q').oninput = (e) => { listQuery = e.target.value; renderTable(current); };
  $$('#filter button').forEach((b) => (b.onclick = () => { listFilter = b.dataset.f; $$('#filter button').forEach((x) => x.classList.toggle('active', x === b)); renderTable(current); }));
  $('#refresh').onclick = () => navigate(location.pathname, false);
  $('#distMemBtn').onclick = () => distributeMemory(current, [...selected]);
  $('#approveRequested')?.addEventListener('click', () => runAction('approve', data.users.filter((u) => !u.approved && u.requested_at).map((u) => u.username), () => navigate(location.pathname, false)));
  const refresh = async () => { const d = await api('GET', '/api/admin/overview'); if (!alive()) return; current = d; renderTiles(d); renderTable(d); };
  poll(refresh, 10000);
}

/* =====================================================================
   Reverse proxies
   ===================================================================== */
const PROXY_STATE = { open: ['ok', tx('응답 중')], idle: ['warn', tx('앱 대기 없음')], stopped: ['off', tx('인스턴스 중지됨')] };
let proxyFilter = 'open';
let proxyQuery = '';

async function pageProxies(_, alive) {
  let data = await api('GET', '/api/admin/proxies');
  if (!alive()) return;
  app.innerHTML = `${crumbs(tx('관리 콘솔'), tx('리버스 프록시'))}
    ${pageHeader(tx('리버스 프록시'), tx('승인된 계정의 공개 URL 과 현재 응답 상태입니다. 주소 추가·변경은 인스턴스의 배포 탭에서 합니다. QR 버튼을 누르면 발표·접속용으로 크게 띄웁니다.'),
      `${tx('<a class="btn" href="/releases" target="_blank" rel="noopener">릴리즈 사이트 {0}</a>', ICONS.external.replace('<svg', '<svg style="width:12px;height:12px;vertical-align:-1px"'))}<button class="btn" type="button" data-qr="${esc(location.origin + '/releases')}" data-qr-title="${tx('실습 배포 목록')}" data-qr-sub="${tx('지금 배포 중인 학생 사이트 모음')}">${tx('릴리즈 사이트 QR')}</button>`)}
    <div class="stack">
      <div class="grid grid-4" id="prTiles"></div>
      <div class="container">
        <div class="container-header"><div><h2>${tx('공개 URL <span class="counter" id="prCnt"></span>')}</h2><div class="sub">${tx('15초마다 자동 갱신')}</div></div>
          <div class="actions"><button class="btn btn-icon" id="prRefresh" title="${tx('새로고침')}">${ICONS.refresh}</button></div></div>
        <div class="table-tools">
          <div class="search grow">${ICONS.search}<input class="input" id="prQ" placeholder="${tx('사용자 이름, URL, 포트, 설명, 메모로 검색')}" value="${esc(proxyQuery)}"></div>
          <div class="segmented" id="prFilter">${[['open', tx('응답 중')], ['idle', tx('앱 대기 없음')], ['stopped', tx('중지됨')], ['all', tx('전체')]].map(([k, l]) => `<button data-f="${k}" class="${proxyFilter === k ? 'active' : ''}">${l}</button>`).join('')}</div>
        </div>
        <div class="table-wrap"><table class="table"><thead><tr><th>${tx('사용자')}</th><th>${tx('이름')}</th><th>${tx('설명')}</th><th>${tx('공개 URL')}</th><th class="num">${tx('대상 포트')}</th><th>${tx('경로 전달')}</th><th>${tx('상태')}</th><th class="num" title="${tx('최근 24시간 요청 수')}">${tx('요청 (24시간)')}</th></tr></thead><tbody id="prBody"></tbody></table></div>
      </div>
    </div>`;
  const draw = () => {
    const count = (st) => data.rows.filter((r) => r.state === st).length;
    $('#prTiles').innerHTML = [
      metric(tx('응답 중'), `${tx('{0}<small>개</small>', count('open'))}`, tx('지금 접속할 수 있는 URL')),
      metric(tx('앱 대기 없음'), `${tx('{0}<small>개</small>', count('idle'))}`, tx('인스턴스는 켜졌지만 앱이 꺼져 있음')),
      metric(tx('인스턴스 중지됨'), `${tx('{0}<small>개</small>', count('stopped'))}`),
      metric(tx('전체 URL'), `${tx('{0}<small>개</small>', data.rows.length)}`),
    ].join('');
    const q = proxyQuery.toLowerCase();
    const rows = data.rows.filter((r) => (proxyFilter === 'all' || r.state === proxyFilter)
      && (!q || `${r.username} ${r.url} ${r.port} ${r.note || ''} ${r.description || ''}`.toLowerCase().includes(q)));
    $('#prCnt').textContent = `(${rows.length})`;
    $('#prBody').innerHTML = rows.length ? rows.map((r) => `<tr>
      <td><a href="/admin/instances/${r.username}"><strong>${r.username}</strong></a>${r.note ? `<div class="text-sm muted">${esc(r.note)}</div>` : ''}</td>
      <td>${r.is_default ? tx('<span class="badge">기본</span>') : esc(r.slug)}</td>
      <td><div class="desc-cell" title="${esc(r.description || '')}">${r.description ? esc(r.description) : '<span class="muted">—</span>'}</div></td>
      <td><a href="${esc(r.url)}" target="_blank" rel="noopener" class="nowrap">${esc(r.url)} ${ICONS.external.replace('<svg', '<svg style="width:12px;height:12px;vertical-align:-1px"')}</a>${copyBtn(r.url)}${RWSQR.button(r.url, r.username + (r.is_default ? '' : ` · ${r.slug}`), r.description || '')}</td>
      <td class="num mono">${r.port}</td>
      <td class="nowrap">${r.strip_prefix ? tx('prefix 제거') : tx('prefix 유지')}</td>
      <td class="nowrap">${statusHtml(...PROXY_STATE[r.state])}</td>
      <td class="num">${r.requests_24h ? r.requests_24h.toLocaleString() : '<span class="muted">0</span>'}</td>
    </tr>`).join('') : `<tr><td colspan="8"><div class="table-empty">${tx('<strong>일치하는 URL 이 없습니다</strong>필터나 검색어를 변경하세요.')}</div></td></tr>`;
  };
  const refresh = async () => { const d = await api('GET', '/api/admin/proxies'); if (!alive()) return; data = d; draw(); };
  draw();
  $('#prQ').oninput = (e) => { proxyQuery = e.target.value; draw(); };
  $$('#prFilter button').forEach((b) => (b.onclick = () => { proxyFilter = b.dataset.f; $$('#prFilter button').forEach((x) => x.classList.toggle('active', x === b)); draw(); }));
  $('#prRefresh').onclick = () => refresh().catch((e) => flash('error', e.message));
  poll(refresh, 15000);
}

/* =====================================================================
   Instance detail
   ===================================================================== */
let detailTab = 'details';
let detailRange = '1h';

async function pageInstance(name, alive) {
  const i = await api('GET', `/api/admin/users/${name}`);
  if (!alive()) return;
  const running = i.container.status === 'running';
  const u = { status: i.container.status, approved: i.approved, disabled: i.disabled };
  app.innerHTML = `${crumbs(tx('관리 콘솔'), { label: tx('인스턴스'), href: '/admin' }, name)}
    ${pageHeader(esc(name), i.note ? esc(i.note) : tx('학생 실습 인스턴스'),
      `<button class="btn btn-icon" id="refresh" title="${tx('새로고침')}">${ICONS.refresh}</button>
       ${i.disabled ? `<button class="btn btn-primary" data-act="enable" data-users="${name}">${tx('계정 활성화')}</button>` :
         !i.approved ? `<button class="btn btn-primary" data-act="approve" data-users="${name}">${tx('승인')}</button>` :
         running ? `<button class="btn" data-act="restart" data-users="${name}">${tx('재시작')}</button><button class="btn" data-act="stop" data-users="${name}">${tx('중지')}</button>` :
         `<button class="btn btn-primary" data-act="start" data-users="${name}">${tx('시작')}</button>`}
       ${actionMenu(name, u, tx('작업'))}`,
      `${containerStatus(i.container.status, i.busy)}${approvalBadge(i)}`)}
    <div class="tabs" id="tabs">${[['details', tx('세부 정보')], ['monitoring', tx('모니터링')], ['deploy', tx('배포')], ['logs', tx('로그')], ['config', tx('리소스 설정')]].map(([k, l]) => `<button data-tab="${k}" class="${detailTab === k ? 'active' : ''}">${l}</button>`).join('')}</div>
    <div id="tab"></div>`;
  $('#refresh').onclick = () => navigate(location.pathname, false);
  $$('#tabs button').forEach((b) => (b.onclick = () => { detailTab = b.dataset.tab; $$('#tabs button').forEach((x) => x.classList.toggle('active', x === b)); clearInterval(timer); renderTab(); }));
  const renderTab = () => ({ details: tabDetails, monitoring: tabMonitoring, deploy: tabDeploy, logs: tabLogs, config: tabConfig }[detailTab])(i, alive);
  renderTab();
}

function tabDetails(i) {
  const running = i.container.status === 'running';
  $('#tab').innerHTML = `<div class="stack">
    <div class="grid grid-4">
      ${metric(tx('CPU 사용률'), running ? `${i.usage.cpu.toFixed(1)}<small>% / ${i.resources.cpus} vCPU</small>` : '—')}
      ${metric(tx('메모리'), running ? valUnit(fmtBytes(i.usage.mem)) : '—', '', running ? progressHtml(i.usage.mem, i.resources.mem_mb * 1048576, `${tx('한도')} ${fmtBytes(i.resources.mem_mb * 1048576, 0)}`) : '')}
      ${metric(tx('홈 디스크'), valUnit(fmtBytes(i.usage.home_used)), '', progressHtml(i.usage.home_used, i.resources.home_quota_mb * 1048576, `${tx('한도')} ${fmtBytes(i.resources.home_quota_mb * 1048576, 0)}`))}
      ${metric(tx('네트워크'), running ? `${valUnit(fmtRate(i.usage.rx_bps + i.usage.tx_bps))}` : '—', running ? `↓ ${fmtRate(i.usage.rx_bps)} · ↑ ${fmtRate(i.usage.tx_bps)}` : '')}
    </div>
    <div class="container"><div class="container-header"><h2>${tx('인스턴스 요약')}</h2></div><div class="container-body"><div class="kv-cols" style="--cols:3">
      <div class="kv-col">
        ${kv(tx('컨테이너 ID'), `<span class="mono">${esc(i.container.id || '—')}</span>`)}
        ${kv(tx('인스턴스 상태'), containerStatus(i.container.status, i.busy) + (i.container.oom_killed ? ' <span class="badge red">OOM</span>' : ''))}
        ${kv(tx('가동 시간'), running ? fmtDuration(i.container.started_at) : '—')}
        ${kv(tx('이미지'), `${imageCell(i.image, i.container.image)}<div class="text-sm muted">${esc(IMAGES[i.container.image || i.image] || i.container.image || i.image)}</div>`)}
      </div>
      <div class="kv-col">
        ${kv(tx('SSH 접속 명령어'), i.ssh.command ? `<span class="mono">${esc(i.ssh.command)}</span>${copyBtn(i.ssh.command)}` : tx('<span class="badge orange">외부 포트 미지정</span>'))}
        ${kv(tx('SSH 포트 (외부 → 내부)'), `<span class="mono">${i.ssh.port ?? '—'} → ${i.ssh.internal_port}</span>`)}
        ${kv(tx('SSH 비밀번호'), `<span class="mono">${esc(i.ssh_password)}</span>${copyBtn(i.ssh_password)}`)}
        ${kv(tx('프라이빗 IP'), `<span class="mono">${esc(i.private_ip)}</span>`)}
        ${kv(tx('활성 SSH 세션'), String(i.usage.ssh || 0))}
      </div>
      <div class="kv-col">
        ${kv(tx('승인 요청'), fmtTime(i.requested_at))}
        ${kv(tx('승인 시각'), fmtTime(i.approved_at))}
        ${kv(tx('마지막 포털 로그인'), fmtTime(i.last_login_at))}
        ${kv(tx('마지막 SSH 접속'), fmtTime(i.last_ssh_at))}
      </div>
    </div></div></div>
    <div class="container"><div class="container-header"><h2>${tx('할당 리소스')}</h2></div><div class="container-body"><div class="kv" style="--cols:4">
      ${kv('vCPU', `${i.resources.cpus}`)}${kv(tx('메모리'), fmtBytes(i.resources.mem_mb * 1048576, 0))}
      ${kv(tx('홈 디렉터리'), fmtBytes(i.resources.home_quota_mb * 1048576, 0))}${kv(tx('시스템 영역'), fmtBytes(i.resources.rootfs_mb * 1048576, 0))}
    </div></div></div>
  </div>`;
}

async function tabMonitoring(i, alive) {
  $('#tab').innerHTML = `<div class="stack">
    <div class="actions" style="justify-content:flex-end"><div class="segmented" id="rng">${['1h', '6h', '24h', '7d'].map((r) => `<button data-r="${r}" class="${detailRange === r ? 'active' : ''}">${r}</button>`).join('')}</div></div>
    <div class="grid grid-2">
      ${chartCard(tx('CPU 사용률 (%)'), 'cCpu')}${chartCard(tx('메모리 사용량'), 'cMem')}
      ${chartCard(tx('네트워크'), 'cNet')}${chartCard(tx('SSH 세션 · 홈 디스크'), 'cSsh')}
    </div></div>`;
  $$('#rng button').forEach((b) => (b.onclick = () => { detailRange = b.dataset.r; tabMonitoring(i, alive); }));
  const draw = async () => {
    const d = await api('GET', `/api/admin/users/${i.username}/metrics?range=${detailRange}`);
    if (!alive() || !$('#cCpu')) return;
    const long = ['24h', '7d'].includes(detailRange);
    const L = d.points.map((p) => tsLabel(p.t, long));
    lineChart($('#cCpu'), { labels: L, datasets: [{ label: 'CPU', data: d.points.map((p) => p.cpu), fill: true }], yFmt: (v) => `${(+v).toFixed(0)}%` });
    lineChart($('#cMem'), { labels: L, datasets: [{ label: tx('사용'), data: d.points.map((p) => p.mem), fill: true }, { label: tx('한도'), data: d.points.map((p) => p.mem_limit), color: '#d13212', borderDash: [4, 4], borderWidth: 1 }], yFmt: (v) => fmtBytes(v, 0) });
    lineChart($('#cNet'), { labels: L, datasets: [{ label: tx('수신'), data: d.points.map((p) => p.rx_bps) }, { label: tx('송신'), data: d.points.map((p) => p.tx_bps) }], yFmt: (v) => fmtRate(v) });
    lineChart($('#cSsh'), { labels: L, datasets: [{ label: tx('SSH 세션'), data: d.points.map((p) => p.ssh), stepped: true, yAxisID: 'y' }, { label: tx('홈 사용량(MB)'), data: d.points.map((p) => p.home_used / 1048576), color: '#8456ce' }], yFmt: (v) => (+v).toFixed(0), integer: true });
  };
  await draw();
  poll(draw, 30000);
}

function chartCard(title, id, cls = '') {
  return `<div class="container"><div class="container-header"><h2 style="font-size:16px">${title}</h2></div><div class="container-body"><div class="chart-box ${cls}"><canvas id="${id}"></canvas></div></div></div>`;
}

function tabDeploy(i) {
  const running = i.container.status === 'running';
  const extras = i.proxies.filter((p) => !p.is_default).length;
  $('#tab').innerHTML = `<div class="container">
    <div class="container-header"><div><h2>${tx('배포 주소 <span class="counter">({0}/{1})</span>', i.proxies.length, i.max_extra_proxies + 1)}</h2><div class="sub">${tx('경로 기반 리버스 프록시 ·')} ${i.approved ? tx('활성') : tx('<strong>계정 미승인 — 비활성</strong>')}</div></div>
      <button class="btn btn-primary" id="addProxy" ${extras >= i.max_extra_proxies ? 'disabled' : ''}>${tx('{0}배포 주소 추가', ICONS.plus)}</button></div>
    <div class="table-wrap"><table class="table"><thead><tr><th>${tx('이름 · 설명')}</th><th>${tx('공개 URL')}</th><th>${tx('업스트림')}</th><th>${tx('경로 전달')}</th><th>${tx('상태')}</th><th>${tx('생성')}</th><th class="num">${tx('작업')}</th></tr></thead><tbody>
    ${i.proxies.map((p) => `<tr><td><strong>${p.is_default ? tx('기본') : esc(p.slug)}</strong><div class="text-sm desc-cell ${p.description ? '' : 'muted'}" title="${esc(p.description || '')}">${p.description ? esc(p.description) : tx('설명 없음')}</div></td>
      <td><a href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.path)}</a>${copyBtn(p.url)}${RWSQR.button(p.url, i.username + (p.is_default ? '' : ` · ${p.slug}`), p.description || '')}</td>
      <td class="mono">${esc(i.private_ip)}:${p.port}</td>
      <td><div class="segmented seg-sm"><button data-amode="${p.id}" data-strip="1" class="${p.strip_prefix ? 'active' : ''}">${tx('제거')}</button><button data-amode="${p.id}" data-strip="0" class="${p.strip_prefix ? '' : 'active'}">${tx('유지')}</button></div></td>
      <td>${!running ? statusHtml('off', tx('인스턴스 중지')) : p.listening ? statusHtml('ok', tx('응답 중')) : statusHtml('warn', tx('앱 대기 없음'))}</td>
      <td class="muted nowrap">${fmtTime(p.created_at)}</td>
      <td class="num nowrap"><button class="btn btn-sm" data-pdesc="${p.id}" data-value="${esc(p.description || '')}">${tx('설명')}</button> <button class="btn btn-sm" data-pedit="${p.id}" data-port="${p.port}">${tx('포트 변경')}</button> ${p.is_default ? '' : `<button class="btn btn-sm btn-danger" data-pdel="${p.id}">${tx('삭제')}</button>`}</td></tr>`).join('')}
    </tbody></table></div></div>`;
  const reload = () => navigate(location.pathname, false);
  $('#addProxy').onclick = () => modal({
    title: tx('배포 주소 추가'), confirmText: tx('추가'),
    body: `<div class="field"><label>${tx('이름')}</label><input class="input" id="pSlug" placeholder="api">${tx('<span class="hint">주소: /{0}-이름/</span>', i.username)}</div><div class="field"><label>${tx('대상 포트')}</label><input class="input" id="pPort" type="number" placeholder="8000"></div><div class="field"><label>${tx('설명 <span class="muted">(선택)</span>')}</label><input class="input" id="pDesc" maxlength="100" placeholder="${tx('예: 할 일 관리 앱')}"></div>`,
    onConfirm: async () => { await api('POST', `/api/admin/users/${i.username}/proxies`, { slug: $('#pSlug').value, port: +$('#pPort').value, description: $('#pDesc').value }); flash('success', tx('추가했습니다.')); reload(); },
  });
  $$('[data-pdesc]').forEach((b) => (b.onclick = () => modal({
    title: tx('배포 설명'), confirmText: tx('저장'),
    body: `<div class="field"><label>${tx('설명')}</label><input class="input" id="dDesc" maxlength="100" value="${esc(b.dataset.value)}">${tx('<span class="hint">공개 배포 목록·학생 포털에 표시됩니다 (100자 이하). 비우면 지워집니다.</span>')}</div>`,
    onConfirm: async () => { await api('PATCH', `/api/admin/users/${i.username}/proxies/${b.dataset.pdesc}`, { description: $('#dDesc').value }); flash('success', tx('설명을 저장했습니다.')); reload(); },
  })));
  $$('[data-pedit]').forEach((b) => (b.onclick = () => modal({
    title: tx('대상 포트 변경'), confirmText: tx('저장'),
    body: `<div class="field"><label>${tx('대상 포트')}</label><input class="input" id="ePort" type="number" value="${b.dataset.port}"></div>`,
    onConfirm: async () => { await api('PATCH', `/api/admin/users/${i.username}/proxies/${b.dataset.pedit}`, { port: +$('#ePort').value }); flash('success', tx('변경했습니다.')); reload(); },
  })));
  $$('[data-amode]').forEach((b) => (b.onclick = async () => {
    if (b.classList.contains('active')) return;
    try { await api('PATCH', `/api/admin/users/${i.username}/proxies/${b.dataset.amode}`, { strip_prefix: b.dataset.strip === '1' }); flash('success', tx('경로 전달 방식을 바꿨습니다.')); }
    catch (err) { flash('error', err.message); }
    reload();
  }));
  $$('[data-pdel]').forEach((b) => (b.onclick = () => modal({
    title: tx('배포 주소 삭제'), danger: true, confirmText: tx('삭제'), body: tx('<p>이 배포 주소를 삭제합니다.</p>'),
    onConfirm: async () => { await api('DELETE', `/api/admin/users/${i.username}/proxies/${b.dataset.pdel}`); flash('success', tx('삭제했습니다.')); reload(); },
  })));
}

async function tabLogs(i, alive) {
  $('#tab').innerHTML = `<div class="stack">
    <div class="container"><div class="container-header"><div><h2>${tx('최근 활동')}</h2><div class="sub">${tx('포털 로그인, SSH 접속, 관리 작업 기록')}</div></div><a class="btn" href="/admin/events?username=${i.username}">${tx('전체 이벤트 보기</a>')}</div>
      <div class="table-wrap" id="ev"><div class="loading"><span class="spinner"></span></div></div></div>
    <div class="container"><div class="container-header"><div><h2>${tx('컨테이너 로그')}</h2><div class="sub">${tx('sshd 출력 (최근 300줄)')}</div></div><button class="btn btn-icon" id="relog" title="${tx('새로고침')}">${ICONS.refresh}</button></div>
      <pre class="logs" id="logs">${tx('불러오는 중…')}</pre></div></div>`;
  const loadLogs = async () => {
    const r = await api('GET', `/api/admin/users/${i.username}/logs?tail=300`);
    if (!alive() || !$('#logs')) return;
    $('#logs').textContent = r.logs || tx('(로그 없음)');
    $('#logs').scrollTop = 1e9;
  };
  $('#relog').onclick = loadLogs;
  const [ev] = await Promise.all([api('GET', `/api/admin/events?username=${i.username}&limit=30`), loadLogs()]);
  if (alive() && $('#ev')) $('#ev').innerHTML = eventsTable(ev.events, false);
}

function tabConfig(i) {
  $('#tab').innerHTML = `<div class="container" style="max-width:760px">
    <div class="container-header"><div><h2>${tx('리소스 설정')}</h2><div class="sub">${tx('메모리·vCPU·홈 용량은 즉시 적용됩니다.')}</div></div></div>
    <div class="container-body"><form id="cfg">
      <div class="form-row">
        <div class="field"><label>${tx('외부 SSH 포트 (게이트웨이)')}</label><input class="input" name="ssh_public_port" type="number" value="${i.ssh.port ?? ''}" placeholder="${tx('예: 38821')}">${tx('<span class="hint">학생에게 안내되는 포트 · 즉시 반영</span>')}</div>
        <div class="field"><label>${tx('내부 SSH 포트 (이 서버)')}</label><input class="input" name="ssh_port" type="number" value="${i.ssh.internal_port}">${tx('<span class="hint">게이트웨이가 전달하는 포트 · 변경 시 컨테이너 재생성</span>')}</div>
      </div>
      <div class="form-row mt-4">
        <div class="field"><label>${tx('메모')}</label><input class="input" name="note" value="${esc(i.note || '')}" maxlength="200" placeholder="${tx('예: 3반 홍길동')}"></div>
        <div class="field"><label>${tx('워크스페이스 이미지')}</label><select class="input" name="image">${imageOptions(i.image)}</select>${tx('<span class="hint">변경 시 재생성</span>')}</div>
      </div>
      <div class="form-row" style="--cols:4">
        <div class="field"><label>vCPU</label><input class="input" name="cpus" type="number" step="0.25" min="0.25" max="4" value="${i.resources.cpus}"></div>
        <div class="field"><label>${tx('메모리 (MB)')}</label><input class="input" name="mem_mb" type="number" step="64" min="128" max="${i.mem_budget.max_mb}" value="${i.resources.mem_mb}"><span class="hint" id="memHint"></span></div>
        <div class="field"><label>${tx('홈 용량 (MB)')}</label><input class="input" name="home_quota_mb" type="number" step="128" min="128" value="${i.resources.home_quota_mb}"></div>
        <div class="field"><label>${tx('시스템 영역 (MB)')}</label><input class="input" name="rootfs_mb" type="number" step="128" min="256" value="${i.resources.rootfs_mb}">${tx('<span class="hint">변경 시 재생성</span>')}</div>
      </div>
      <div class="alert warning mt-5">${ICONS.alert}<div class="alert-body">${tx('SSH 포트·시스템 영역·이미지를 바꾸면 컨테이너가 다시 만들어져 <strong>apt 로 설치한 패키지 등 홈 밖의 변경 사항은 사라집니다.</strong> 외부 포트 변경은 재생성 없이 반영됩니다. 홈 디렉터리 파일은 유지됩니다.')}</div></div>
      <div class="form-actions"><button class="btn btn-link" type="reset">${tx('되돌리기')}</button><button class="btn btn-primary" type="submit">${tx('변경 사항 저장')}</button></div>
    </form></div></div>`;
  const b = i.mem_budget;
  const memHint = () => {
    const v = +$('#cfg [name=mem_mb]').value || 0;
    const total = b.allocated_mb - (i.disabled ? 0 : i.resources.mem_mb) + (i.disabled ? 0 : v);
    const over = total - b.capacity_mb;
    $('#memHint').innerHTML = over > 0
      ? `${tx('<span style="color:var(--error)">전체 할당 {0}MB · 수용량 {1}MB 초과 ({2}MB)</span>', total, b.capacity_mb, over)}`
      : `${tx('전체 할당 {0} / {1}MB · 균등 기준 {2}MB', total, b.capacity_mb, b.fair_mb)}`;
  };
  memHint();
  $('#cfg [name=mem_mb]').oninput = memHint;
  $('#cfg').onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const body = { ssh_port: +f.get('ssh_port'), ssh_public_port: +f.get('ssh_public_port') || null, note: f.get('note'), cpus: +f.get('cpus'), mem_mb: +f.get('mem_mb'), home_quota_mb: +f.get('home_quota_mb'), rootfs_mb: +f.get('rootfs_mb'), image: f.get('image') };
    const btn = e.submitter; btn.disabled = true; btn.innerHTML = tx('<span class="spinner"></span>저장 중');
    try {
      const r = await api('PATCH', `/api/admin/users/${i.username}`, body);
      flash('success', r.recreated ? tx('저장하고 컨테이너를 재생성했습니다.') : tx('저장했습니다.'));
      if (r.warning) flash('error', r.warning, 10000);
      navigate(location.pathname, false);
    } catch (err) { flash('error', err.message, 8000); btn.disabled = false; btn.textContent = tx('변경 사항 저장'); }
  };
}

/* =====================================================================
   Server monitoring
   ===================================================================== */
let monRange = '1h';

async function pageMonitoring(_, alive) {
  app.innerHTML = `${crumbs(tx('관리 콘솔'), tx('서버 모니터링'))}
    ${pageHeader(tx('서버 모니터링'), tx('실습 호스트와 전체 컨테이너의 리소스 사용 현황입니다. 30초 간격으로 수집됩니다.'),
      `<div class="segmented" id="rng">${Object.keys({ '1h': 1, '6h': 1, '24h': 1, '7d': 1, '30d': 1 }).map((r) => `<button data-r="${r}" class="${monRange === r ? 'active' : ''}">${r}</button>`).join('')}</div>
       <button class="btn btn-icon" id="refresh" title="${tx('새로고침')}">${ICONS.refresh}</button>`)}
    <div class="stack">
      <div class="grid grid-4" id="tiles1"></div>
      <div class="grid grid-4" id="tiles2"></div>
      <div class="grid grid-2">
        ${chartCard(tx('CPU 사용률 (%)'), 'mCpu')}${chartCard(tx('메모리 사용량'), 'mMem')}
        ${chartCard(tx('네트워크 처리량 (eth0)'), 'mNet')}${chartCard(tx('실행 중 컨테이너 · SSH 세션'), 'mCnt')}
      </div>
      <div class="container"><div class="container-header"><div><h2>${tx('컨테이너별 현재 사용량 <span class="counter" id="ccnt"></span>')}</h2><div class="sub">${tx('CPU 사용률은 1 vCPU = 100% 기준')}</div></div></div>
        <div class="table-wrap" id="ctable"></div></div>
      <div class="container"><div class="container-header"><h2>${tx('시스템 정보')}</h2></div><div class="container-body" id="sysinfo"></div></div>
    </div>`;
  $$('#rng button').forEach((b) => (b.onclick = () => { monRange = b.dataset.r; $$('#rng button').forEach((x) => x.classList.toggle('active', x === b)); drawHist(); }));
  $('#refresh').onclick = () => { drawCur(); drawHist(); };

  const drawCur = async () => {
    const c = await api('GET', '/api/admin/monitor/current');
    if (!alive() || !$('#tiles1')) return;
    const h = c.host;
    if (!h) { $('#tiles1').innerHTML = tx('<div class="text-muted">수집 대기 중…</div>'); return; }
    $('#tiles1').innerHTML = [
      metric(tx('CPU 사용률'), `${h.cpu.toFixed(1)}<small>% · ${c.system.cpus} vCPU</small>`, `load avg ${h.load1.toFixed(2)}`),
      metric(tx('메모리'), valUnit(fmtBytes(h.mem_used)), '', progressHtml(h.mem_used, h.mem_total)),
      metric(tx('루트 디스크 (/)'), valUnit(fmtBytes(h.disk_used)), '', progressHtml(h.disk_used, h.disk_total)),
      metric(tx('실습 데이터 볼륨 (XFS)'), valUnit(fmtBytes(h.data_used)), '', progressHtml(h.data_used, h.data_total)),
    ].join('');
    $('#tiles2').innerHTML = [
      metric(tx('네트워크 수신'), valUnit(fmtRate(h.rx_bps))),
      metric(tx('네트워크 송신'), valUnit(fmtRate(h.tx_bps))),
      metric(tx('실행 중 컨테이너'), `${tx('{0}<small>개</small>', h.running)}`),
      metric(tx('활성 SSH 세션'), `${h.ssh_total}`),
    ].join('');
    const list = Object.entries(c.containers).sort((a, b) => (b[1].cpu - a[1].cpu) || a[0].localeCompare(b[0]));
    $('#ccnt').textContent = `(${list.length})`;
    $('#ctable').innerHTML = list.length ? `<table class="table"><thead><tr><th>${tx('사용자')}</th><th>${tx('상태')}</th><th class="num">CPU</th><th>${tx('메모리')}</th><th>${tx('홈 디스크')}</th><th class="num">${tx('수신')}</th><th class="num">${tx('송신')}</th><th class="num">SSH</th></tr></thead><tbody>
      ${list.map(([n, x]) => `<tr><td><a href="/admin/instances/${n}"><strong>${n}</strong></a></td><td>${containerStatus(x.status)}</td>
        <td class="num">${x.status === 'running' ? fmtPct(x.cpu) : '—'}</td><td>${x.status === 'running' ? progressHtml(x.mem, x.mem_limit, fmtBytes(x.mem)) : '—'}</td>
        <td>${fmtBytes(x.home_used)}</td><td class="num">${x.status === 'running' ? fmtRate(x.rx_bps) : '—'}</td><td class="num">${x.status === 'running' ? fmtRate(x.tx_bps) : '—'}</td><td class="num">${x.ssh}</td></tr>`).join('')}
      </tbody></table>` : tx('<div class="table-empty"><strong>생성된 컨테이너가 없습니다</strong>인스턴스를 승인하면 여기에 표시됩니다.</div>');
    $('#sysinfo').innerHTML = `<div class="kv" style="--cols:4">
      ${kv(tx('호스트 이름'), `<span class="mono">${esc(c.system.hostname)}</span>`)}${kv(tx('운영체제'), esc(c.system.os))}
      ${kv(tx('커널'), `<span class="mono">${esc(c.system.kernel)}</span>`)}${kv(tx('부팅 시각'), fmtTime(c.system.boot_time))}
      ${Object.entries(c.system.image).map(([k, im]) => kv(IMAGES[k] || k, im.id ? `<span class="mono">${esc(im.name)}</span> · ${fmtBytes(im.size)} · ${fmtTime(im.created)}` : `${tx('<span class="badge orange">이미지 없음</span> <span class="mono">{0}</span>', esc(im.name))}`)).join('')}
      ${kv(tx('마지막 수집'), fmtTime(c.ts))}</div>`;
  };
  const drawHist = async () => {
    const d = await api('GET', `/api/admin/monitor/history?range=${monRange}`);
    if (!alive() || !$('#mCpu')) return;
    const long = ['24h', '7d', '30d'].includes(monRange);
    const L = d.points.map((p) => tsLabel(p.t, long));
    const memTotal = Math.max(...d.points.map((p) => p.mem_total || 0)) || undefined;
    lineChart($('#mCpu'), { labels: L, datasets: [{ label: 'CPU', data: d.points.map((p) => p.cpu), fill: true }], yFmt: (v) => `${(+v).toFixed(0)}%`, yMax: 100 });
    lineChart($('#mMem'), { labels: L, datasets: [{ label: tx('사용'), data: d.points.map((p) => p.mem_used), fill: true }], yFmt: (v) => fmtBytes(v, 0), yMax: memTotal });
    lineChart($('#mNet'), { labels: L, datasets: [{ label: tx('수신'), data: d.points.map((p) => p.rx_bps) }, { label: tx('송신'), data: d.points.map((p) => p.tx_bps) }], yFmt: (v) => fmtRate(v) });
    lineChart($('#mCnt'), { labels: L, datasets: [{ label: tx('실행 중 컨테이너'), data: d.points.map((p) => p.running), stepped: true }, { label: tx('SSH 세션'), data: d.points.map((p) => p.ssh_total), stepped: true }], yFmt: (v) => (+v).toFixed(0), integer: true });
  };
  await Promise.all([drawCur(), drawHist()]);
  poll(() => { drawCur(); drawHist(); }, 30000);
}

/* =====================================================================
   Events
   ===================================================================== */
const EVENT_LABELS = {
  'auth.login': [tx('포털 로그인'), 'info'], 'auth.login_failed': [tx('로그인 실패'), 'err'], 'auth.logout': [tx('로그아웃'), 'off'],
  'auth.access_request': [tx('승인 요청'), 'warn'], 'auth.password_change': [tx('비밀번호 변경'), 'info'],
  'ssh.login': [tx('SSH 접속'), 'ok'], 'ssh.logout': [tx('SSH 종료'), 'off'], 'ssh.failed': [tx('SSH 인증 실패'), 'err'], 'ssh.scan': [tx('외부 스캔 (봇)'), 'warn'],
  'container.start': [tx('컨테이너 시작'), 'ok'], 'container.die': [tx('컨테이너 종료'), 'off'], 'container.oom': [tx('메모리 초과(OOM)'), 'err'],
  'proxy.add': [tx('배포 추가'), 'info'], 'proxy.update': [tx('배포 포트 변경'), 'info'], 'proxy.delete': [tx('배포 삭제'), 'off'],
  'instance.start': [tx('학생 시작'), 'info'], 'instance.restart': [tx('학생 재시작'), 'info'],
  'system.start': [tx('콘솔 시작'), 'info'], 'system.release': [tx('버전 배포'), 'ok'], 'system.ssh_password_migration': [tx('SSH 비밀번호 분리 적용'), 'info'],
};
function eventLabel(t) {
  if (EVENT_LABELS[t]) return EVENT_LABELS[t];
  if (t.startsWith('admin.')) {
    const k = t.slice(6).replace('.failed', '');
    const names = { update: tx('설정 변경'), settings: tx('전역 설정'), export: tx('데이터 내보내기'), ports_assign: tx('내부 포트 일괄 지정'), ports_public: tx('외부 포트 매핑'), ports_check: tx('포트 점검'), set_password: tx('로그인 비밀번호 재설정'), default_password_change: tx('기본 비밀번호 변경'), apply_defaults: tx('기본값 적용'), security_toggle: tx('접속 차단 켜기/끄기'), security_unban: tx('차단 해제'), security_whitelist_add: tx('화이트리스트 추가'), security_whitelist_remove: tx('화이트리스트 제외'), security_blacklist_add: tx('블랙리스트 추가'), security_blacklist_remove: tx('블랙리스트 해제'),
      release_add: tx('버전 등록'), release_update: tx('버전 수정'), release_delete: tx('버전 삭제'), period_add: tx('기간 등록'), period_update: tx('기간 수정'), period_delete: tx('기간 삭제') };
    return [`${tx('관리: {0}{1}', ACTIONS[k]?.label || names[k] || k, t.endsWith('.failed') ? tx(' 실패') : '')}`, t.endsWith('.failed') ? 'err' : 'warn'];
  }
  return [t, 'off'];
}
function eventDetail(d) {
  if (!d) return '';
  return Object.entries(d).map(([k, v]) => `<span class="text-muted">${esc(k)}</span>=${esc(typeof v === 'object' ? JSON.stringify(v) : v)}`).join(' &nbsp;');
}
function eventsTable(events, withUser = true) {
  if (!events.length) return tx('<div class="table-empty"><strong>기록된 이벤트가 없습니다</strong></div>');
  return `<table class="table"><thead><tr><th>${tx('시각')}</th><th>${tx('유형')}</th>${withUser ? tx('<th>대상</th>') : ''}<th>${tx('수행자')}</th><th>IP</th><th>${tx('세부 정보')}</th></tr></thead><tbody>
    ${events.map((e) => { const [l, k] = eventLabel(e.type); return `<tr><td class="nowrap mono text-sm">${fmtTime(e.ts)}</td><td class="nowrap">${statusHtml(k, l)}</td>
      ${withUser ? `<td>${e.username && /^user\d\d$/.test(e.username) ? `<a href="/admin/instances/${e.username}">${e.username}</a>` : esc(e.username || '—')}</td>` : ''}
      <td>${esc(e.actor || '—')}</td><td class="mono text-sm muted">${esc(e.ip || '')}</td><td class="text-sm">${eventDetail(e.detail)}</td></tr>`; }).join('')}
  </tbody></table>`;
}

async function pageEvents(_, alive) {
  const params = new URLSearchParams(location.search);
  let type = params.get('type') || '', username = params.get('username') || '';
  let events = [];
  app.innerHTML = `${crumbs(tx('관리 콘솔'), tx('이벤트 로그'))}
    ${pageHeader(tx('이벤트 로그'), tx('로그인, SSH 접속, 컨테이너, 배포, 관리 작업이 모두 기록됩니다. 기록은 삭제되지 않습니다.'),
      `<button class="btn" id="csv">${tx('{0}CSV 내보내기', ICONS.download)}</button>`)}
    <div class="container">
      <div class="table-tools">
        <select class="input input-sm" id="type"><option value="">${tx('모든 유형')}</option><option value="auth.">${tx('인증 (포털)')}</option><option value="ssh.">SSH</option><option value="admin.">${tx('관리 작업')}</option><option value="container.">${tx('컨테이너')}</option><option value="proxy.">${tx('배포')}</option><option value="instance.">${tx('학생 작업')}</option><option value="system.">${tx('시스템')}</option></select>
        <select class="input input-sm" id="user"><option value="">${tx('모든 계정')}</option><option value="admin">admin</option>${Array.from({ length: 24 }, (_, i) => `user${String(i + 1).padStart(2, '0')}`).map((u) => `<option>${u}</option>`).join('')}</select>
        <span class="grow"></span><button class="btn btn-icon" id="refresh" title="${tx('새로고침')}">${ICONS.refresh}</button>
      </div>
      <div class="table-wrap" id="list"><div class="loading"><span class="spinner"></span></div></div>
      <div class="container-footer" style="text-align:center"><button class="btn" id="more" hidden>${tx('더 보기')}</button></div>
    </div>`;
  $('#type').value = type; $('#user').value = username;
  const load = async (append) => {
    const before = append && events.length ? `&before=${events[events.length - 1].id}` : '';
    const r = await api('GET', `/api/admin/events?type=${encodeURIComponent(type)}&username=${encodeURIComponent(username)}&limit=100${before}`);
    if (!alive()) return;
    events = append ? events.concat(r.events) : r.events;
    $('#list').innerHTML = eventsTable(events);
    $('#more').hidden = r.events.length < 100;
  };
  const sync = () => { const q = new URLSearchParams(); type && q.set('type', type); username && q.set('username', username); history.replaceState({}, '', `/admin/events${q.toString() ? '?' + q : ''}`); load(false); };
  $('#type').onchange = (e) => { type = e.target.value; sync(); };
  $('#user').onchange = (e) => { username = e.target.value; sync(); };
  $('#refresh').onclick = () => load(false);
  $('#more').onclick = () => load(true);
  $('#csv').onclick = () => download(`/api/admin/events.csv?type=${encodeURIComponent(type)}&username=${encodeURIComponent(username)}`, 'rws-events.csv').catch((e) => flash('error', e.message));
  await load(false);
}

/* =====================================================================
   Analytics (portfolio data)
   ===================================================================== */
let anaDays = 30;
async function pageAnalytics(_, alive) {
  const a = await api('GET', `/api/admin/analytics?days=${anaDays}`);
  if (!alive()) return;
  const t = a.totals;
  const maxHour = Math.max(1, ...a.by_hour);
  app.innerHTML = `${crumbs(tx('관리 콘솔'), tx('활동 분석'))}
    ${pageHeader(tx('활동 분석'), `${tx('실습 운영 데이터를 집계합니다{0}. 원본 데이터는 내보내기로 받을 수 있습니다.', t.since ? ` ${tx('· {0}부터 수집', fmtTime(t.since).slice(0, 10))}` : '')}`,
      `<div class="segmented" id="days">${[7, 30, 90].map((d) => `<button data-d="${d}" class="${anaDays === d ? 'active' : ''}">${tx('{0}일', d)}</button>`).join('')}</div>
       <button class="btn" id="csv">${tx('{0}이벤트 CSV', ICONS.download)}</button><button class="btn btn-primary" id="json">${tx('{0}전체 데이터 (JSON)', ICONS.download)}</button>`)}
    <div class="stack">
      <div class="grid grid-4">
        ${metric(tx('포털 로그인'), fmtNum(t.web_logins), `${tx('고유 학생 {0}명', t.web_users)}`)}
        ${metric(tx('SSH 접속'), fmtNum(t.ssh_logins), `${tx('고유 계정 {0}개 · 학생 인증 실패 {1}회 · 봇 스캔 {2}회', t.ssh_users, fmtNum(t.ssh_failed), fmtNum(t.ssh_scans))}`)}
        ${metric(tx('배포 요청 수'), fmtNum(t.proxy_requests), `${tx('전송량')} ${fmtBytes(t.proxy_bytes)}`)}
        ${metric(tx('최대 동시 실행'), `${tx('{0}<small>컨테이너</small>', t.peak_running)}`, `${tx('최대 동시 SSH {0}세션', t.peak_ssh)}`)}
      </div>
      <div class="grid grid-4">
        ${metric(tx('관리 작업'), fmtNum(t.admin_actions))}
        ${metric(tx('인스턴스 초기화'), fmtNum(t.resets))}
        ${metric(tx('메모리 초과(OOM)'), fmtNum(t.oom_kills))}
        ${metric(tx('데이터 보존'), tx('영구'), tx('원시 지표 14일 · 시간별 집계 영구'))}
      </div>
      <div class="grid grid-2">
        <div class="container"><div class="container-header"><h2 style="font-size:16px">${tx('일별 접속 (최근 {0}일)', anaDays)}</h2></div><div class="container-body"><div class="chart-box lg"><canvas id="aDaily"></canvas></div></div></div>
        <div class="container"><div class="container-header"><h2 style="font-size:16px">${tx('일별 배포 요청 수')}</h2></div><div class="container-body"><div class="chart-box lg"><canvas id="aProxy"></canvas></div></div></div>
      </div>
      <div class="container"><div class="container-header"><div><h2 style="font-size:16px">${tx('시간대별 접속 분포')}</h2><div class="sub">${tx('포털 로그인 + SSH 접속, {0} 기준', SERVER_TZ)}</div></div></div>
        <div class="container-body"><div class="heat">${a.by_hour.map((n, h) => `<div title="${tx('{0}시: {1}회', h, n)}" style="background:${n ? `rgba(0,115,187,${0.12 + 0.88 * n / maxHour})` : ''}"></div>`).join('')}</div>
        <div class="heat-axis">${a.by_hour.map((_, h) => `<span>${h % 3 === 0 ? h : ''}</span>`).join('')}</div></div></div>
      <div class="container"><div class="container-header"><h2>${tx('계정별 활동 <span class="counter">({0})</span>', a.per_user.length)}</h2></div>
        <div class="table-wrap"><table class="table"><thead><tr><th>${tx('사용자')}</th><th>${tx('승인')}</th><th class="num">${tx('포털 로그인')}</th><th class="num">${tx('SSH 접속')}</th><th class="num">${tx('배포 요청')}</th><th class="num">${tx('평균 CPU')}</th><th class="num">${tx('최대 메모리')}</th><th class="num">${tx('홈 사용량')}</th><th>${tx('마지막 SSH')}</th></tr></thead><tbody>
        ${a.per_user.map((u) => `<tr><td><a href="/admin/instances/${u.username}"><strong>${u.username}</strong></a></td><td>${u.approved ? tx('<span class="badge green">승인됨</span>') : tx('<span class="badge">미승인</span>')}</td>
          <td class="num">${fmtNum(u.web_logins)}</td><td class="num">${fmtNum(u.ssh_logins)}</td><td class="num">${fmtNum(u.proxy_requests)}</td>
          <td class="num">${fmtPct(u.avg_cpu)}</td><td class="num">${fmtBytes(u.peak_mem)}</td><td class="num">${fmtBytes(u.home_used)}</td><td class="muted nowrap">${fmtAgo(u.last_ssh_at)}</td></tr>`).join('')}
        </tbody></table></div></div>
    </div>`;
  const labels = a.daily.map((d) => new Date(d.day * 1000).toLocaleDateString(LOCALE, { timeZone: SERVER_TZ, month: 'numeric', day: 'numeric' }));
  barChart($('#aDaily'), { labels, datasets: [{ label: tx('포털 로그인'), data: a.daily.map((d) => d.web) }, { label: tx('SSH 접속'), data: a.daily.map((d) => d.ssh), color: '#ec7211' }] });
  barChart($('#aProxy'), { labels, datasets: [{ label: tx('요청 수'), data: a.daily.map((d) => d.proxy), color: '#1d8102' }] });
  $$('#days button').forEach((b) => (b.onclick = () => { anaDays = +b.dataset.d; navigate(location.pathname, false); }));
  $('#csv').onclick = () => download('/api/admin/events.csv', 'rws-events.csv').catch((e) => flash('error', e.message));
  $('#json').onclick = () => download('/api/admin/export', 'rws-export.json').catch((e) => flash('error', e.message));
}

/* =====================================================================
   Settings
   ===================================================================== */
async function pageSettings(_, alive) {
  const s = await api('GET', '/api/admin/settings');
  if (!alive()) return;
  app.innerHTML = `${crumbs(tx('관리 콘솔'), tx('설정'))}
    ${pageHeader(tx('설정'), tx('포털에 표시되는 접속 정보와 새 인스턴스의 기본 리소스를 설정합니다.'))}
    <div class="stack" style="max-width:880px">
      <form class="container" id="brandForm">
        <div class="container-header"><div><h2>${tx('사이트 이름 · 로고')}</h2><div class="sub">${tx('상단 바, 페이지 제목, 브라우저 탭 아이콘, 학생 AI 환경 설명에 쓰입니다. 바꾼 뒤 페이지를 새로고침하면 반영됩니다.')}</div></div></div>
        <div class="container-body">
          <div class="form-row">
            <div class="field"><label>${tx('사이트 이름')}</label><input class="input" name="brand_name" maxlength="20" value="${esc(s.brand_name)}">${tx('<span class="hint">기본값 {0} (RWS_BRAND)</span>', esc(s.brand_default))}</div>
            <div class="field"><label>${tx('로고')}</label>
              <div style="display:flex;align-items:center;gap:12px">
                <span class="brand-mark ${s.logo_url ? 'has-logo' : ''}" id="logoPrev" style="width:40px;height:40px;flex:none">${s.logo_url ? `<img src="${esc(s.logo_url)}" alt="">` : ICONS.logo}</span>
                <input type="file" id="logoFile" accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml,image/x-icon,.ico" hidden>
                <button class="btn" type="button" id="logoPick">${tx('이미지 선택…')}</button>
                <button class="btn btn-link" type="button" id="logoReset" ${s.logo_url ? '' : 'hidden'}>${tx('기본 로고로')}</button>
              </div>
              ${tx('<span class="hint">정사각형 PNG·SVG 권장, {0}KB 이하. 선택하면 바로 적용됩니다.</span>', s.logo_max_kb)}</div>
          </div>
          <div class="form-actions"><button class="btn btn-primary" type="submit">${tx('저장')}</button></div>
        </div>
      </form>

      <form class="container" id="langForm">
        <div class="container-header"><div><h2>${tx('언어')} · Language</h2><div class="sub">${tx('포털·관리 콘솔·학생 AI 환경 설명에 쓰이는 언어입니다. 모든 사용자에게 적용됩니다.')}</div></div></div>
        <div class="container-body">
          <div class="field" style="max-width:320px"><label>${tx('표시 언어')}</label><select class="input" name="lang">${Object.entries(s.langs).map(([k, v]) => `<option value="${k}" ${k === s.lang ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>${tx('<span class="hint">설치 기본값은 <code>RWS_LANG</code> (없으면 한국어)</span>')}</div>
          <div class="form-actions"><button class="btn btn-primary" type="submit">${tx('저장')}</button></div>
        </div>
      </form>

      <form class="container" id="general">
        <div class="container-header"><div><h2>${tx('접속 정보')}</h2><div class="sub">${tx('학생 포털에 표시되는 값입니다.')}</div></div></div>
        <div class="container-body">
          <div class="form-row">
            <div class="field"><label>${tx('SSH 접속 호스트')}</label><input class="input" name="ssh_host" value="${esc(s.ssh_host)}">${tx('<span class="hint">ssh user01@<b>호스트</b> -p 포트 형태로 안내됩니다</span>')}</div>
            <div class="field"><label>${tx('사이트 주소')}</label><input class="input" name="site_url" value="${esc(s.site_url)}">${tx('<span class="hint">배포 URL의 기준 주소</span>')}</div>
          </div>
          <div class="field mt-4"><label>${tx('학생 공지')}</label><textarea class="input" name="notice" placeholder="${tx('학생 대시보드 상단에 표시할 공지 (비워두면 표시 안 함)')}">${esc(s.notice)}</textarea></div>
          <div class="form-actions"><button class="btn btn-primary" type="submit">${tx('저장')}</button></div>
        </div>
      </form>

      <div class="alert">${ICONS.info}<div class="alert-body">${tx('SSH 포트 매핑과 포워딩 점검은 <a href="/admin/ports">SSH 포트</a> 메뉴에서 관리합니다.')}</div></div>

      <form class="container" id="memForm">
        <div class="container-header"><div><h2>${tx('호스트 메모리')}</h2><div class="sub">${tx('계정별 메모리 한도를 나눠 줄 전체 수용량의 기준입니다. 수용량 = 호스트 메모리 − 예약 메모리.')}</div></div></div>
        <div class="container-body">
          <div class="form-row" style="--cols:3">
            <div class="field"><label>${tx('호스트 메모리 (MB)')}</label><input class="input" name="host_mem_mb" type="number" step="1024" min="0" value="${s.host_mem_mb || 0}">${tx('<span class="hint">0이면 자동 (커널 인식 {0}MB). VM 메모리 벌룬 등으로 실제보다 작게 보일 때 직접 입력하세요.</span>', s.detected_host_mem_mb)}</div>
            <div class="field"><label>${tx('호스트 예약 메모리 (MB)')}</label><input class="input" name="host_reserve_mb" type="number" step="128" min="0" value="${s.host_reserve_mb}">${tx('<span class="hint">OS·Docker·nginx·콘솔용으로 남겨 둘 메모리</span>')}</div>
            <div class="field"><label>${tx('순간 허용량 (MB)')}</label><input class="input" name="mem_burst_mb" type="number" step="128" min="0" max="8192" value="${s.mem_burst_mb}">${tx('<span class="hint">계정 메모리 한도를 넘으면 이만큼까지 스왑을 써서 느려지기만 하고, 그것도 넘으면 종료됩니다. 0이면 한도에서 바로 종료. 저장하면 모든 인스턴스에 즉시 적용됩니다.</span>')}</div>
          </div>
          ${tx('<span class="hint" id="memCapHint">현재 수용량 {0}MB</span>', s.mem_capacity_mb)}
          <div class="form-actions"><button class="btn btn-primary" type="submit">${tx('저장')}</button></div>
        </div>
      </form>

      <form class="container" id="defaults">
        <div class="container-header"><div><h2>${tx('기본 리소스')}</h2><div class="sub">${tx('아직 컨테이너가 만들어지지 않은 계정에 적용할 기본값입니다.')}</div></div></div>
        <div class="container-body">
          <div class="field"><label>${tx('기본 이미지')}</label><select class="input" name="default_image">${imageOptions(s.default_image)}</select>${tx('<span class="hint">새로 만들어지는 컨테이너에 쓰입니다. 이미 있는 계정은 인스턴스 목록에서 선택 후 ‘이미지 변경’.</span>')}</div>
          <div class="form-row mt-4" style="--cols:5">
            <div class="field"><label>vCPU</label><input class="input" name="default_cpus" type="number" step="0.25" value="${s.default_cpus}"></div>
            <div class="field"><label>${tx('메모리 (MB)')}</label><input class="input" name="default_mem_mb" type="number" step="64" value="${s.default_mem_mb}">${tx('<span class="hint">전 계정 균등 기준 {0}MB</span>', s.fair_mem_mb)}</div>
            <div class="field"><label>${tx('홈 용량 (MB)')}</label><input class="input" name="default_home_quota_mb" type="number" step="128" value="${s.default_home_quota_mb}"></div>
            <div class="field"><label>${tx('시스템 영역 (MB)')}</label><input class="input" name="default_rootfs_mb" type="number" step="128" value="${s.default_rootfs_mb}"></div>
            <div class="field"><label>${tx('기본 배포 포트')}</label><input class="input" name="default_proxy_port" type="number" value="${s.default_proxy_port}"></div>
          </div>
          <div class="form-actions"><button class="btn" type="button" id="applyDefaults">${tx('미생성 계정에 적용')}</button><button class="btn btn-primary" type="submit">${tx('저장')}</button></div>
        </div>
      </form>
    </div>`;
  const save = async (e, map) => {
    e.preventDefault();
    const f = new FormData(e.target), body = {};
    for (const [k, v] of f) body[k] = map?.[k] ? map[k](v) : v;
    try { await api('PUT', '/api/admin/settings', body); flash('success', tx('저장했습니다.')); } catch (err) { flash('error', err.message); }
  };
  $('#general').onsubmit = (e) => save(e);
  $('#brandForm').onsubmit = (e) => save(e);
  $('#langForm').onsubmit = async (e) => {
    e.preventDefault();
    try { await api('PUT', '/api/admin/settings', { lang: new FormData(e.target).get('lang') }); location.reload(); }
    catch (err) { flash('error', err.message); }
  };
  $('#logoPick').onclick = () => $('#logoFile').click();
  $('#logoFile').onchange = async () => {
    const file = $('#logoFile').files[0];
    if (!file) return;
    try {
      if (file.size > s.logo_max_kb * 1024) throw new Error(`${tx('로고 파일은 {0}KB 이하여야 합니다.', s.logo_max_kb)}`);
      const res = await fetch('/api/admin/settings/logo', { method: 'POST', body: file, credentials: 'same-origin',
        headers: { 'X-CSRF-Token': CSRF, 'Content-Type': file.type || 'application/octet-stream' } });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.detail || `${tx('업로드 실패 ({0})', res.status)}`);
      $('#logoPrev').className = 'brand-mark has-logo';
      $('#logoPrev').innerHTML = `<img src="${esc(d.logo_url)}" alt="">`;
      $('#logoReset').hidden = false;
      flash('success', tx('로고를 바꿨습니다. 새로고침하면 상단 바와 탭 아이콘에 반영됩니다.'));
    } catch (err) { flash('error', err.message); }
    $('#logoFile').value = '';
  };
  $('#logoReset').onclick = async () => {
    try {
      await api('DELETE', '/api/admin/settings/logo');
      $('#logoPrev').className = 'brand-mark'; $('#logoPrev').innerHTML = ICONS.logo; $('#logoReset').hidden = true;
      flash('success', tx('기본 로고로 되돌렸습니다.'));
    } catch (err) { flash('error', err.message); }
  };
  const memHint = () => {
    const f = new FormData($('#memForm'));
    const host = Number(f.get('host_mem_mb')) || s.detected_host_mem_mb, cap = Math.max(0, host - Number(f.get('host_reserve_mb')));
    const warn = Number(f.get('host_mem_mb')) > s.detected_host_mem_mb
      ? ` ${tx('· <span style="color:var(--error)">커널 인식({0}MB)보다 큽니다. 호스트가 메모리를 돌려주지 않으면 OOM이 날 수 있습니다.</span>', s.detected_host_mem_mb)}` : '';
    $('#memCapHint').innerHTML = `${tx('수용량 {0}MB{1}', cap, warn)}`;
  };
  $('#memForm').oninput = memHint; memHint();
  $('#memForm').onsubmit = (e) => save(e, { host_mem_mb: Number, host_reserve_mb: Number, mem_burst_mb: Number });
  $('#defaults').onsubmit = (e) => save(e, { default_cpus: Number, default_mem_mb: Number, default_home_quota_mb: Number, default_rootfs_mb: Number, default_proxy_port: Number });
  $('#applyDefaults').onclick = async () => {
    try { const r = await api('POST', '/api/admin/settings/apply-defaults'); flash('success', `${tx('{0}개 계정에 기본값을 적용했습니다. (먼저 ‘저장’ 했는지 확인하세요)', r.updated)}`); } catch (err) { flash('error', err.message); }
  };
}

/* =====================================================================
   Workspace images
   ===================================================================== */
const IMG_SOURCE = { builtin: tx('기본 제공'), tag: tx('서버 이미지'), pull: tx('레지스트리'), upload: tx('업로드') };
const JOB_KIND = { tag: tx('서버 이미지 등록'), pull: tx('레지스트리에서 받기'), upload: tx('파일 업로드'), build: tx('기본 이미지 빌드'), deploy: tx('nginx · systemd 적용') };
async function pageImages(_, alive) {
  let data = await api('GET', '/api/admin/images');
  if (!alive()) return;
  app.innerHTML = `${crumbs(tx('관리 콘솔'), tx('워크스페이스 이미지'))}
    ${pageHeader(tx('워크스페이스 이미지'), tx('계정에 지정할 수 있는 Docker 이미지입니다. 추가한 이미지는 인스턴스 ‘이미지 변경’과 설정의 기본 이미지에서 고를 수 있습니다.'),
      `<button class="btn btn-primary" id="imgAdd">${tx('{0}이미지 추가', ICONS.plus)}</button>`)}
    <div class="stack">
      <div id="imgJobs"></div>
      <div class="container">
        <div class="container-header"><div><h2>${tx('등록된 이미지 <span class="counter" id="imgCnt"></span>')}</h2><div class="sub">${tx('사용 중이거나 기본 이미지로 지정된 이미지는 삭제할 수 없습니다.')}</div></div>
          <div class="actions"><button class="btn btn-icon" id="imgRefresh" title="${tx('새로고침')}">${ICONS.refresh}</button></div></div>
        <div class="table-wrap"><table class="table"><thead><tr><th>${tx('이름')}</th><th>${tx('Docker 이미지')}</th><th>${tx('AI 도구')}</th><th>${tx('추가 방식')}</th><th class="num">${tx('크기')}</th><th>${tx('검사')}</th><th class="num">${tx('사용 계정')}</th><th></th></tr></thead><tbody id="imgBody"></tbody></table></div>
      </div>
      <div class="alert">${ICONS.info}<div class="alert-body">${tx('<strong>이미지 조건</strong> — 포털이 컨테이너 안에서 계정을 만들고 SSH 를 관리하므로, 이미지는 <code>workspace/Dockerfile</code> 의 규칙을 따라야 합니다. 가장 쉬운 방법은 기본 이미지를 바탕으로 만드는 것입니다:')}
        <pre class="mono text-sm mt-2">FROM rws-workspace:basic
RUN apt-get update && apt-get install -y --no-install-recommends openjdk-17-jdk</pre>
        <details class="mt-2"><summary>${tx('<strong>직접 만드는 이미지의 필수 조건</strong> (자세한 내용: <code>docs/workspace-image.ko.md</code>)')}</summary>
        <ul style="margin:8px 0 0;padding-left:20px;display:flex;flex-direction:column;gap:4px">
          <li>${tx('<strong>아키텍처</strong>: 서버와 같아야 함 (맥에서 빌드 시 <code>--platform linux/amd64</code>).')}</li>
          <li>${tx('<strong>엔트리포인트</strong> (root 로, 시작할 때마다): <code>RWS_USER</code>·<code>RWS_UID</code> 로 계정 생성 (UID=GID, 홈 <code>/home/$RWS_USER</code>, bash, <code>sudo</code> 그룹) → 홈에 <code>/etc/skel</code> 복사 → <code>/etc/ssh/rws_keys/</code> 에 호스트 키 생성 → 마지막에 <code>exec /usr/sbin/sshd -D -e</code>.')}</li>
          <li>${tx('<strong>sshd_config</strong>: <code>Port 22</code>, <code>HostKey /etc/ssh/rws_keys/…</code>, <code>PasswordAuthentication yes</code>, <code>UsePAM yes</code>, PID 파일 <code>/run/sshd.pid</code>. 포털이 맨 앞에 <code>AllowUsers</code> 등을 넣고 <code>sshd -t</code> 후 다시 읽게 합니다.')}</li>
          <li>${tx('<strong>필수 프로그램</strong>: bash, sudo, chpasswd, tmux, python3, sed·mktemp·cmp·pgrep, openssh-server.')}</li>
          <li>${tx('<strong>금지</strong>: <code>USER</code> 를 root 외로 변경, <code>/home</code> 에 미리 파일 넣기 (학생 디스크가 덮음 → <code>/etc/skel</code> 사용).')}</li>
          <li>${tx('<strong>AI 도구</strong>: Codex CLI 가 든 이미지는 Codex, 아니면 Claude Code 로 지정 → 학생 시작 가이드가 바뀝니다.')}</li>
        </ul>
        <p class="text-sm text-muted mt-2">${tx('추가할 때 네트워크 없는 테스트 컨테이너로 위 조건과 SSH 보안 설정 적용을 실제로 검사하고, 통과한 이미지만 등록합니다.')}</p></details></div></div>
    </div>`;
  const draw = () => {
    $('#imgCnt').textContent = `(${data.images.length})`;
    $('#imgBody').innerHTML = data.images.map((im) => {
      const d = im.docker || {};
      const used = im.users.length;
      const check = im.builtin && im.check_ok == null ? '<span class="muted">—</span>'
        : im.check_ok ? `<span class="badge green" title="${esc(im.check_msg || '')} · ${fmtTime(im.checked_at)}">${tx('통과</span>')}`
        : `<span class="badge red" title="${esc(im.check_msg || '')}">${tx('실패</span>')}`;
      return `<tr>
        <td><strong>${esc(im.label)}</strong><div class="text-sm muted mono">${esc(im.key)}</div>${im.is_default ? tx('<span class="badge blue mt-2">새 계정 기본</span>') : ''}</td>
        <td class="mono text-sm">${esc(im.ref)}${d.id ? `<div class="muted">${esc(d.id)} · ${fmtTime(d.created)}</div>` : tx('<div><span class="badge orange">서버에 없음</span></div>')}</td>
        <td>${esc(data.tools[im.tool] || im.tool)}</td>
        <td>${esc(IMG_SOURCE[im.source] || im.source)}</td>
        <td class="num">${d.size ? fmtBytes(d.size) : '—'}</td>
        <td>${check}</td>
        <td class="num" title="${esc(im.users.join(', '))}">${used || '<span class="muted">0</span>'}</td>
        <td class="nowrap">${im.is_default ? '' : `<button class="btn btn-sm" data-default="${esc(im.key)}" ${d.id ? '' : tx('disabled title="서버에 없는 이미지는 기본으로 지정할 수 없습니다"')}>${tx('기본으로 지정')}</button> `}<button class="btn btn-sm" data-edit="${esc(im.key)}">${tx('편집')}</button> <button class="btn btn-sm" data-check="${esc(im.key)}">${tx('검사')}</button>${im.builtin ? '' : ` <button class="btn btn-sm btn-danger" data-del="${esc(im.key)}" ${used || im.is_default ? 'disabled' : ''}>${tx('삭제')}</button>`}</td>
      </tr>`;
    }).join('');
    const active = data.jobs.filter((j) => j.status === 'running' || (j.finished && Date.now() / 1000 - j.finished < 600));
    $('#imgJobs').innerHTML = active.length ? `<div class="container"><div class="container-header"><div><h2>${tx('진행 중인 작업')}</h2><div class="sub">${tx('5초마다 자동 갱신 · 끝난 작업은 10분 동안 표시')}</div></div></div>
      <div class="table-wrap"><table class="table"><thead><tr><th>${tx('이미지')}</th><th>${tx('작업')}</th><th>${tx('상태')}</th><th>${tx('내용')}</th><th>${tx('시작')}</th></tr></thead><tbody>
      ${active.map((j) => `<tr><td class="mono">${esc(j.key)}</td><td>${esc(JOB_KIND[j.kind] || j.kind)}</td>
        <td>${j.status === 'running' ? tx('<span class="badge blue"><span class="spinner"></span> 진행 중</span>') : j.status === 'done' ? tx('<span class="badge green">완료</span>') : tx('<span class="badge red">실패</span>')}</td>
        <td class="text-sm" style="max-width:520px;white-space:pre-wrap">${esc(j.message)}</td><td class="nowrap">${fmtTime(j.started)}</td></tr>`).join('')}
      </tbody></table></div></div>` : '';
    $$('[data-default]').forEach((b) => (b.onclick = async () => {
      const im = data.images.find((x) => x.key === b.dataset.default);
      const ok = await modal({ title: `${tx('기본 이미지 지정 —')} ${im.label}`, confirmText: tx('기본으로 지정'),
        body: `<p>${tx('<code>{0}</code> 를 새 계정의 기본 이미지로 지정합니다. 이미 만들어진 인스턴스는 바뀌지 않습니다. 기존 계정까지 바꾸려면 인스턴스 목록에서 계정을 선택하고 ‘이미지 변경’을 쓰세요.', esc(im.key))}</p>`,
        onConfirm: () => api('PUT', '/api/admin/settings', { default_image: im.key }) });
      if (ok) { flash('success', `${tx('{0}: 새 계정 기본 이미지로 지정했습니다.', im.label)}`); refresh(); }
    }));
    $$('[data-edit]').forEach((b) => (b.onclick = () => editImage(data.images.find((x) => x.key === b.dataset.edit))));
    $$('[data-check]').forEach((b) => (b.onclick = async () => {
      b.disabled = true; b.innerHTML = tx('<span class="spinner"></span>검사');
      try { const r = await api('POST', `/api/admin/images/${b.dataset.check}/check`); flash(r.ok ? 'success' : 'error', `${b.dataset.check}: ${r.message}`, r.ok ? 4000 : 10000); }
      catch (e) { flash('error', e.message, 8000); }
      refresh();
    }));
    $$('[data-del]').forEach((b) => (b.onclick = async () => {
      const im = data.images.find((x) => x.key === b.dataset.del);
      const ok = await modal({ title: `${tx('이미지 삭제 —')} ${im.label}`, danger: true, confirmText: tx('삭제'),
        body: `<p>${tx('목록에서 <code>{0}</code> 를 지웁니다.{1}', esc(im.key), im.ref.startsWith('rws-custom:') ? tx(' 포털이 받아 둔 Docker 이미지도 함께 삭제됩니다.') : tx(' 서버의 Docker 이미지 <code>') + esc(im.ref) + tx('</code> 는 남겨 둡니다.'))}</p>`,
        onConfirm: () => api('DELETE', `/api/admin/images/${im.key}`) });
      if (ok) { flash('success', tx('삭제했습니다.')); await loadImages(); refresh(); }
    }));
  };
  const editImage = (im) => modal({
    title: `${tx('이미지 편집 —')} ${im.key}`, confirmText: tx('저장'),
    body: `<div class="field"><label>${tx('표시 이름')}</label><input class="input" id="imLabel" maxlength="40" value="${esc(im.label)}"></div>
      <div class="field mt-4"><label>${tx('AI 도구')}</label><select class="input" id="imTool">${Object.entries(data.tools).map(([k, l]) => `<option value="${k}" ${k === im.tool ? 'selected' : ''}>${l}</option>`).join('')}</select>${tx('<span class="hint">학생 포털의 시작 가이드와 AI 환경 설명(AGENTS.md 등)이 이 도구 기준으로 표시됩니다.</span>')}</div>`,
    onConfirm: async () => {
      await api('PATCH', `/api/admin/images/${im.key}`, { label: $('#imLabel').value, tool: $('#imTool').value });
      flash('success', tx('저장했습니다.')); await loadImages(); refresh();
    },
  });
  const refresh = async () => { const d = await api('GET', '/api/admin/images'); if (!alive()) return; data = d; draw(); };
  draw();
  $('#imgRefresh').onclick = () => refresh().catch((e) => flash('error', e.message));
  $('#imgAdd').onclick = () => addImage(data, async () => { await refresh(); });
  poll(async () => {
    const wasRunning = data.jobs.some((j) => j.status === 'running');
    await refresh();
    if (wasRunning && !data.jobs.some((j) => j.status === 'running')) loadImages();
  }, 5000);
}

function addImage(data, after) {
  let src = 'tag';
  const hint = {
    tag: tx('이 서버에서 <code>sudo docker build -t 이름:태그 .</code> 로 만든 이미지의 이름을 입력합니다. 같은 이름으로 다시 빌드하면 이후 재생성되는 컨테이너부터 새 이미지가 쓰입니다.'),
    pull: tx('Docker Hub, ghcr.io 등 레지스트리 주소를 입력하면 서버가 직접 받아옵니다. 비공개 레지스트리는 서버에서 먼저 <code>sudo docker login</code> 을 해 두세요.'),
    upload: `${tx('<code>docker save 이름:태그 | gzip &gt; image.tar.gz</code> 로 만든 파일을 올립니다 (최대 {0}MB, 이미지 1개). 큰 파일은 서버 태그나 레지스트리 방식이 더 빠르고 안정적입니다.', data.upload_max_mb)}`,
  };
  const done = modal({
    title: tx('워크스페이스 이미지 추가'), confirmText: tx('추가'),
    body: `<div class="segmented" id="imSrc">${[['tag', tx('서버 이미지')], ['pull', tx('레지스트리')], ['upload', tx('파일 업로드')]].map(([k, l]) => `<button type="button" data-s="${k}" class="${k === src ? 'active' : ''}">${l}</button>`).join('')}</div>
      <p class="text-sm text-muted mt-2" id="imHint">${hint[src]}</p>
      <div class="form-row mt-4">
        <div class="field"><label>${tx('키')}</label><input class="input mono" id="imKey" placeholder="web-dev" maxlength="24" autocomplete="off">${tx('<span class="hint">영문 소문자·숫자·하이픈, 나중에 바꿀 수 없음</span>')}</div>
        <div class="field"><label>${tx('표시 이름')}</label><input class="input" id="imLabel" placeholder="${tx('웹 개발 (Java 포함)')}" maxlength="40"></div>
      </div>
      <div class="field mt-4"><label>${tx('AI 도구')}</label><select class="input" id="imTool">${Object.entries(data.tools).map(([k, l]) => `<option value="${k}" ${k === 'claude' ? 'selected' : ''}>${l}</option>`).join('')}</select>${tx('<span class="hint">학생 포털의 시작 가이드에 쓰입니다. Codex CLI 가 들어 있는 이미지면 Codex 를 고르세요.</span>')}</div>
      <div class="field mt-4" id="imRefF"><label id="imRefL">${tx('Docker 이미지 이름')}</label><input class="input mono" id="imRef" placeholder="my-workspace:latest" autocomplete="off"></div>
      <div class="field mt-4" id="imFileF" hidden><label>${tx('이미지 파일')}</label><input class="input" id="imFile" type="file" accept=".tar,.gz,.tgz,application/x-tar,application/gzip">
        <div class="progress mt-2" id="imProg" hidden><div class="progress-bar" style="width:0%"></div></div><span class="hint" id="imProgT"></span></div>`,
    onConfirm: async (bd) => {
      const key = $('#imKey', bd).value.trim(), label = $('#imLabel', bd).value.trim(), tool = $('#imTool', bd).value;
      if (src === 'upload') {
        const file = $('#imFile', bd).files[0];
        if (!file) throw new Error(tx('파일을 선택하세요.'));
        if (file.size > data.upload_max_mb * 1024 * 1024) throw new Error(`${tx('파일이 너무 큽니다 (최대 {0}MB).', data.upload_max_mb)}`);
        await uploadImage(file, { key, label, tool }, bd);
        flash('info', `${tx('{0}: 업로드 완료. 불러오기와 검사가 진행 중입니다.', key)}`);
      } else {
        await api('POST', '/api/admin/images', { source: src, key, label, tool, ref: $('#imRef', bd).value.trim() });
        flash('info', `${tx('{0}: {1} 작업을 시작했습니다. 검사가 끝나면 목록에 나타납니다.', key, src === 'pull' ? tx('받기') : tx('등록'))}`);
      }
      after && after();
    },
  });
  // modal() appends the dialog synchronously, so the source switcher can be wired now.
  const bd = $$('.modal-backdrop').pop();
  $$('#imSrc button', bd).forEach((b) => (b.onclick = () => {
    src = b.dataset.s;
    $$('#imSrc button', bd).forEach((x) => x.classList.toggle('active', x === b));
    $('#imHint', bd).innerHTML = hint[src];
    $('#imRefF', bd).hidden = src === 'upload';
    $('#imFileF', bd).hidden = src !== 'upload';
    $('#imRefL', bd).textContent = src === 'pull' ? tx('레지스트리 주소') : tx('Docker 이미지 이름');
    $('#imRef', bd).placeholder = src === 'pull' ? 'ghcr.io/org/workspace:1.0' : 'my-workspace:latest';
  }));
  return done;
}

function uploadImage(file, { key, label, tool }, bd) {
  return new Promise((resolve, reject) => {
    const qs = new URLSearchParams({ key, label, tool });
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/admin/images/upload?${qs}`);
    xhr.setRequestHeader('X-CSRF-Token', CSRF);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    const prog = $('#imProg', bd), bar = prog.firstElementChild, txt = $('#imProgT', bd);
    prog.hidden = false;
    xhr.upload.onprogress = (e) => {
      if (!e.lengthComputable) return;
      const pct = (e.loaded / e.total) * 100;
      bar.style.width = `${pct.toFixed(1)}%`;
      txt.textContent = `${fmtBytes(e.loaded)} / ${fmtBytes(e.total)} (${pct.toFixed(0)}%)`;
    };
    xhr.onload = () => {
      let d = {};
      try { d = JSON.parse(xhr.responseText); } catch (_) { /* nginx error page */ }
      if (xhr.status >= 200 && xhr.status < 300) resolve(d);
      else reject(new Error(d.detail || (xhr.status === 413 ? tx('파일이 서버 업로드 한도보다 큽니다 (nginx client_max_body_size).') : `${tx('업로드 실패 ({0})', xhr.status)}`)));
    };
    xhr.onerror = () => reject(new Error(tx('업로드 중 연결이 끊어졌습니다.')));
    xhr.send(file);
  });
}

/* =====================================================================
   First-run setup / health checklist
   ===================================================================== */
const SETUP_GROUPS = { server: tx('서버'), address: tx('주소 · HTTPS'), accounts: tx('계정 · 표시'), ssh: tx('SSH 포트') };
const SETUP_STATUS = { ok: ['ok', tx('정상')], warn: ['warn', tx('확인 필요')], fail: ['err', tx('조치 필요')], info: ['info', tx('참고')] };
async function pageSetup(_, alive) {
  let data = await api('GET', '/api/admin/setup');
  if (!alive()) return;
  app.innerHTML = `${crumbs(tx('관리 콘솔'), tx('초기 설정'))}
    ${pageHeader(tx('초기 설정'), tx('서버에 설치한 뒤 이 페이지에서 남은 설정을 끝내세요. 각 항목의 버튼으로 바로 고칠 수 있고, 서버에서 직접 해야 하는 일은 문서 위치를 안내합니다.'),
      `<button class="btn btn-icon" id="suRefresh" title="${tx('다시 점검')}">${ICONS.refresh}</button>`)}
    <div class="stack" style="max-width:1080px">
      <div class="grid grid-4" id="suTiles"></div>
      <div id="suJobs"></div>
      <form class="container" id="setupForm">
        <div class="container-header"><div><h2>${tx('기본 정보')}</h2><div class="sub">${tx('학생에게 안내되는 주소와 첫 로그인 비밀번호입니다. 각 칸을 바꾸고 저장하세요.')}</div></div></div>
        <div class="container-body">
          <div class="form-row">
            <div class="field"><label>${tx('사이트 주소')}</label><input class="input" name="site_url" placeholder="https://lab.example.com"><span class="hint" id="suUrlHint"></span></div>
            <div class="field"><label>${tx('SSH 접속 호스트')}</label><input class="input" name="ssh_host" placeholder="lab.example.com">${tx('<span class="hint">ssh user01@<b>호스트</b> -p 포트 로 안내됩니다. 보통 사이트 주소의 도메인과 같습니다.</span>')}</div>
          </div>
          <div class="form-row mt-4">
            <div class="field"><label>${tx('사이트 이름')}</label><input class="input" name="brand_name" maxlength="20">${tx('<span class="hint">로고는 <a href="/admin/settings">설정</a>에서 올립니다.</span>')}</div>
            <div class="field"><label>${tx('학생 기본 비밀번호')}</label><input class="input mono" name="default_password" autocomplete="off">${tx('<span class="hint">새 계정·‘비밀번호 초기화’에 쓰이고 첫 로그인 때 학생이 바꿉니다. 바꾸면 아직 기본값을 쓰는 계정도 새 값으로 옮겨집니다.</span>')}</div>
          </div>
          <div class="form-actions"><button class="btn btn-primary" type="submit">${tx('저장')}</button></div>
        </div>
      </form>
      <div id="suGroups" class="stack"></div>
      <div class="container"><div class="container-header"><div><h2>${tx('서버 설정값 (.env)')}</h2><div class="sub">${tx('이 값들은 서버의 <code>.env</code> 에서만 바꿀 수 있고, 바꾼 뒤 <code>sudo scripts/render-deploy.sh --install && sudo systemctl restart rws</code> 가 필요합니다. 자세한 내용: <code>docs/install.ko.md</code>')}</div></div></div>
        <div class="container-body"><div class="kv" style="--cols:4" id="suEnv"></div></div></div>
    </div>`;
  const f = $('#setupForm');
  const fill = () => { for (const [k, v] of Object.entries(data.form)) if (f.elements[k]) f.elements[k].value = v ?? ''; };
  const draw = () => {
    const c = data.checks;
    const n = (st) => c.filter((x) => x.status === st).length;
    $('#suTiles').innerHTML = [
      metric(tx('조치 필요'), `${tx('{0}<small>개</small>', n('fail'))}`, n('fail') ? tx('먼저 해결하세요') : tx('없음')),
      metric(tx('확인 필요'), `${tx('{0}<small>개</small>', n('warn'))}`),
      metric(tx('정상'), `${tx('{0}<small>개</small>', n('ok'))}`),
      metric(tx('지금 접속'), `<span style="display:block;font-size:18px;line-height:26px;overflow-wrap:anywhere">${esc(data.request.scheme)}://${esc(data.request.host)}</span>`),
    ].join('');
    $('#suUrlHint').innerHTML = `${tx('지금 접속한 주소: <code>{0}://{1}</code> <a href="#" id="suUseCur">이 주소 쓰기</a>', esc(data.request.scheme), esc(data.request.host))}`;
    $('#suUseCur').onclick = (e) => {
      e.preventDefault();
      f.elements.site_url.value = `${data.request.scheme}://${data.request.host}`;
      if (!f.elements.ssh_host.value || f.elements.ssh_host.value === 'localhost') f.elements.ssh_host.value = data.request.host.split(':')[0];
    };
    $('#suGroups').innerHTML = Object.entries(SETUP_GROUPS).map(([g, title]) => {
      const rows = c.filter((x) => x.group === g);
      return `<div class="container"><div class="container-header"><div><h2>${title}</h2></div></div>
        <div class="table-wrap"><table class="table"><tbody>${rows.map((x) => `<tr>
          <td style="width:200px"><strong>${esc(x.title)}</strong></td>
          <td class="nowrap" style="width:120px">${statusHtml(...SETUP_STATUS[x.status])}</td>
          <td class="text-sm">${esc(x.detail)}${x.doc ? ` ${tx('<span class="muted">· 문서 <code>{0}</code></span>', esc(x.doc))}` : ''}</td>
          <td class="nowrap" style="text-align:right">${x.fix ? `<button class="btn btn-sm ${x.fix.secondary ? '' : 'btn-primary'}" data-fix="${esc(x.fix.action)}">${esc(x.fix.label)}</button>` : ''}
            ${x.link ? (x.link.startsWith('#') ? `<a class="btn btn-sm btn-link" href="${x.link}" data-scroll>${tx('입력</a>')}` : `<a class="btn btn-sm btn-link" href="${x.link}">${tx('열기</a>')}`) : ''}</td>
        </tr>`).join('')}</tbody></table></div></div>`;
    }).join('');
    const active = data.jobs.filter((j) => j.status === 'running' || (j.finished && Date.now() / 1000 - j.finished < 900));
    $('#suJobs').innerHTML = active.length ? `<div class="container"><div class="container-header"><div><h2>${tx('진행 중인 작업')}</h2></div></div><div class="table-wrap"><table class="table"><tbody>
      ${active.map((j) => `<tr><td style="width:200px"><strong>${j.kind === 'build' ? tx('이미지 빌드') : tx('nginx · systemd 적용')}</strong></td>
        <td class="nowrap" style="width:120px">${j.status === 'running' ? statusHtml('busy', tx('진행 중')) : j.status === 'done' ? statusHtml('ok', tx('완료')) : statusHtml('err', tx('실패'))}</td>
        <td class="text-sm" style="white-space:pre-wrap">${esc(j.message)}</td><td class="nowrap">${fmtTime(j.started)}</td></tr>`).join('')}</tbody></table></div></div>` : '';
    $$('[data-scroll]').forEach((a) => (a.onclick = (e) => { e.preventDefault(); $('#setupForm').scrollIntoView({ behavior: 'smooth' }); }));
    $$('[data-fix]').forEach((b) => (b.onclick = async () => {
      const action = b.dataset.fix;
      if (action === 'build_images' && !(await modal({ title: tx('기본 이미지 빌드'), confirmText: tx('빌드 시작'),
        body: tx('<p><code>rws-workspace:basic</code> 과 <code>rws-workspace:codex</code> 를 이 서버에서 빌드합니다. 10분 정도 걸리고 그동안 서버가 바빠집니다. 이미 실행 중인 학생 컨테이너는 그대로이고, 다음에 다시 만들어질 때 새 이미지가 쓰입니다.</p>') }))) return;
      if (action === 'install_deploy' && !(await modal({ title: tx('nginx · systemd 설정 적용'), confirmText: tx('적용'),
        body: tx('<p>현재 <code>.env</code> 값으로 nginx 사이트 설정과 systemd 유닛을 다시 만들어 설치합니다. <code>nginx -t</code> 검사에 실패하면 이전 파일로 되돌리고, 통과하면 nginx 를 다시 읽습니다 (접속은 끊기지 않음). 포트를 바꿨다면 적용 후 제어 서버도 재시작해야 합니다.</p>') }))) return;
      b.disabled = true;
      try {
        const r = await api('POST', '/api/admin/setup/fix', { action });
        flash(r.job ? 'info' : 'success', r.job ? tx('작업을 시작했습니다. 진행 상황이 위에 표시됩니다.') : tx('적용했습니다.'));
      } catch (e) { flash('error', e.message, 8000); }
      refresh();
    }));
  };
  const e = data.env;
  $('#suEnv').innerHTML = [kv(tx('학생 계정 수'), `${tx('{0}개 <span class="muted">RWS_USER_COUNT</span>', e.user_count)}`), kv(tx('제어 서버 포트'), `${e.port} <span class="muted">RWS_PORT</span>`),
    kv(tx('데이터 볼륨'), `<span class="mono">${esc(e.data_mount)}</span>`), kv(tx('Secure 쿠키'), `${esc(e.cookie_mode)} <span class="muted">RWS_COOKIE_SECURE</span>`)].join('');
  const refresh = async () => { const d = await api('GET', '/api/admin/setup'); if (!alive()) return; data = d; draw(); };
  fill(); draw();
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const v = Object.fromEntries(new FormData(f));
    try {
      if (!/^https?:\/\//.test(v.site_url)) throw new Error(tx('사이트 주소는 http:// 또는 https:// 로 시작해야 합니다.'));
      await api('PUT', '/api/admin/settings', { site_url: v.site_url.replace(/\/+$/, ''), ssh_host: v.ssh_host, brand_name: v.brand_name });
      let msg = tx('저장했습니다.');
      if (v.default_password !== data.form.default_password) {
        const r = await api('POST', '/api/admin/settings/default-password', { password: v.default_password });
        if (r.moved) msg += ` ${tx('기본 비밀번호를 쓰던 {0}개 계정도 새 값으로 바꿨습니다.', r.moved)}`;
      }
      flash('success', msg);
      await refresh(); fill();
    } catch (err) { flash('error', err.message, 8000); }
  };
  $('#suRefresh').onclick = () => refresh().catch((err) => flash('error', err.message));
  poll(() => { if (data.jobs.some((j) => j.status === 'running')) refresh(); }, 5000);
}

loadImages().finally(() => navigate(location.pathname + location.search, false));
