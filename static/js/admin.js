/* Admin console: client-side routed pages under /admin. */
renderShell({
  user: 'admin', role: 'admin', title: '관리 콘솔',
  nav: {
    title: `${BRAND} 관리`,
    items: [
      { key: 'setup', href: '/admin/setup', icon: 'check', label: '초기 설정' },
      { section: '실습 서버' },
      { key: 'instances', href: '/admin', icon: 'server', label: '인스턴스' },
      { key: 'proxies', href: '/admin/proxies', icon: 'globe', label: '리버스 프록시' },
      { key: 'monitoring', href: '/admin/monitoring', icon: 'chart', label: '서버 모니터링' },
      { section: '기록' },
      { key: 'events', href: '/admin/events', icon: 'list', label: '이벤트 로그' },
      { key: 'analytics', href: '/admin/analytics', icon: 'pie', label: '활동 분석' },
      { key: 'compare', href: '/admin/compare', icon: 'compare', label: '비교 분석' },
      { section: '구성' },
      { key: 'ports', href: '/admin/ports', icon: 'terminal', label: 'SSH 포트' },
      { key: 'security', href: '/admin/security', icon: 'alert', label: '접속 차단' },
      { key: 'images', href: '/admin/images', icon: 'download', label: '워크스페이스 이미지' },
      { key: 'settings', href: '/admin/settings', icon: 'gear', label: '설정' },
      { key: 'password', href: '/password', icon: 'key', label: '관리자 비밀번호 변경' },
    ],
  },
  footer: 'Asia/Seoul (KST) 기준',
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
  app.innerHTML = '<div class="loading"><span class="spinner"></span>불러오는 중</div>';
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
let IMAGES = { codex: 'Codex 실습 (Codex CLI 포함)', basic: '기본 (Claude Code 실습용)' };
async function loadImages() {
  try { IMAGES = (await api('GET', '/api/admin/images/labels')).labels; } catch (_) { /* keep built-ins */ }
}
const imageBadge = (key) => `<span class="badge ${key === 'codex' ? 'blue' : ''}">${esc(key === 'codex' ? 'Codex' : key === 'basic' ? '기본' : key)}</span>`;
// What the container really runs; the configured image is only a plan until one exists.
const imageCell = (image, actual) => actual
  ? imageBadge(actual) + (actual !== image ? `<div class="mt-2"><span class="badge orange" title="설정된 이미지: ${esc(IMAGES[image] || image)}">설정과 다름</span></div>` : '')
  : `<span class="muted" title="컨테이너가 아직 없습니다. 시작하면 이 이미지로 만들어집니다.">${esc(image === 'codex' ? 'Codex' : image === 'basic' ? '기본' : image)} · 미생성</span>`;
const imageOptions = (cur) => Object.entries(IMAGES).map(([k, l]) => `<option value="${k}" ${k === cur ? 'selected' : ''}>${l}</option>`).join('');

const ACTIONS = {
  approve: { label: '승인', done: '승인했습니다' },
  revoke: { label: '승인 취소', done: '승인을 취소했습니다', danger: true, confirm: '인스턴스가 중지되고 배포 주소가 비활성화됩니다. 파일은 유지됩니다.' },
  disable: { label: '계정 비활성화', done: '비활성화했습니다', danger: true, confirm: '로그인이 막히고 인스턴스가 중지되며 배포 주소가 비활성화됩니다. <strong>파일과 설정은 유지</strong>되고, 이 계정의 메모리는 전체 할당에서 빠져 다른 계정에 나눠 줄 수 있습니다.' },
  enable: { label: '계정 활성화', done: '활성화했습니다 (승인 대기 상태)' },
  start: { label: '시작', done: '시작했습니다' },
  stop: { label: '중지', done: '중지했습니다', confirm: '실행 중인 프로그램과 SSH 연결이 종료됩니다. 파일은 유지됩니다.' },
  restart: { label: '재시작', done: '재시작했습니다', confirm: '실행 중인 프로그램과 SSH 연결이 종료됩니다. 파일은 유지됩니다.' },
  reset: { label: '초기화', done: '초기화했습니다', danger: true, confirm: '<strong>홈 디렉터리의 모든 파일과 설치한 프로그램이 삭제</strong>되고 새 인스턴스로 다시 만들어집니다. 추가 배포 주소도 삭제되고 기본 배포 주소는 기본 포트로 돌아갑니다. <strong>로그인 비밀번호는 기본값으로, SSH 비밀번호는 새 값으로 초기화</strong>되고 웹 세션이 로그아웃됩니다. 되돌릴 수 없습니다.', match: true },
  set_password: { label: '로그인 비밀번호 재설정…', done: '로그인 비밀번호를 재설정했습니다' },
  reset_password: { label: '로그인 비밀번호 초기화 (기본값)', done: `로그인 비밀번호를 기본값(${DEFAULT_PW})으로 초기화했습니다`, confirm: `포털 로그인 비밀번호가 기본값 <code>${esc(DEFAULT_PW)}</code> 으로 초기화되고 웹 세션이 로그아웃됩니다. SSH 비밀번호는 바뀌지 않습니다.` },
  ssh_password: { label: 'SSH 비밀번호 재발급', done: 'SSH 비밀번호를 재발급했습니다', confirm: '새 SSH 비밀번호가 생성되어 바로 적용됩니다. 접속 중인 세션은 유지되며, 학생은 포털에서 새 비밀번호를 확인해야 합니다.' },
  kick: { label: '웹 세션 종료', done: '웹 세션을 종료했습니다', confirm: '이 사용자의 포털 로그인 세션을 모두 종료합니다.' },
  set_image: { label: '이미지 변경…', done: '이미지를 변경했습니다' },
  set_memory: { label: '메모리 설정…', done: '메모리를 설정했습니다' },
};

async function runAction(action, names, after) {
  const a = ACTIONS[action];
  if (action === 'set_password') {
    return modal({
      title: `로그인 비밀번호 재설정 — ${names[0]}`, confirmText: '재설정',
      body: `<p>학생이 포털 로그인 비밀번호를 잊었을 때 새 비밀번호를 지정합니다. 웹 세션은 로그아웃되고 SSH 비밀번호는 바뀌지 않습니다.</p>
        <div class="field mt-4"><label>새 로그인 비밀번호</label><input class="input" id="newPw" type="text" autocomplete="off" placeholder="4자 이상"><span class="hint">학생에게 전달한 뒤 본인이 변경하도록 안내하세요.</span></div>`,
      onConfirm: async () => {
        await api('POST', `/api/admin/users/${names[0]}/password`, { password: $('#newPw').value });
        flash('success', `${names[0]}: ${a.done}.`);
        after && after();
      },
    });
  }
  const many = names.length > 1;
  const who = many ? `${names.length}개 계정` : names[0];
  if (action === 'set_memory') return distributeMemory(await api('GET', '/api/admin/overview'), names);
  if (action === 'set_image') {
    return modal({
      title: `이미지 변경 — ${who}`, confirmText: '변경',
      body: `<p>선택한 이미지로 컨테이너를 다시 만듭니다. <strong>홈 디렉터리 파일은 유지</strong>되고, apt 로 설치한 패키지 등 홈 밖의 변경 사항은 사라집니다. 아직 컨테이너가 없는 계정은 다음 시작 때 적용됩니다.</p>
        ${many ? `<p class="text-muted text-sm">${names.map(esc).join(', ')}</p>` : ''}
        <div class="field mt-4"><label>이미지</label><select class="input" id="newImg">${imageOptions(many ? '' : ctxRows[names[0]]?.image)}</select></div>`,
      onConfirm: async () => {
        const image = $('#newImg').value;
        const res = await Promise.allSettled(names.map((n) => api('PATCH', `/api/admin/users/${n}`, { image })));
        const failed = names.filter((_, k) => res[k].status === 'rejected');
        if (failed.length) flash('error', `실패: ${failed.join(', ')} — ${res.find((r) => r.status === 'rejected').reason.message}`, 8000);
        else flash('success', `${who}: ${a.done}.`);
        after && after();
      },
    });
  }
  if (a.confirm || many) {
    const ok = await modal({
      title: `${a.label} — ${who}`, danger: !!a.danger, confirmText: a.label,
      body: `<p>${a.confirm || `${who}에 대해 ‘${a.label}’ 작업을 실행합니다.`}</p>${many ? `<p class="text-muted text-sm">${names.map(esc).join(', ')}</p>` : ''}`,
      confirmMatch: a.match ? (many ? '초기화' : names[0]) : undefined,
    });
    if (!ok) return;
  }
  try {
    if (many) {
      await api('POST', '/api/admin/bulk', { action, usernames: names });
      flash('info', `${who}에 대한 ‘${a.label}’ 작업을 시작했습니다. 진행 상황은 목록에서 확인하세요.`);
    } else {
      flash('info', `${who}: ${a.label} 진행 중…`, 2500);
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
  return `<div class="group">인스턴스 상태</div>${item('start', !u || (approved && !running))}${item('stop', !u || running)}${item('restart', !u || (approved && running))}
      <div class="sep"></div><div class="group">계정</div>${item('approve', !u || (!approved && !disabled))}${item('set_image')}${item('set_memory', !disabled)}${item('set_password', !!u)}${item('reset_password')}${item('ssh_password')}${item('kick')}
      <div class="sep"></div>${item('revoke', !u || approved)}${item(disabled ? 'enable' : 'disable', true)}${u ? '' : item('enable')}${item('reset')}`;
}
function actionMenu(id, u, label = '작업', primary = false) {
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
  menu.innerHTML = `<div class="ctx-title">${multi ? `${selected.size}개 선택됨` : esc(username)}</div>
    ${actionItems(multi ? '__selected__' : username, multi ? null : ctxRows[username])}
    ${multi ? '' : `<div class="sep"></div><button data-open="${esc(username)}">상세 보기</button>`}`;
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
  if (!names.length) return flash('info', '먼저 목록에서 계정을 선택하세요.');
  runAction(b.dataset.act, names, () => navigate(location.pathname, false));
});

const approvalBadge = (u) => u.disabled ? '<span class="badge red">비활성</span>'
  : u.approved ? '<span class="badge green">승인됨</span>' : '<span class="badge">미승인</span>';

/* Set the memory limit of several active accounts at once (default: split what is free evenly). */
function distributeMemory(d, names) {
  const active = d.users.filter((u) => !u.disabled);
  const targets = (names && names.length ? active.filter((u) => names.includes(u.username)) : active);
  if (!targets.length) return flash('info', '메모리를 나눌 활성 계정이 없습니다.');
  const tset = new Set(targets.map((u) => u.username));
  const others = active.filter((u) => !tset.has(u.username)).reduce((a, u) => a + u.mem_mb, 0);
  const cap = d.summary.mem_capacity_mb, max = d.summary.mem_max_mb;
  const even = Math.max(128, Math.min(max, Math.floor((cap - others) / targets.length / 64) * 64));
  const preview = () => {
    const v = +$('#distMem').value || 0;
    const total = others + v * targets.length;
    $('#distHint').innerHTML = total > cap
      ? `<span style="color:var(--error)">전체 할당 ${total}MB · 수용량 ${cap}MB 초과 (${total - cap}MB)</span>`
      : `전체 할당 ${total} / ${cap}MB · 계정당 최대 ${max}MB`;
  };
  const disabledN = d.users.length - active.length;
  modal({
    title: `메모리 일괄 설정 — ${targets.length}개 계정`, confirmText: '적용',
    body: `<p>${names && names.length ? '선택한 활성 계정' : '모든 활성 계정'}의 메모리 한도를 같은 값으로 바꿉니다. 실행 중인 컨테이너에도 <strong>재시작 없이 바로 적용</strong>됩니다.
        ${disabledN ? `비활성 계정 ${disabledN}개는 계산에서 빠집니다.` : ''}</p>
      <p class="text-muted text-sm">${targets.map((u) => esc(u.username)).join(', ')}</p>
      <div class="field mt-4"><label>계정당 메모리 (MB)</label><input class="input" id="distMem" type="number" step="64" min="128" max="${max}" value="${even}">
        <span class="hint" id="distHint"></span><span class="hint">균등 분배 값: ${even}MB (호스트 수용량 ${cap}MB${others ? ` − 다른 활성 계정 ${others}MB` : ''})</span></div>`,
    onConfirm: async () => {
      const r = await api('POST', '/api/admin/memory/distribute', { usernames: targets.map((u) => u.username), mem_mb: +$('#distMem').value });
      const failed = Object.entries(r.failed || {});
      if (failed.length) flash('error', `일부 실패 (현재 사용량보다 낮게 줄일 수 없음 등): ${failed.map(([n, e]) => `${n} — ${e}`).join('; ')}`, 10000);
      flash(failed.length ? 'info' : 'success', `${r.updated.length}개 계정의 메모리를 ${r.mem_mb}MB로 설정했습니다.`);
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
  app.innerHTML = `${crumbs('관리 콘솔', '인스턴스')}
    ${pageHeader(`인스턴스 <span class="text-muted" style="font-weight:400">(${s.total})</span>`, '학생 계정별 실습 서버(Docker 컨테이너)를 승인·관리합니다. 행을 우클릭하면 작업 메뉴가 열립니다.')}
    <div class="stack">
      ${setupFails ? `<div class="alert error">${ICONS.alert}<div class="alert-body"><div class="alert-title">초기 설정에서 조치가 필요한 항목 ${setupFails}개</div><div><a href="/admin/setup">초기 설정</a>에서 확인하세요.</div></div></div>` : ''}
      ${s.pending_requests ? `<div class="alert warning">${ICONS.alert}<div class="alert-body"><div class="alert-title">승인 요청 ${s.pending_requests}건</div><div>로그인 후 승인을 기다리는 학생이 있습니다. <button class="btn btn-sm mt-2" id="approveRequested">요청한 계정 모두 승인</button></div></div></div>` : ''}
      <div class="grid grid-6" id="tiles"></div>
      <div class="container">
        <div class="container-header"><div><h2>계정 및 인스턴스 <span class="counter" id="cnt"></span></h2><div class="sub">SSH 호스트: <span class="mono">${esc(data.ssh_host)}</span> · 10초마다 자동 갱신 · 휠 클릭 또는 Shift+클릭으로 범위 선택</div></div>
          <div class="actions"><button class="btn btn-icon" id="refresh" title="새로고침">${ICONS.refresh}</button><button class="btn" id="distMemBtn" title="선택한 계정(없으면 모든 활성 계정)의 메모리를 한 번에 설정">메모리 분배</button>${actionMenu('__selected__', null, '선택 항목 작업')}</div></div>
        <div class="table-tools">
          <div class="search grow">${ICONS.search}<input class="input" id="q" placeholder="사용자 이름, 포트, 이미지, 메모로 검색" value="${esc(listQuery)}"></div>
          <div class="segmented" id="filter">
            ${[['all', '전체'], ['running', '실행 중'], ['requested', '승인 요청'], ['approved', '승인됨'], ['unapproved', '미승인'], ['disabled', '비활성']].map(([k, l]) => `<button data-f="${k}" class="${listFilter === k ? 'active' : ''}">${l}</button>`).join('')}
          </div>
          <span class="text-muted text-sm" id="selInfo"></span>
        </div>
        <div class="table-wrap"><table class="table table-dense" id="tbl"></table></div>
      </div>
    </div>`;
  const renderTiles = (d) => {
    const s = d.summary, h = d.host;
    $('#tiles').innerHTML = [
      metric('승인된 계정', `${s.approved}<small>/ ${s.active}</small>`, s.active < s.total ? `활성 ${s.active} · 비활성 ${s.total - s.active}` : ''),
      metric('실행 중', `${s.running}<small>개</small>`),
      metric('승인 요청', `${s.pending_requests}<small>건</small>`),
      metric('활성 SSH 세션', `${s.ssh_sessions}`),
      metric('호스트 CPU', h ? `${h.cpu.toFixed(1)}<small>%</small>` : '—', h ? `load ${h.load1.toFixed(2)}` : ''),
      metric('메모리 할당 (활성 계정 한도 합)', `${(s.mem_allocated_mb / 1024).toFixed(1)}<small>/ ${(s.mem_capacity_mb / 1024).toFixed(1)} GB</small>`,
        s.mem_allocated_mb > s.mem_capacity_mb ? `<span style="color:var(--error);font-weight:700">초과 ${s.mem_allocated_mb - s.mem_capacity_mb}MB</span>` : `여유 ${s.mem_capacity_mb - s.mem_allocated_mb}MB · 실사용 ${h ? fmtBytes(h.mem_used, 1) : '—'}`,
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
    $('#selInfo').textContent = selected.size ? `${selected.size}개 선택됨` : '';
    const allSel = rows.length && rows.every((u) => selected.has(u.username));
    $('#tbl').innerHTML = `<thead><tr><th class="col-check"><label class="check"><input type="checkbox" id="selAll" ${allSel ? 'checked' : ''}></label></th>
      <th>사용자</th><th>이미지</th><th>승인</th><th>인스턴스 상태</th><th class="num" title="외부(게이트웨이) 포트 → 내부 포트">SSH 포트</th><th class="num">CPU</th><th>메모리</th><th>홈 디스크</th><th class="num">SSH</th><th>마지막 로그인</th><th>메모</th><th></th></tr></thead>
      <tbody>${rows.length ? rows.map((u) => `<tr data-user="${u.username}" class="${selected.has(u.username) ? 'selected' : ''}" ${u.disabled ? 'style="opacity:.55"' : ''}>
        <td class="col-check"><label class="check"><input type="checkbox" data-sel="${u.username}" ${selected.has(u.username) ? 'checked' : ''}></label></td>
        <td><a href="/admin/instances/${u.username}"><strong>${u.username}</strong></a></td>
        <td class="nowrap">${imageCell(u.image, u.container_image)}</td>
        <td>${u.disabled || u.approved ? approvalBadge(u) : u.requested_at ? `<span class="badge orange" title="${fmtTime(u.requested_at)}">요청됨</span> <button class="btn btn-sm" data-act="approve" data-users="${u.username}">승인</button>` : '<span class="badge">미승인</span>'}</td>
        <td>${containerStatus(u.status, u.busy)}</td>
        <td class="num mono nowrap">${u.ssh_public_port ? `<strong>${u.ssh_public_port}</strong>` : '<span class="badge orange">미지정</span>'}<div class="text-sm muted">→ ${u.ssh_port}</div></td>
        <td class="num">${u.status === 'running' ? fmtPct(u.cpu) : '<span class="muted">—</span>'}</td>
        <td>${u.status === 'running' ? progressHtml(u.mem, u.mem_mb * 1048576, fmtBytes(u.mem)) : '<span class="muted">—</span>'}</td>
        <td>${u.home_used || u.approved ? progressHtml(u.home_used, u.home_quota_mb * 1048576, fmtBytes(u.home_used)) : '<span class="muted">—</span>'}</td>
        <td class="num">${u.ssh_sessions || '<span class="muted">0</span>'}</td>
        <td class="nowrap muted" title="${fmtTime(u.last_login_at)}">${fmtAgo(u.last_login_at)}</td>
        <td class="muted">${esc(u.note || '')}</td>
        <td class="num">${actionMenu(u.username, u, '작업').replace('class="btn "', 'class="btn btn-sm"')}</td>
      </tr>`).join('') : `<tr><td colspan="13"><div class="table-empty"><strong>일치하는 인스턴스가 없습니다</strong>필터나 검색어를 변경하세요.</div></td></tr>`}</tbody>`;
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
const PROXY_STATE = { open: ['ok', '응답 중'], idle: ['warn', '앱 대기 없음'], stopped: ['off', '인스턴스 중지됨'] };
let proxyFilter = 'open';
let proxyQuery = '';

async function pageProxies(_, alive) {
  let data = await api('GET', '/api/admin/proxies');
  if (!alive()) return;
  app.innerHTML = `${crumbs('관리 콘솔', '리버스 프록시')}
    ${pageHeader('리버스 프록시', '승인된 계정의 공개 URL 과 현재 응답 상태입니다. 주소 추가·변경은 인스턴스의 배포 탭에서 합니다. QR 버튼을 누르면 발표·접속용으로 크게 띄웁니다.',
      `<a class="btn" href="/releases" target="_blank" rel="noopener">릴리즈 사이트 ${ICONS.external.replace('<svg', '<svg style="width:12px;height:12px;vertical-align:-1px"')}</a><button class="btn" type="button" data-qr="${esc(location.origin + '/releases')}" data-qr-title="실습 배포 목록" data-qr-sub="지금 배포 중인 학생 사이트 모음">릴리즈 사이트 QR</button>`)}
    <div class="stack">
      <div class="grid grid-4" id="prTiles"></div>
      <div class="container">
        <div class="container-header"><div><h2>공개 URL <span class="counter" id="prCnt"></span></h2><div class="sub">15초마다 자동 갱신</div></div>
          <div class="actions"><button class="btn btn-icon" id="prRefresh" title="새로고침">${ICONS.refresh}</button></div></div>
        <div class="table-tools">
          <div class="search grow">${ICONS.search}<input class="input" id="prQ" placeholder="사용자 이름, URL, 포트, 설명, 메모로 검색" value="${esc(proxyQuery)}"></div>
          <div class="segmented" id="prFilter">${[['open', '응답 중'], ['idle', '앱 대기 없음'], ['stopped', '중지됨'], ['all', '전체']].map(([k, l]) => `<button data-f="${k}" class="${proxyFilter === k ? 'active' : ''}">${l}</button>`).join('')}</div>
        </div>
        <div class="table-wrap"><table class="table"><thead><tr><th>사용자</th><th>이름</th><th>설명</th><th>공개 URL</th><th class="num">대상 포트</th><th>경로 전달</th><th>상태</th><th class="num" title="최근 24시간 요청 수">요청 (24시간)</th></tr></thead><tbody id="prBody"></tbody></table></div>
      </div>
    </div>`;
  const draw = () => {
    const count = (st) => data.rows.filter((r) => r.state === st).length;
    $('#prTiles').innerHTML = [
      metric('응답 중', `${count('open')}<small>개</small>`, '지금 접속할 수 있는 URL'),
      metric('앱 대기 없음', `${count('idle')}<small>개</small>`, '인스턴스는 켜졌지만 앱이 꺼져 있음'),
      metric('인스턴스 중지됨', `${count('stopped')}<small>개</small>`),
      metric('전체 URL', `${data.rows.length}<small>개</small>`),
    ].join('');
    const q = proxyQuery.toLowerCase();
    const rows = data.rows.filter((r) => (proxyFilter === 'all' || r.state === proxyFilter)
      && (!q || `${r.username} ${r.url} ${r.port} ${r.note || ''} ${r.description || ''}`.toLowerCase().includes(q)));
    $('#prCnt').textContent = `(${rows.length})`;
    $('#prBody').innerHTML = rows.length ? rows.map((r) => `<tr>
      <td><a href="/admin/instances/${r.username}"><strong>${r.username}</strong></a>${r.note ? `<div class="text-sm muted">${esc(r.note)}</div>` : ''}</td>
      <td>${r.is_default ? '<span class="badge">기본</span>' : esc(r.slug)}</td>
      <td><div class="desc-cell" title="${esc(r.description || '')}">${r.description ? esc(r.description) : '<span class="muted">—</span>'}</div></td>
      <td><a href="${esc(r.url)}" target="_blank" rel="noopener" class="nowrap">${esc(r.url)} ${ICONS.external.replace('<svg', '<svg style="width:12px;height:12px;vertical-align:-1px"')}</a>${copyBtn(r.url)}${RWSQR.button(r.url, r.username + (r.is_default ? '' : ` · ${r.slug}`), r.description || '')}</td>
      <td class="num mono">${r.port}</td>
      <td class="nowrap">${r.strip_prefix ? 'prefix 제거' : 'prefix 유지'}</td>
      <td class="nowrap">${statusHtml(...PROXY_STATE[r.state])}</td>
      <td class="num">${r.requests_24h ? r.requests_24h.toLocaleString() : '<span class="muted">0</span>'}</td>
    </tr>`).join('') : `<tr><td colspan="8"><div class="table-empty"><strong>일치하는 URL 이 없습니다</strong>필터나 검색어를 변경하세요.</div></td></tr>`;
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
  app.innerHTML = `${crumbs('관리 콘솔', { label: '인스턴스', href: '/admin' }, name)}
    ${pageHeader(esc(name), i.note ? esc(i.note) : '학생 실습 인스턴스',
      `<button class="btn btn-icon" id="refresh" title="새로고침">${ICONS.refresh}</button>
       ${i.disabled ? `<button class="btn btn-primary" data-act="enable" data-users="${name}">계정 활성화</button>` :
         !i.approved ? `<button class="btn btn-primary" data-act="approve" data-users="${name}">승인</button>` :
         running ? `<button class="btn" data-act="restart" data-users="${name}">재시작</button><button class="btn" data-act="stop" data-users="${name}">중지</button>` :
         `<button class="btn btn-primary" data-act="start" data-users="${name}">시작</button>`}
       ${actionMenu(name, u, '작업')}`,
      `${containerStatus(i.container.status, i.busy)}${approvalBadge(i)}`)}
    <div class="tabs" id="tabs">${[['details', '세부 정보'], ['monitoring', '모니터링'], ['deploy', '배포'], ['logs', '로그'], ['config', '리소스 설정']].map(([k, l]) => `<button data-tab="${k}" class="${detailTab === k ? 'active' : ''}">${l}</button>`).join('')}</div>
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
      ${metric('CPU 사용률', running ? `${i.usage.cpu.toFixed(1)}<small>% / ${i.resources.cpus} vCPU</small>` : '—')}
      ${metric('메모리', running ? valUnit(fmtBytes(i.usage.mem)) : '—', '', running ? progressHtml(i.usage.mem, i.resources.mem_mb * 1048576, `한도 ${fmtBytes(i.resources.mem_mb * 1048576, 0)}`) : '')}
      ${metric('홈 디스크', valUnit(fmtBytes(i.usage.home_used)), '', progressHtml(i.usage.home_used, i.resources.home_quota_mb * 1048576, `한도 ${fmtBytes(i.resources.home_quota_mb * 1048576, 0)}`))}
      ${metric('네트워크', running ? `${valUnit(fmtRate(i.usage.rx_bps + i.usage.tx_bps))}` : '—', running ? `↓ ${fmtRate(i.usage.rx_bps)} · ↑ ${fmtRate(i.usage.tx_bps)}` : '')}
    </div>
    <div class="container"><div class="container-header"><h2>인스턴스 요약</h2></div><div class="container-body"><div class="kv-cols" style="--cols:3">
      <div class="kv-col">
        ${kv('컨테이너 ID', `<span class="mono">${esc(i.container.id || '—')}</span>`)}
        ${kv('인스턴스 상태', containerStatus(i.container.status, i.busy) + (i.container.oom_killed ? ' <span class="badge red">OOM</span>' : ''))}
        ${kv('가동 시간', running ? fmtDuration(i.container.started_at) : '—')}
        ${kv('이미지', `${imageCell(i.image, i.container.image)}<div class="text-sm muted">${esc(IMAGES[i.container.image || i.image] || i.container.image || i.image)}</div>`)}
      </div>
      <div class="kv-col">
        ${kv('SSH 접속 명령어', i.ssh.command ? `<span class="mono">${esc(i.ssh.command)}</span>${copyBtn(i.ssh.command)}` : '<span class="badge orange">외부 포트 미지정</span>')}
        ${kv('SSH 포트 (외부 → 내부)', `<span class="mono">${i.ssh.port ?? '—'} → ${i.ssh.internal_port}</span>`)}
        ${kv('SSH 비밀번호', `<span class="mono">${esc(i.ssh_password)}</span>${copyBtn(i.ssh_password)}`)}
        ${kv('프라이빗 IP', `<span class="mono">${esc(i.private_ip)}</span>`)}
        ${kv('활성 SSH 세션', String(i.usage.ssh || 0))}
      </div>
      <div class="kv-col">
        ${kv('승인 요청', fmtTime(i.requested_at))}
        ${kv('승인 시각', fmtTime(i.approved_at))}
        ${kv('마지막 포털 로그인', fmtTime(i.last_login_at))}
        ${kv('마지막 SSH 접속', fmtTime(i.last_ssh_at))}
      </div>
    </div></div></div>
    <div class="container"><div class="container-header"><h2>할당 리소스</h2></div><div class="container-body"><div class="kv" style="--cols:4">
      ${kv('vCPU', `${i.resources.cpus}`)}${kv('메모리', fmtBytes(i.resources.mem_mb * 1048576, 0))}
      ${kv('홈 디렉터리', fmtBytes(i.resources.home_quota_mb * 1048576, 0))}${kv('시스템 영역', fmtBytes(i.resources.rootfs_mb * 1048576, 0))}
    </div></div></div>
  </div>`;
}

async function tabMonitoring(i, alive) {
  $('#tab').innerHTML = `<div class="stack">
    <div class="actions" style="justify-content:flex-end"><div class="segmented" id="rng">${['1h', '6h', '24h', '7d'].map((r) => `<button data-r="${r}" class="${detailRange === r ? 'active' : ''}">${r}</button>`).join('')}</div></div>
    <div class="grid grid-2">
      ${chartCard('CPU 사용률 (%)', 'cCpu')}${chartCard('메모리 사용량', 'cMem')}
      ${chartCard('네트워크', 'cNet')}${chartCard('SSH 세션 · 홈 디스크', 'cSsh')}
    </div></div>`;
  $$('#rng button').forEach((b) => (b.onclick = () => { detailRange = b.dataset.r; tabMonitoring(i, alive); }));
  const draw = async () => {
    const d = await api('GET', `/api/admin/users/${i.username}/metrics?range=${detailRange}`);
    if (!alive() || !$('#cCpu')) return;
    const long = ['24h', '7d'].includes(detailRange);
    const L = d.points.map((p) => tsLabel(p.t, long));
    lineChart($('#cCpu'), { labels: L, datasets: [{ label: 'CPU', data: d.points.map((p) => p.cpu), fill: true }], yFmt: (v) => `${(+v).toFixed(0)}%` });
    lineChart($('#cMem'), { labels: L, datasets: [{ label: '사용', data: d.points.map((p) => p.mem), fill: true }, { label: '한도', data: d.points.map((p) => p.mem_limit), color: '#d13212', borderDash: [4, 4], borderWidth: 1 }], yFmt: (v) => fmtBytes(v, 0) });
    lineChart($('#cNet'), { labels: L, datasets: [{ label: '수신', data: d.points.map((p) => p.rx_bps) }, { label: '송신', data: d.points.map((p) => p.tx_bps) }], yFmt: (v) => fmtRate(v) });
    lineChart($('#cSsh'), { labels: L, datasets: [{ label: 'SSH 세션', data: d.points.map((p) => p.ssh), stepped: true, yAxisID: 'y' }, { label: '홈 사용량(MB)', data: d.points.map((p) => p.home_used / 1048576), color: '#8456ce' }], yFmt: (v) => (+v).toFixed(0), integer: true });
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
    <div class="container-header"><div><h2>배포 주소 <span class="counter">(${i.proxies.length}/${i.max_extra_proxies + 1})</span></h2><div class="sub">경로 기반 리버스 프록시 · ${i.approved ? '활성' : '<strong>계정 미승인 — 비활성</strong>'}</div></div>
      <button class="btn btn-primary" id="addProxy" ${extras >= i.max_extra_proxies ? 'disabled' : ''}>${ICONS.plus}배포 주소 추가</button></div>
    <div class="table-wrap"><table class="table"><thead><tr><th>이름 · 설명</th><th>공개 URL</th><th>업스트림</th><th>경로 전달</th><th>상태</th><th>생성</th><th class="num">작업</th></tr></thead><tbody>
    ${i.proxies.map((p) => `<tr><td><strong>${p.is_default ? '기본' : esc(p.slug)}</strong><div class="text-sm desc-cell ${p.description ? '' : 'muted'}" title="${esc(p.description || '')}">${p.description ? esc(p.description) : '설명 없음'}</div></td>
      <td><a href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.path)}</a>${copyBtn(p.url)}${RWSQR.button(p.url, i.username + (p.is_default ? '' : ` · ${p.slug}`), p.description || '')}</td>
      <td class="mono">${esc(i.private_ip)}:${p.port}</td>
      <td><div class="segmented seg-sm"><button data-amode="${p.id}" data-strip="1" class="${p.strip_prefix ? 'active' : ''}">제거</button><button data-amode="${p.id}" data-strip="0" class="${p.strip_prefix ? '' : 'active'}">유지</button></div></td>
      <td>${!running ? statusHtml('off', '인스턴스 중지') : p.listening ? statusHtml('ok', '응답 중') : statusHtml('warn', '앱 대기 없음')}</td>
      <td class="muted nowrap">${fmtTime(p.created_at)}</td>
      <td class="num nowrap"><button class="btn btn-sm" data-pdesc="${p.id}" data-value="${esc(p.description || '')}">설명</button> <button class="btn btn-sm" data-pedit="${p.id}" data-port="${p.port}">포트 변경</button> ${p.is_default ? '' : `<button class="btn btn-sm btn-danger" data-pdel="${p.id}">삭제</button>`}</td></tr>`).join('')}
    </tbody></table></div></div>`;
  const reload = () => navigate(location.pathname, false);
  $('#addProxy').onclick = () => modal({
    title: '배포 주소 추가', confirmText: '추가',
    body: `<div class="field"><label>이름</label><input class="input" id="pSlug" placeholder="api"><span class="hint">주소: /${i.username}-이름/</span></div><div class="field"><label>대상 포트</label><input class="input" id="pPort" type="number" placeholder="8000"></div><div class="field"><label>설명 <span class="muted">(선택)</span></label><input class="input" id="pDesc" maxlength="100" placeholder="예: 할 일 관리 앱"></div>`,
    onConfirm: async () => { await api('POST', `/api/admin/users/${i.username}/proxies`, { slug: $('#pSlug').value, port: +$('#pPort').value, description: $('#pDesc').value }); flash('success', '추가했습니다.'); reload(); },
  });
  $$('[data-pdesc]').forEach((b) => (b.onclick = () => modal({
    title: '배포 설명', confirmText: '저장',
    body: `<div class="field"><label>설명</label><input class="input" id="dDesc" maxlength="100" value="${esc(b.dataset.value)}"><span class="hint">공개 배포 목록·학생 포털에 표시됩니다 (100자 이하). 비우면 지워집니다.</span></div>`,
    onConfirm: async () => { await api('PATCH', `/api/admin/users/${i.username}/proxies/${b.dataset.pdesc}`, { description: $('#dDesc').value }); flash('success', '설명을 저장했습니다.'); reload(); },
  })));
  $$('[data-pedit]').forEach((b) => (b.onclick = () => modal({
    title: '대상 포트 변경', confirmText: '저장',
    body: `<div class="field"><label>대상 포트</label><input class="input" id="ePort" type="number" value="${b.dataset.port}"></div>`,
    onConfirm: async () => { await api('PATCH', `/api/admin/users/${i.username}/proxies/${b.dataset.pedit}`, { port: +$('#ePort').value }); flash('success', '변경했습니다.'); reload(); },
  })));
  $$('[data-amode]').forEach((b) => (b.onclick = async () => {
    if (b.classList.contains('active')) return;
    try { await api('PATCH', `/api/admin/users/${i.username}/proxies/${b.dataset.amode}`, { strip_prefix: b.dataset.strip === '1' }); flash('success', '경로 전달 방식을 바꿨습니다.'); }
    catch (err) { flash('error', err.message); }
    reload();
  }));
  $$('[data-pdel]').forEach((b) => (b.onclick = () => modal({
    title: '배포 주소 삭제', danger: true, confirmText: '삭제', body: '<p>이 배포 주소를 삭제합니다.</p>',
    onConfirm: async () => { await api('DELETE', `/api/admin/users/${i.username}/proxies/${b.dataset.pdel}`); flash('success', '삭제했습니다.'); reload(); },
  })));
}

async function tabLogs(i, alive) {
  $('#tab').innerHTML = `<div class="stack">
    <div class="container"><div class="container-header"><div><h2>최근 활동</h2><div class="sub">포털 로그인, SSH 접속, 관리 작업 기록</div></div><a class="btn" href="/admin/events?username=${i.username}">전체 이벤트 보기</a></div>
      <div class="table-wrap" id="ev"><div class="loading"><span class="spinner"></span></div></div></div>
    <div class="container"><div class="container-header"><div><h2>컨테이너 로그</h2><div class="sub">sshd 출력 (최근 300줄)</div></div><button class="btn btn-icon" id="relog" title="새로고침">${ICONS.refresh}</button></div>
      <pre class="logs" id="logs">불러오는 중…</pre></div></div>`;
  const loadLogs = async () => {
    const r = await api('GET', `/api/admin/users/${i.username}/logs?tail=300`);
    if (!alive() || !$('#logs')) return;
    $('#logs').textContent = r.logs || '(로그 없음)';
    $('#logs').scrollTop = 1e9;
  };
  $('#relog').onclick = loadLogs;
  const [ev] = await Promise.all([api('GET', `/api/admin/events?username=${i.username}&limit=30`), loadLogs()]);
  if (alive() && $('#ev')) $('#ev').innerHTML = eventsTable(ev.events, false);
}

function tabConfig(i) {
  $('#tab').innerHTML = `<div class="container" style="max-width:760px">
    <div class="container-header"><div><h2>리소스 설정</h2><div class="sub">메모리·vCPU·홈 용량은 즉시 적용됩니다.</div></div></div>
    <div class="container-body"><form id="cfg">
      <div class="form-row">
        <div class="field"><label>외부 SSH 포트 (게이트웨이)</label><input class="input" name="ssh_public_port" type="number" value="${i.ssh.port ?? ''}" placeholder="예: 38821"><span class="hint">학생에게 안내되는 포트 · 즉시 반영</span></div>
        <div class="field"><label>내부 SSH 포트 (이 서버)</label><input class="input" name="ssh_port" type="number" value="${i.ssh.internal_port}"><span class="hint">게이트웨이가 전달하는 포트 · 변경 시 컨테이너 재생성</span></div>
      </div>
      <div class="form-row mt-4">
        <div class="field"><label>메모</label><input class="input" name="note" value="${esc(i.note || '')}" maxlength="200" placeholder="예: 3반 홍길동"></div>
        <div class="field"><label>워크스페이스 이미지</label><select class="input" name="image">${imageOptions(i.image)}</select><span class="hint">변경 시 재생성</span></div>
      </div>
      <div class="form-row" style="--cols:4">
        <div class="field"><label>vCPU</label><input class="input" name="cpus" type="number" step="0.25" min="0.25" max="4" value="${i.resources.cpus}"></div>
        <div class="field"><label>메모리 (MB)</label><input class="input" name="mem_mb" type="number" step="64" min="128" max="${i.mem_budget.max_mb}" value="${i.resources.mem_mb}"><span class="hint" id="memHint"></span></div>
        <div class="field"><label>홈 용량 (MB)</label><input class="input" name="home_quota_mb" type="number" step="128" min="128" value="${i.resources.home_quota_mb}"></div>
        <div class="field"><label>시스템 영역 (MB)</label><input class="input" name="rootfs_mb" type="number" step="128" min="256" value="${i.resources.rootfs_mb}"><span class="hint">변경 시 재생성</span></div>
      </div>
      <div class="alert warning mt-5">${ICONS.alert}<div class="alert-body">SSH 포트·시스템 영역·이미지를 바꾸면 컨테이너가 다시 만들어져 <strong>apt 로 설치한 패키지 등 홈 밖의 변경 사항은 사라집니다.</strong> 외부 포트 변경은 재생성 없이 반영됩니다. 홈 디렉터리 파일은 유지됩니다.</div></div>
      <div class="form-actions"><button class="btn btn-link" type="reset">되돌리기</button><button class="btn btn-primary" type="submit">변경 사항 저장</button></div>
    </form></div></div>`;
  const b = i.mem_budget;
  const memHint = () => {
    const v = +$('#cfg [name=mem_mb]').value || 0;
    const total = b.allocated_mb - (i.disabled ? 0 : i.resources.mem_mb) + (i.disabled ? 0 : v);
    const over = total - b.capacity_mb;
    $('#memHint').innerHTML = over > 0
      ? `<span style="color:var(--error)">전체 할당 ${total}MB · 수용량 ${b.capacity_mb}MB 초과 (${over}MB)</span>`
      : `전체 할당 ${total} / ${b.capacity_mb}MB · 균등 기준 ${b.fair_mb}MB`;
  };
  memHint();
  $('#cfg [name=mem_mb]').oninput = memHint;
  $('#cfg').onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const body = { ssh_port: +f.get('ssh_port'), ssh_public_port: +f.get('ssh_public_port') || null, note: f.get('note'), cpus: +f.get('cpus'), mem_mb: +f.get('mem_mb'), home_quota_mb: +f.get('home_quota_mb'), rootfs_mb: +f.get('rootfs_mb'), image: f.get('image') };
    const btn = e.submitter; btn.disabled = true; btn.innerHTML = '<span class="spinner"></span>저장 중';
    try {
      const r = await api('PATCH', `/api/admin/users/${i.username}`, body);
      flash('success', r.recreated ? '저장하고 컨테이너를 재생성했습니다.' : '저장했습니다.');
      if (r.warning) flash('error', r.warning, 10000);
      navigate(location.pathname, false);
    } catch (err) { flash('error', err.message, 8000); btn.disabled = false; btn.textContent = '변경 사항 저장'; }
  };
}

/* =====================================================================
   Server monitoring
   ===================================================================== */
let monRange = '1h';

async function pageMonitoring(_, alive) {
  app.innerHTML = `${crumbs('관리 콘솔', '서버 모니터링')}
    ${pageHeader('서버 모니터링', '실습 호스트와 전체 컨테이너의 리소스 사용 현황입니다. 30초 간격으로 수집됩니다.',
      `<div class="segmented" id="rng">${Object.keys({ '1h': 1, '6h': 1, '24h': 1, '7d': 1, '30d': 1 }).map((r) => `<button data-r="${r}" class="${monRange === r ? 'active' : ''}">${r}</button>`).join('')}</div>
       <button class="btn btn-icon" id="refresh" title="새로고침">${ICONS.refresh}</button>`)}
    <div class="stack">
      <div class="grid grid-4" id="tiles1"></div>
      <div class="grid grid-4" id="tiles2"></div>
      <div class="grid grid-2">
        ${chartCard('CPU 사용률 (%)', 'mCpu')}${chartCard('메모리 사용량', 'mMem')}
        ${chartCard('네트워크 처리량 (eth0)', 'mNet')}${chartCard('실행 중 컨테이너 · SSH 세션', 'mCnt')}
      </div>
      <div class="container"><div class="container-header"><div><h2>컨테이너별 현재 사용량 <span class="counter" id="ccnt"></span></h2><div class="sub">CPU 사용률은 1 vCPU = 100% 기준</div></div></div>
        <div class="table-wrap" id="ctable"></div></div>
      <div class="container"><div class="container-header"><h2>시스템 정보</h2></div><div class="container-body" id="sysinfo"></div></div>
    </div>`;
  $$('#rng button').forEach((b) => (b.onclick = () => { monRange = b.dataset.r; $$('#rng button').forEach((x) => x.classList.toggle('active', x === b)); drawHist(); }));
  $('#refresh').onclick = () => { drawCur(); drawHist(); };

  const drawCur = async () => {
    const c = await api('GET', '/api/admin/monitor/current');
    if (!alive() || !$('#tiles1')) return;
    const h = c.host;
    if (!h) { $('#tiles1').innerHTML = '<div class="text-muted">수집 대기 중…</div>'; return; }
    $('#tiles1').innerHTML = [
      metric('CPU 사용률', `${h.cpu.toFixed(1)}<small>% · ${c.system.cpus} vCPU</small>`, `load avg ${h.load1.toFixed(2)}`),
      metric('메모리', valUnit(fmtBytes(h.mem_used)), '', progressHtml(h.mem_used, h.mem_total)),
      metric('루트 디스크 (/)', valUnit(fmtBytes(h.disk_used)), '', progressHtml(h.disk_used, h.disk_total)),
      metric('실습 데이터 볼륨 (XFS)', valUnit(fmtBytes(h.data_used)), '', progressHtml(h.data_used, h.data_total)),
    ].join('');
    $('#tiles2').innerHTML = [
      metric('네트워크 수신', valUnit(fmtRate(h.rx_bps))),
      metric('네트워크 송신', valUnit(fmtRate(h.tx_bps))),
      metric('실행 중 컨테이너', `${h.running}<small>개</small>`),
      metric('활성 SSH 세션', `${h.ssh_total}`),
    ].join('');
    const list = Object.entries(c.containers).sort((a, b) => (b[1].cpu - a[1].cpu) || a[0].localeCompare(b[0]));
    $('#ccnt').textContent = `(${list.length})`;
    $('#ctable').innerHTML = list.length ? `<table class="table"><thead><tr><th>사용자</th><th>상태</th><th class="num">CPU</th><th>메모리</th><th>홈 디스크</th><th class="num">수신</th><th class="num">송신</th><th class="num">SSH</th></tr></thead><tbody>
      ${list.map(([n, x]) => `<tr><td><a href="/admin/instances/${n}"><strong>${n}</strong></a></td><td>${containerStatus(x.status)}</td>
        <td class="num">${x.status === 'running' ? fmtPct(x.cpu) : '—'}</td><td>${x.status === 'running' ? progressHtml(x.mem, x.mem_limit, fmtBytes(x.mem)) : '—'}</td>
        <td>${fmtBytes(x.home_used)}</td><td class="num">${x.status === 'running' ? fmtRate(x.rx_bps) : '—'}</td><td class="num">${x.status === 'running' ? fmtRate(x.tx_bps) : '—'}</td><td class="num">${x.ssh}</td></tr>`).join('')}
      </tbody></table>` : '<div class="table-empty"><strong>생성된 컨테이너가 없습니다</strong>인스턴스를 승인하면 여기에 표시됩니다.</div>';
    $('#sysinfo').innerHTML = `<div class="kv" style="--cols:4">
      ${kv('호스트 이름', `<span class="mono">${esc(c.system.hostname)}</span>`)}${kv('운영체제', esc(c.system.os))}
      ${kv('커널', `<span class="mono">${esc(c.system.kernel)}</span>`)}${kv('부팅 시각', fmtTime(c.system.boot_time))}
      ${Object.entries(c.system.image).map(([k, im]) => kv(IMAGES[k] || k, im.id ? `<span class="mono">${esc(im.name)}</span> · ${fmtBytes(im.size)} · ${fmtTime(im.created)}` : `<span class="badge orange">이미지 없음</span> <span class="mono">${esc(im.name)}</span>`)).join('')}
      ${kv('마지막 수집', fmtTime(c.ts))}</div>`;
  };
  const drawHist = async () => {
    const d = await api('GET', `/api/admin/monitor/history?range=${monRange}`);
    if (!alive() || !$('#mCpu')) return;
    const long = ['24h', '7d', '30d'].includes(monRange);
    const L = d.points.map((p) => tsLabel(p.t, long));
    const memTotal = Math.max(...d.points.map((p) => p.mem_total || 0)) || undefined;
    lineChart($('#mCpu'), { labels: L, datasets: [{ label: 'CPU', data: d.points.map((p) => p.cpu), fill: true }], yFmt: (v) => `${(+v).toFixed(0)}%`, yMax: 100 });
    lineChart($('#mMem'), { labels: L, datasets: [{ label: '사용', data: d.points.map((p) => p.mem_used), fill: true }], yFmt: (v) => fmtBytes(v, 0), yMax: memTotal });
    lineChart($('#mNet'), { labels: L, datasets: [{ label: '수신', data: d.points.map((p) => p.rx_bps) }, { label: '송신', data: d.points.map((p) => p.tx_bps) }], yFmt: (v) => fmtRate(v) });
    lineChart($('#mCnt'), { labels: L, datasets: [{ label: '실행 중 컨테이너', data: d.points.map((p) => p.running), stepped: true }, { label: 'SSH 세션', data: d.points.map((p) => p.ssh_total), stepped: true }], yFmt: (v) => (+v).toFixed(0), integer: true });
  };
  await Promise.all([drawCur(), drawHist()]);
  poll(() => { drawCur(); drawHist(); }, 30000);
}

/* =====================================================================
   Events
   ===================================================================== */
const EVENT_LABELS = {
  'auth.login': ['포털 로그인', 'info'], 'auth.login_failed': ['로그인 실패', 'err'], 'auth.logout': ['로그아웃', 'off'],
  'auth.access_request': ['승인 요청', 'warn'], 'auth.password_change': ['비밀번호 변경', 'info'],
  'ssh.login': ['SSH 접속', 'ok'], 'ssh.logout': ['SSH 종료', 'off'], 'ssh.failed': ['SSH 인증 실패', 'err'], 'ssh.scan': ['외부 스캔 (봇)', 'warn'],
  'container.start': ['컨테이너 시작', 'ok'], 'container.die': ['컨테이너 종료', 'off'], 'container.oom': ['메모리 초과(OOM)', 'err'],
  'proxy.add': ['배포 추가', 'info'], 'proxy.update': ['배포 포트 변경', 'info'], 'proxy.delete': ['배포 삭제', 'off'],
  'instance.start': ['학생 시작', 'info'], 'instance.restart': ['학생 재시작', 'info'],
  'system.start': ['콘솔 시작', 'info'], 'system.release': ['버전 배포', 'ok'], 'system.ssh_password_migration': ['SSH 비밀번호 분리 적용', 'info'],
};
function eventLabel(t) {
  if (EVENT_LABELS[t]) return EVENT_LABELS[t];
  if (t.startsWith('admin.')) {
    const k = t.slice(6).replace('.failed', '');
    const names = { update: '설정 변경', settings: '전역 설정', export: '데이터 내보내기', ports_assign: '내부 포트 일괄 지정', ports_public: '외부 포트 매핑', ports_check: '포트 점검', set_password: '로그인 비밀번호 재설정', default_password_change: '기본 비밀번호 변경', apply_defaults: '기본값 적용', security_toggle: '접속 차단 켜기/끄기', security_unban: '차단 해제', security_whitelist_add: '화이트리스트 추가', security_whitelist_remove: '화이트리스트 제외', security_blacklist_add: '블랙리스트 추가', security_blacklist_remove: '블랙리스트 해제',
      release_add: '버전 등록', release_update: '버전 수정', release_delete: '버전 삭제', period_add: '기간 등록', period_update: '기간 수정', period_delete: '기간 삭제' };
    return [`관리: ${ACTIONS[k]?.label || names[k] || k}${t.endsWith('.failed') ? ' 실패' : ''}`, t.endsWith('.failed') ? 'err' : 'warn'];
  }
  return [t, 'off'];
}
function eventDetail(d) {
  if (!d) return '';
  return Object.entries(d).map(([k, v]) => `<span class="text-muted">${esc(k)}</span>=${esc(typeof v === 'object' ? JSON.stringify(v) : v)}`).join(' &nbsp;');
}
function eventsTable(events, withUser = true) {
  if (!events.length) return '<div class="table-empty"><strong>기록된 이벤트가 없습니다</strong></div>';
  return `<table class="table"><thead><tr><th>시각 (KST)</th><th>유형</th>${withUser ? '<th>대상</th>' : ''}<th>수행자</th><th>IP</th><th>세부 정보</th></tr></thead><tbody>
    ${events.map((e) => { const [l, k] = eventLabel(e.type); return `<tr><td class="nowrap mono text-sm">${fmtTime(e.ts)}</td><td class="nowrap">${statusHtml(k, l)}</td>
      ${withUser ? `<td>${e.username && /^user\d\d$/.test(e.username) ? `<a href="/admin/instances/${e.username}">${e.username}</a>` : esc(e.username || '—')}</td>` : ''}
      <td>${esc(e.actor || '—')}</td><td class="mono text-sm muted">${esc(e.ip || '')}</td><td class="text-sm">${eventDetail(e.detail)}</td></tr>`; }).join('')}
  </tbody></table>`;
}

async function pageEvents(_, alive) {
  const params = new URLSearchParams(location.search);
  let type = params.get('type') || '', username = params.get('username') || '';
  let events = [];
  app.innerHTML = `${crumbs('관리 콘솔', '이벤트 로그')}
    ${pageHeader('이벤트 로그', '로그인, SSH 접속, 컨테이너, 배포, 관리 작업이 모두 기록됩니다. 기록은 삭제되지 않습니다.',
      `<button class="btn" id="csv">${ICONS.download}CSV 내보내기</button>`)}
    <div class="container">
      <div class="table-tools">
        <select class="input input-sm" id="type"><option value="">모든 유형</option><option value="auth.">인증 (포털)</option><option value="ssh.">SSH</option><option value="admin.">관리 작업</option><option value="container.">컨테이너</option><option value="proxy.">배포</option><option value="instance.">학생 작업</option><option value="system.">시스템</option></select>
        <select class="input input-sm" id="user"><option value="">모든 계정</option><option value="admin">admin</option>${Array.from({ length: 24 }, (_, i) => `user${String(i + 1).padStart(2, '0')}`).map((u) => `<option>${u}</option>`).join('')}</select>
        <span class="grow"></span><button class="btn btn-icon" id="refresh" title="새로고침">${ICONS.refresh}</button>
      </div>
      <div class="table-wrap" id="list"><div class="loading"><span class="spinner"></span></div></div>
      <div class="container-footer" style="text-align:center"><button class="btn" id="more" hidden>더 보기</button></div>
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
  app.innerHTML = `${crumbs('관리 콘솔', '활동 분석')}
    ${pageHeader('활동 분석', `실습 운영 데이터를 집계합니다${t.since ? ` · ${fmtTime(t.since).slice(0, 10)}부터 수집` : ''}. 원본 데이터는 내보내기로 받을 수 있습니다.`,
      `<div class="segmented" id="days">${[7, 30, 90].map((d) => `<button data-d="${d}" class="${anaDays === d ? 'active' : ''}">${d}일</button>`).join('')}</div>
       <button class="btn" id="csv">${ICONS.download}이벤트 CSV</button><button class="btn btn-primary" id="json">${ICONS.download}전체 데이터 (JSON)</button>`)}
    <div class="stack">
      <div class="grid grid-4">
        ${metric('포털 로그인', fmtNum(t.web_logins), `고유 학생 ${t.web_users}명`)}
        ${metric('SSH 접속', fmtNum(t.ssh_logins), `고유 계정 ${t.ssh_users}개 · 학생 인증 실패 ${fmtNum(t.ssh_failed)}회 · 봇 스캔 ${fmtNum(t.ssh_scans)}회`)}
        ${metric('배포 요청 수', fmtNum(t.proxy_requests), `전송량 ${fmtBytes(t.proxy_bytes)}`)}
        ${metric('최대 동시 실행', `${t.peak_running}<small>컨테이너</small>`, `최대 동시 SSH ${t.peak_ssh}세션`)}
      </div>
      <div class="grid grid-4">
        ${metric('관리 작업', fmtNum(t.admin_actions))}
        ${metric('인스턴스 초기화', fmtNum(t.resets))}
        ${metric('메모리 초과(OOM)', fmtNum(t.oom_kills))}
        ${metric('데이터 보존', '영구', '원시 지표 14일 · 시간별 집계 영구')}
      </div>
      <div class="grid grid-2">
        <div class="container"><div class="container-header"><h2 style="font-size:16px">일별 접속 (최근 ${anaDays}일)</h2></div><div class="container-body"><div class="chart-box lg"><canvas id="aDaily"></canvas></div></div></div>
        <div class="container"><div class="container-header"><h2 style="font-size:16px">일별 배포 요청 수</h2></div><div class="container-body"><div class="chart-box lg"><canvas id="aProxy"></canvas></div></div></div>
      </div>
      <div class="container"><div class="container-header"><div><h2 style="font-size:16px">시간대별 접속 분포</h2><div class="sub">포털 로그인 + SSH 접속, KST 기준</div></div></div>
        <div class="container-body"><div class="heat">${a.by_hour.map((n, h) => `<div title="${h}시: ${n}회" style="background:${n ? `rgba(0,115,187,${0.12 + 0.88 * n / maxHour})` : ''}"></div>`).join('')}</div>
        <div class="heat-axis">${a.by_hour.map((_, h) => `<span>${h % 3 === 0 ? h : ''}</span>`).join('')}</div></div></div>
      <div class="container"><div class="container-header"><h2>계정별 활동 <span class="counter">(${a.per_user.length})</span></h2></div>
        <div class="table-wrap"><table class="table"><thead><tr><th>사용자</th><th>승인</th><th class="num">포털 로그인</th><th class="num">SSH 접속</th><th class="num">배포 요청</th><th class="num">평균 CPU</th><th class="num">최대 메모리</th><th class="num">홈 사용량</th><th>마지막 SSH</th></tr></thead><tbody>
        ${a.per_user.map((u) => `<tr><td><a href="/admin/instances/${u.username}"><strong>${u.username}</strong></a></td><td>${u.approved ? '<span class="badge green">승인됨</span>' : '<span class="badge">미승인</span>'}</td>
          <td class="num">${fmtNum(u.web_logins)}</td><td class="num">${fmtNum(u.ssh_logins)}</td><td class="num">${fmtNum(u.proxy_requests)}</td>
          <td class="num">${fmtPct(u.avg_cpu)}</td><td class="num">${fmtBytes(u.peak_mem)}</td><td class="num">${fmtBytes(u.home_used)}</td><td class="muted nowrap">${fmtAgo(u.last_ssh_at)}</td></tr>`).join('')}
        </tbody></table></div></div>
    </div>`;
  const labels = a.daily.map((d) => new Date(d.day * 1000).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric' }));
  barChart($('#aDaily'), { labels, datasets: [{ label: '포털 로그인', data: a.daily.map((d) => d.web) }, { label: 'SSH 접속', data: a.daily.map((d) => d.ssh), color: '#ec7211' }] });
  barChart($('#aProxy'), { labels, datasets: [{ label: '요청 수', data: a.daily.map((d) => d.proxy), color: '#1d8102' }] });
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
  app.innerHTML = `${crumbs('관리 콘솔', '설정')}
    ${pageHeader('설정', '포털에 표시되는 접속 정보와 새 인스턴스의 기본 리소스를 설정합니다.')}
    <div class="stack" style="max-width:880px">
      <form class="container" id="brandForm">
        <div class="container-header"><div><h2>사이트 이름 · 로고</h2><div class="sub">상단 바, 페이지 제목, 브라우저 탭 아이콘, 학생 AI 환경 설명에 쓰입니다. 바꾼 뒤 페이지를 새로고침하면 반영됩니다.</div></div></div>
        <div class="container-body">
          <div class="form-row">
            <div class="field"><label>사이트 이름</label><input class="input" name="brand_name" maxlength="20" value="${esc(s.brand_name)}"><span class="hint">기본값 ${esc(s.brand_default)} (RWS_BRAND)</span></div>
            <div class="field"><label>로고</label>
              <div style="display:flex;align-items:center;gap:12px">
                <span class="brand-mark ${s.logo_url ? 'has-logo' : ''}" id="logoPrev" style="width:40px;height:40px;flex:none">${s.logo_url ? `<img src="${esc(s.logo_url)}" alt="">` : ICONS.logo}</span>
                <input type="file" id="logoFile" accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml,image/x-icon,.ico" hidden>
                <button class="btn" type="button" id="logoPick">이미지 선택…</button>
                <button class="btn btn-link" type="button" id="logoReset" ${s.logo_url ? '' : 'hidden'}>기본 로고로</button>
              </div>
              <span class="hint">정사각형 PNG·SVG 권장, ${s.logo_max_kb}KB 이하. 선택하면 바로 적용됩니다.</span></div>
          </div>
          <div class="form-actions"><button class="btn btn-primary" type="submit">저장</button></div>
        </div>
      </form>

      <form class="container" id="general">
        <div class="container-header"><div><h2>접속 정보</h2><div class="sub">학생 포털에 표시되는 값입니다.</div></div></div>
        <div class="container-body">
          <div class="form-row">
            <div class="field"><label>SSH 접속 호스트</label><input class="input" name="ssh_host" value="${esc(s.ssh_host)}"><span class="hint">ssh user01@<b>호스트</b> -p 포트 형태로 안내됩니다</span></div>
            <div class="field"><label>사이트 주소</label><input class="input" name="site_url" value="${esc(s.site_url)}"><span class="hint">배포 URL의 기준 주소</span></div>
          </div>
          <div class="field mt-4"><label>학생 공지</label><textarea class="input" name="notice" placeholder="학생 대시보드 상단에 표시할 공지 (비워두면 표시 안 함)">${esc(s.notice)}</textarea></div>
          <div class="form-actions"><button class="btn btn-primary" type="submit">저장</button></div>
        </div>
      </form>

      <div class="alert">${ICONS.info}<div class="alert-body">SSH 포트 매핑과 포워딩 점검은 <a href="/admin/ports">SSH 포트</a> 메뉴에서 관리합니다.</div></div>

      <form class="container" id="memForm">
        <div class="container-header"><div><h2>호스트 메모리</h2><div class="sub">계정별 메모리 한도를 나눠 줄 전체 수용량의 기준입니다. 수용량 = 호스트 메모리 − 예약 메모리.</div></div></div>
        <div class="container-body">
          <div class="form-row" style="--cols:3">
            <div class="field"><label>호스트 메모리 (MB)</label><input class="input" name="host_mem_mb" type="number" step="1024" min="0" value="${s.host_mem_mb || 0}"><span class="hint">0이면 자동 (커널 인식 ${s.detected_host_mem_mb}MB). VM 메모리 벌룬 등으로 실제보다 작게 보일 때 직접 입력하세요.</span></div>
            <div class="field"><label>호스트 예약 메모리 (MB)</label><input class="input" name="host_reserve_mb" type="number" step="128" min="0" value="${s.host_reserve_mb}"><span class="hint">OS·Docker·nginx·콘솔용으로 남겨 둘 메모리</span></div>
            <div class="field"><label>순간 허용량 (MB)</label><input class="input" name="mem_burst_mb" type="number" step="128" min="0" max="8192" value="${s.mem_burst_mb}"><span class="hint">계정 메모리 한도를 넘으면 이만큼까지 스왑을 써서 느려지기만 하고, 그것도 넘으면 종료됩니다. 0이면 한도에서 바로 종료. 저장하면 모든 인스턴스에 즉시 적용됩니다.</span></div>
          </div>
          <span class="hint" id="memCapHint">현재 수용량 ${s.mem_capacity_mb}MB</span>
          <div class="form-actions"><button class="btn btn-primary" type="submit">저장</button></div>
        </div>
      </form>

      <form class="container" id="defaults">
        <div class="container-header"><div><h2>기본 리소스</h2><div class="sub">아직 컨테이너가 만들어지지 않은 계정에 적용할 기본값입니다.</div></div></div>
        <div class="container-body">
          <div class="field"><label>기본 이미지</label><select class="input" name="default_image">${imageOptions(s.default_image)}</select><span class="hint">새로 만들어지는 컨테이너에 쓰입니다. 이미 있는 계정은 인스턴스 목록에서 선택 후 ‘이미지 변경’.</span></div>
          <div class="form-row mt-4" style="--cols:5">
            <div class="field"><label>vCPU</label><input class="input" name="default_cpus" type="number" step="0.25" value="${s.default_cpus}"></div>
            <div class="field"><label>메모리 (MB)</label><input class="input" name="default_mem_mb" type="number" step="64" value="${s.default_mem_mb}"><span class="hint">전 계정 균등 기준 ${s.fair_mem_mb}MB</span></div>
            <div class="field"><label>홈 용량 (MB)</label><input class="input" name="default_home_quota_mb" type="number" step="128" value="${s.default_home_quota_mb}"></div>
            <div class="field"><label>시스템 영역 (MB)</label><input class="input" name="default_rootfs_mb" type="number" step="128" value="${s.default_rootfs_mb}"></div>
            <div class="field"><label>기본 배포 포트</label><input class="input" name="default_proxy_port" type="number" value="${s.default_proxy_port}"></div>
          </div>
          <div class="form-actions"><button class="btn" type="button" id="applyDefaults">미생성 계정에 적용</button><button class="btn btn-primary" type="submit">저장</button></div>
        </div>
      </form>
    </div>`;
  const save = async (e, map) => {
    e.preventDefault();
    const f = new FormData(e.target), body = {};
    for (const [k, v] of f) body[k] = map?.[k] ? map[k](v) : v;
    try { await api('PUT', '/api/admin/settings', body); flash('success', '저장했습니다.'); } catch (err) { flash('error', err.message); }
  };
  $('#general').onsubmit = (e) => save(e);
  $('#brandForm').onsubmit = (e) => save(e);
  $('#logoPick').onclick = () => $('#logoFile').click();
  $('#logoFile').onchange = async () => {
    const file = $('#logoFile').files[0];
    if (!file) return;
    try {
      if (file.size > s.logo_max_kb * 1024) throw new Error(`로고 파일은 ${s.logo_max_kb}KB 이하여야 합니다.`);
      const res = await fetch('/api/admin/settings/logo', { method: 'POST', body: file, credentials: 'same-origin',
        headers: { 'X-CSRF-Token': CSRF, 'Content-Type': file.type || 'application/octet-stream' } });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.detail || `업로드 실패 (${res.status})`);
      $('#logoPrev').className = 'brand-mark has-logo';
      $('#logoPrev').innerHTML = `<img src="${esc(d.logo_url)}" alt="">`;
      $('#logoReset').hidden = false;
      flash('success', '로고를 바꿨습니다. 새로고침하면 상단 바와 탭 아이콘에 반영됩니다.');
    } catch (err) { flash('error', err.message); }
    $('#logoFile').value = '';
  };
  $('#logoReset').onclick = async () => {
    try {
      await api('DELETE', '/api/admin/settings/logo');
      $('#logoPrev').className = 'brand-mark'; $('#logoPrev').innerHTML = ICONS.logo; $('#logoReset').hidden = true;
      flash('success', '기본 로고로 되돌렸습니다.');
    } catch (err) { flash('error', err.message); }
  };
  const memHint = () => {
    const f = new FormData($('#memForm'));
    const host = Number(f.get('host_mem_mb')) || s.detected_host_mem_mb, cap = Math.max(0, host - Number(f.get('host_reserve_mb')));
    const warn = Number(f.get('host_mem_mb')) > s.detected_host_mem_mb
      ? ` · <span style="color:var(--error)">커널 인식(${s.detected_host_mem_mb}MB)보다 큽니다. 호스트가 메모리를 돌려주지 않으면 OOM이 날 수 있습니다.</span>` : '';
    $('#memCapHint').innerHTML = `수용량 ${cap}MB${warn}`;
  };
  $('#memForm').oninput = memHint; memHint();
  $('#memForm').onsubmit = (e) => save(e, { host_mem_mb: Number, host_reserve_mb: Number, mem_burst_mb: Number });
  $('#defaults').onsubmit = (e) => save(e, { default_cpus: Number, default_mem_mb: Number, default_home_quota_mb: Number, default_rootfs_mb: Number, default_proxy_port: Number });
  $('#applyDefaults').onclick = async () => {
    try { const r = await api('POST', '/api/admin/settings/apply-defaults'); flash('success', `${r.updated}개 계정에 기본값을 적용했습니다. (먼저 ‘저장’ 했는지 확인하세요)`); } catch (err) { flash('error', err.message); }
  };
}

/* =====================================================================
   Workspace images
   ===================================================================== */
const IMG_SOURCE = { builtin: '기본 제공', tag: '서버 이미지', pull: '레지스트리', upload: '업로드' };
const JOB_KIND = { tag: '서버 이미지 등록', pull: '레지스트리에서 받기', upload: '파일 업로드', build: '기본 이미지 빌드', deploy: 'nginx · systemd 적용' };
async function pageImages(_, alive) {
  let data = await api('GET', '/api/admin/images');
  if (!alive()) return;
  app.innerHTML = `${crumbs('관리 콘솔', '워크스페이스 이미지')}
    ${pageHeader('워크스페이스 이미지', '계정에 지정할 수 있는 Docker 이미지입니다. 추가한 이미지는 인스턴스 ‘이미지 변경’과 설정의 기본 이미지에서 고를 수 있습니다.',
      `<button class="btn btn-primary" id="imgAdd">${ICONS.plus}이미지 추가</button>`)}
    <div class="stack">
      <div id="imgJobs"></div>
      <div class="container">
        <div class="container-header"><div><h2>등록된 이미지 <span class="counter" id="imgCnt"></span></h2><div class="sub">사용 중이거나 기본 이미지로 지정된 이미지는 삭제할 수 없습니다.</div></div>
          <div class="actions"><button class="btn btn-icon" id="imgRefresh" title="새로고침">${ICONS.refresh}</button></div></div>
        <div class="table-wrap"><table class="table"><thead><tr><th>이름</th><th>Docker 이미지</th><th>AI 도구</th><th>추가 방식</th><th class="num">크기</th><th>검사</th><th class="num">사용 계정</th><th></th></tr></thead><tbody id="imgBody"></tbody></table></div>
      </div>
      <div class="alert">${ICONS.info}<div class="alert-body"><strong>이미지 조건</strong> — 포털이 컨테이너 안에서 계정을 만들고 SSH 를 관리하므로, 이미지는 <code>workspace/Dockerfile</code> 의 규칙을 따라야 합니다. 가장 쉬운 방법은 기본 이미지를 바탕으로 만드는 것입니다:
        <pre class="mono text-sm mt-2">FROM rws-workspace:basic
RUN apt-get update && apt-get install -y --no-install-recommends openjdk-17-jdk</pre>
        <details class="mt-2"><summary><strong>직접 만드는 이미지의 필수 조건</strong> (자세한 내용: <code>docs/workspace-image.md</code>)</summary>
        <ul style="margin:8px 0 0;padding-left:20px;display:flex;flex-direction:column;gap:4px">
          <li><strong>아키텍처</strong>: 서버와 같아야 함 (맥에서 빌드 시 <code>--platform linux/amd64</code>).</li>
          <li><strong>엔트리포인트</strong> (root 로, 시작할 때마다): <code>RWS_USER</code>·<code>RWS_UID</code> 로 계정 생성 (UID=GID, 홈 <code>/home/$RWS_USER</code>, bash, <code>sudo</code> 그룹) → 홈에 <code>/etc/skel</code> 복사 → <code>/etc/ssh/rws_keys/</code> 에 호스트 키 생성 → 마지막에 <code>exec /usr/sbin/sshd -D -e</code>.</li>
          <li><strong>sshd_config</strong>: <code>Port 22</code>, <code>HostKey /etc/ssh/rws_keys/…</code>, <code>PasswordAuthentication yes</code>, <code>UsePAM yes</code>, PID 파일 <code>/run/sshd.pid</code>. 포털이 맨 앞에 <code>AllowUsers</code> 등을 넣고 <code>sshd -t</code> 후 다시 읽게 합니다.</li>
          <li><strong>필수 프로그램</strong>: bash, sudo, chpasswd, tmux, python3, sed·mktemp·cmp·pgrep, openssh-server.</li>
          <li><strong>금지</strong>: <code>USER</code> 를 root 외로 변경, <code>/home</code> 에 미리 파일 넣기 (학생 디스크가 덮음 → <code>/etc/skel</code> 사용).</li>
          <li><strong>AI 도구</strong>: Codex CLI 가 든 이미지는 Codex, 아니면 Claude Code 로 지정 → 학생 시작 가이드가 바뀝니다.</li>
        </ul>
        <p class="text-sm text-muted mt-2">추가할 때 네트워크 없는 테스트 컨테이너로 위 조건과 SSH 보안 설정 적용을 실제로 검사하고, 통과한 이미지만 등록합니다.</p></details></div></div>
    </div>`;
  const draw = () => {
    $('#imgCnt').textContent = `(${data.images.length})`;
    $('#imgBody').innerHTML = data.images.map((im) => {
      const d = im.docker || {};
      const used = im.users.length;
      const check = im.builtin && im.check_ok == null ? '<span class="muted">—</span>'
        : im.check_ok ? `<span class="badge green" title="${esc(im.check_msg || '')} · ${fmtTime(im.checked_at)}">통과</span>`
        : `<span class="badge red" title="${esc(im.check_msg || '')}">실패</span>`;
      return `<tr>
        <td><strong>${esc(im.label)}</strong><div class="text-sm muted mono">${esc(im.key)}</div>${im.is_default ? '<span class="badge blue mt-2">새 계정 기본</span>' : ''}</td>
        <td class="mono text-sm">${esc(im.ref)}${d.id ? `<div class="muted">${esc(d.id)} · ${fmtTime(d.created)}</div>` : '<div><span class="badge orange">서버에 없음</span></div>'}</td>
        <td>${esc(data.tools[im.tool] || im.tool)}</td>
        <td>${esc(IMG_SOURCE[im.source] || im.source)}</td>
        <td class="num">${d.size ? fmtBytes(d.size) : '—'}</td>
        <td>${check}</td>
        <td class="num" title="${esc(im.users.join(', '))}">${used || '<span class="muted">0</span>'}</td>
        <td class="nowrap">${im.is_default ? '' : `<button class="btn btn-sm" data-default="${esc(im.key)}" ${d.id ? '' : 'disabled title="서버에 없는 이미지는 기본으로 지정할 수 없습니다"'}>기본으로 지정</button> `}<button class="btn btn-sm" data-edit="${esc(im.key)}">편집</button> <button class="btn btn-sm" data-check="${esc(im.key)}">검사</button>${im.builtin ? '' : ` <button class="btn btn-sm btn-danger" data-del="${esc(im.key)}" ${used || im.is_default ? 'disabled' : ''}>삭제</button>`}</td>
      </tr>`;
    }).join('');
    const active = data.jobs.filter((j) => j.status === 'running' || (j.finished && Date.now() / 1000 - j.finished < 600));
    $('#imgJobs').innerHTML = active.length ? `<div class="container"><div class="container-header"><div><h2>진행 중인 작업</h2><div class="sub">5초마다 자동 갱신 · 끝난 작업은 10분 동안 표시</div></div></div>
      <div class="table-wrap"><table class="table"><thead><tr><th>이미지</th><th>작업</th><th>상태</th><th>내용</th><th>시작</th></tr></thead><tbody>
      ${active.map((j) => `<tr><td class="mono">${esc(j.key)}</td><td>${esc(JOB_KIND[j.kind] || j.kind)}</td>
        <td>${j.status === 'running' ? '<span class="badge blue"><span class="spinner"></span> 진행 중</span>' : j.status === 'done' ? '<span class="badge green">완료</span>' : '<span class="badge red">실패</span>'}</td>
        <td class="text-sm" style="max-width:520px;white-space:pre-wrap">${esc(j.message)}</td><td class="nowrap">${fmtTime(j.started)}</td></tr>`).join('')}
      </tbody></table></div></div>` : '';
    $$('[data-default]').forEach((b) => (b.onclick = async () => {
      const im = data.images.find((x) => x.key === b.dataset.default);
      const ok = await modal({ title: `기본 이미지 지정 — ${im.label}`, confirmText: '기본으로 지정',
        body: `<p><code>${esc(im.key)}</code> 를 새 계정의 기본 이미지로 지정합니다. 이미 만들어진 인스턴스는 바뀌지 않습니다. 기존 계정까지 바꾸려면 인스턴스 목록에서 계정을 선택하고 ‘이미지 변경’을 쓰세요.</p>`,
        onConfirm: () => api('PUT', '/api/admin/settings', { default_image: im.key }) });
      if (ok) { flash('success', `${im.label}: 새 계정 기본 이미지로 지정했습니다.`); refresh(); }
    }));
    $$('[data-edit]').forEach((b) => (b.onclick = () => editImage(data.images.find((x) => x.key === b.dataset.edit))));
    $$('[data-check]').forEach((b) => (b.onclick = async () => {
      b.disabled = true; b.innerHTML = '<span class="spinner"></span>검사';
      try { const r = await api('POST', `/api/admin/images/${b.dataset.check}/check`); flash(r.ok ? 'success' : 'error', `${b.dataset.check}: ${r.message}`, r.ok ? 4000 : 10000); }
      catch (e) { flash('error', e.message, 8000); }
      refresh();
    }));
    $$('[data-del]').forEach((b) => (b.onclick = async () => {
      const im = data.images.find((x) => x.key === b.dataset.del);
      const ok = await modal({ title: `이미지 삭제 — ${im.label}`, danger: true, confirmText: '삭제',
        body: `<p>목록에서 <code>${esc(im.key)}</code> 를 지웁니다.${im.ref.startsWith('rws-custom:') ? ' 포털이 받아 둔 Docker 이미지도 함께 삭제됩니다.' : ' 서버의 Docker 이미지 <code>' + esc(im.ref) + '</code> 는 남겨 둡니다.'}</p>`,
        onConfirm: () => api('DELETE', `/api/admin/images/${im.key}`) });
      if (ok) { flash('success', '삭제했습니다.'); await loadImages(); refresh(); }
    }));
  };
  const editImage = (im) => modal({
    title: `이미지 편집 — ${im.key}`, confirmText: '저장',
    body: `<div class="field"><label>표시 이름</label><input class="input" id="imLabel" maxlength="40" value="${esc(im.label)}"></div>
      <div class="field mt-4"><label>AI 도구</label><select class="input" id="imTool">${Object.entries(data.tools).map(([k, l]) => `<option value="${k}" ${k === im.tool ? 'selected' : ''}>${l}</option>`).join('')}</select><span class="hint">학생 포털의 시작 가이드와 AI 환경 설명(AGENTS.md 등)이 이 도구 기준으로 표시됩니다.</span></div>`,
    onConfirm: async () => {
      await api('PATCH', `/api/admin/images/${im.key}`, { label: $('#imLabel').value, tool: $('#imTool').value });
      flash('success', '저장했습니다.'); await loadImages(); refresh();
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
    tag: '이 서버에서 <code>sudo docker build -t 이름:태그 .</code> 로 만든 이미지의 이름을 입력합니다. 같은 이름으로 다시 빌드하면 이후 재생성되는 컨테이너부터 새 이미지가 쓰입니다.',
    pull: 'Docker Hub, ghcr.io 등 레지스트리 주소를 입력하면 서버가 직접 받아옵니다. 비공개 레지스트리는 서버에서 먼저 <code>sudo docker login</code> 을 해 두세요.',
    upload: `<code>docker save 이름:태그 | gzip &gt; image.tar.gz</code> 로 만든 파일을 올립니다 (최대 ${data.upload_max_mb}MB, 이미지 1개). 큰 파일은 서버 태그나 레지스트리 방식이 더 빠르고 안정적입니다.`,
  };
  const done = modal({
    title: '워크스페이스 이미지 추가', confirmText: '추가',
    body: `<div class="segmented" id="imSrc">${[['tag', '서버 이미지'], ['pull', '레지스트리'], ['upload', '파일 업로드']].map(([k, l]) => `<button type="button" data-s="${k}" class="${k === src ? 'active' : ''}">${l}</button>`).join('')}</div>
      <p class="text-sm text-muted mt-2" id="imHint">${hint[src]}</p>
      <div class="form-row mt-4">
        <div class="field"><label>키</label><input class="input mono" id="imKey" placeholder="web-dev" maxlength="24" autocomplete="off"><span class="hint">영문 소문자·숫자·하이픈, 나중에 바꿀 수 없음</span></div>
        <div class="field"><label>표시 이름</label><input class="input" id="imLabel" placeholder="웹 개발 (Java 포함)" maxlength="40"></div>
      </div>
      <div class="field mt-4"><label>AI 도구</label><select class="input" id="imTool">${Object.entries(data.tools).map(([k, l]) => `<option value="${k}" ${k === 'claude' ? 'selected' : ''}>${l}</option>`).join('')}</select><span class="hint">학생 포털의 시작 가이드에 쓰입니다. Codex CLI 가 들어 있는 이미지면 Codex 를 고르세요.</span></div>
      <div class="field mt-4" id="imRefF"><label id="imRefL">Docker 이미지 이름</label><input class="input mono" id="imRef" placeholder="my-workspace:latest" autocomplete="off"></div>
      <div class="field mt-4" id="imFileF" hidden><label>이미지 파일</label><input class="input" id="imFile" type="file" accept=".tar,.gz,.tgz,application/x-tar,application/gzip">
        <div class="progress mt-2" id="imProg" hidden><div class="progress-bar" style="width:0%"></div></div><span class="hint" id="imProgT"></span></div>`,
    onConfirm: async (bd) => {
      const key = $('#imKey', bd).value.trim(), label = $('#imLabel', bd).value.trim(), tool = $('#imTool', bd).value;
      if (src === 'upload') {
        const file = $('#imFile', bd).files[0];
        if (!file) throw new Error('파일을 선택하세요.');
        if (file.size > data.upload_max_mb * 1024 * 1024) throw new Error(`파일이 너무 큽니다 (최대 ${data.upload_max_mb}MB).`);
        await uploadImage(file, { key, label, tool }, bd);
        flash('info', `${key}: 업로드 완료. 불러오기와 검사가 진행 중입니다.`);
      } else {
        await api('POST', '/api/admin/images', { source: src, key, label, tool, ref: $('#imRef', bd).value.trim() });
        flash('info', `${key}: ${src === 'pull' ? '받기' : '등록'} 작업을 시작했습니다. 검사가 끝나면 목록에 나타납니다.`);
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
    $('#imRefL', bd).textContent = src === 'pull' ? '레지스트리 주소' : 'Docker 이미지 이름';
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
      else reject(new Error(d.detail || (xhr.status === 413 ? '파일이 서버 업로드 한도보다 큽니다 (nginx client_max_body_size).' : `업로드 실패 (${xhr.status})`)));
    };
    xhr.onerror = () => reject(new Error('업로드 중 연결이 끊어졌습니다.'));
    xhr.send(file);
  });
}

/* =====================================================================
   First-run setup / health checklist
   ===================================================================== */
const SETUP_GROUPS = { server: '서버', address: '주소 · HTTPS', accounts: '계정 · 표시', ssh: 'SSH 포트' };
const SETUP_STATUS = { ok: ['ok', '정상'], warn: ['warn', '확인 필요'], fail: ['err', '조치 필요'], info: ['info', '참고'] };
async function pageSetup(_, alive) {
  let data = await api('GET', '/api/admin/setup');
  if (!alive()) return;
  app.innerHTML = `${crumbs('관리 콘솔', '초기 설정')}
    ${pageHeader('초기 설정', '서버에 설치한 뒤 이 페이지에서 남은 설정을 끝내세요. 각 항목의 버튼으로 바로 고칠 수 있고, 서버에서 직접 해야 하는 일은 문서 위치를 안내합니다.',
      `<button class="btn btn-icon" id="suRefresh" title="다시 점검">${ICONS.refresh}</button>`)}
    <div class="stack" style="max-width:1080px">
      <div class="grid grid-4" id="suTiles"></div>
      <div id="suJobs"></div>
      <form class="container" id="setupForm">
        <div class="container-header"><div><h2>기본 정보</h2><div class="sub">학생에게 안내되는 주소와 첫 로그인 비밀번호입니다. 각 칸을 바꾸고 저장하세요.</div></div></div>
        <div class="container-body">
          <div class="form-row">
            <div class="field"><label>사이트 주소</label><input class="input" name="site_url" placeholder="https://lab.example.com"><span class="hint" id="suUrlHint"></span></div>
            <div class="field"><label>SSH 접속 호스트</label><input class="input" name="ssh_host" placeholder="lab.example.com"><span class="hint">ssh user01@<b>호스트</b> -p 포트 로 안내됩니다. 보통 사이트 주소의 도메인과 같습니다.</span></div>
          </div>
          <div class="form-row mt-4">
            <div class="field"><label>사이트 이름</label><input class="input" name="brand_name" maxlength="20"><span class="hint">로고는 <a href="/admin/settings">설정</a>에서 올립니다.</span></div>
            <div class="field"><label>학생 기본 비밀번호</label><input class="input mono" name="default_password" autocomplete="off"><span class="hint">새 계정·‘비밀번호 초기화’에 쓰이고 첫 로그인 때 학생이 바꿉니다. 바꾸면 아직 기본값을 쓰는 계정도 새 값으로 옮겨집니다.</span></div>
          </div>
          <div class="form-actions"><button class="btn btn-primary" type="submit">저장</button></div>
        </div>
      </form>
      <div id="suGroups" class="stack"></div>
      <div class="container"><div class="container-header"><div><h2>서버 설정값 (.env)</h2><div class="sub">이 값들은 서버의 <code>.env</code> 에서만 바꿀 수 있고, 바꾼 뒤 <code>sudo scripts/render-deploy.sh --install && sudo systemctl restart rws</code> 가 필요합니다. 자세한 내용: <code>docs/install.md</code></div></div></div>
        <div class="container-body"><div class="kv" style="--cols:4" id="suEnv"></div></div></div>
    </div>`;
  const f = $('#setupForm');
  const fill = () => { for (const [k, v] of Object.entries(data.form)) if (f.elements[k]) f.elements[k].value = v ?? ''; };
  const draw = () => {
    const c = data.checks;
    const n = (st) => c.filter((x) => x.status === st).length;
    $('#suTiles').innerHTML = [
      metric('조치 필요', `${n('fail')}<small>개</small>`, n('fail') ? '먼저 해결하세요' : '없음'),
      metric('확인 필요', `${n('warn')}<small>개</small>`),
      metric('정상', `${n('ok')}<small>개</small>`),
      metric('지금 접속', `<span style="display:block;font-size:18px;line-height:26px;overflow-wrap:anywhere">${esc(data.request.scheme)}://${esc(data.request.host)}</span>`),
    ].join('');
    $('#suUrlHint').innerHTML = `지금 접속한 주소: <code>${esc(data.request.scheme)}://${esc(data.request.host)}</code> <a href="#" id="suUseCur">이 주소 쓰기</a>`;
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
          <td class="text-sm">${esc(x.detail)}${x.doc ? ` <span class="muted">· 문서 <code>${esc(x.doc)}</code></span>` : ''}</td>
          <td class="nowrap" style="text-align:right">${x.fix ? `<button class="btn btn-sm ${x.fix.secondary ? '' : 'btn-primary'}" data-fix="${esc(x.fix.action)}">${esc(x.fix.label)}</button>` : ''}
            ${x.link ? (x.link.startsWith('#') ? `<a class="btn btn-sm btn-link" href="${x.link}" data-scroll>입력</a>` : `<a class="btn btn-sm btn-link" href="${x.link}">열기</a>`) : ''}</td>
        </tr>`).join('')}</tbody></table></div></div>`;
    }).join('');
    const active = data.jobs.filter((j) => j.status === 'running' || (j.finished && Date.now() / 1000 - j.finished < 900));
    $('#suJobs').innerHTML = active.length ? `<div class="container"><div class="container-header"><div><h2>진행 중인 작업</h2></div></div><div class="table-wrap"><table class="table"><tbody>
      ${active.map((j) => `<tr><td style="width:200px"><strong>${j.kind === 'build' ? '이미지 빌드' : 'nginx · systemd 적용'}</strong></td>
        <td class="nowrap" style="width:120px">${j.status === 'running' ? statusHtml('busy', '진행 중') : j.status === 'done' ? statusHtml('ok', '완료') : statusHtml('err', '실패')}</td>
        <td class="text-sm" style="white-space:pre-wrap">${esc(j.message)}</td><td class="nowrap">${fmtTime(j.started)}</td></tr>`).join('')}</tbody></table></div></div>` : '';
    $$('[data-scroll]').forEach((a) => (a.onclick = (e) => { e.preventDefault(); $('#setupForm').scrollIntoView({ behavior: 'smooth' }); }));
    $$('[data-fix]').forEach((b) => (b.onclick = async () => {
      const action = b.dataset.fix;
      if (action === 'build_images' && !(await modal({ title: '기본 이미지 빌드', confirmText: '빌드 시작',
        body: '<p><code>rws-workspace:basic</code> 과 <code>rws-workspace:codex</code> 를 이 서버에서 빌드합니다. 10분 정도 걸리고 그동안 서버가 바빠집니다. 이미 실행 중인 학생 컨테이너는 그대로이고, 다음에 다시 만들어질 때 새 이미지가 쓰입니다.</p>' }))) return;
      if (action === 'install_deploy' && !(await modal({ title: 'nginx · systemd 설정 적용', confirmText: '적용',
        body: '<p>현재 <code>.env</code> 값으로 nginx 사이트 설정과 systemd 유닛을 다시 만들어 설치합니다. <code>nginx -t</code> 검사에 실패하면 이전 파일로 되돌리고, 통과하면 nginx 를 다시 읽습니다 (접속은 끊기지 않음). 포트를 바꿨다면 적용 후 제어 서버도 재시작해야 합니다.</p>' }))) return;
      b.disabled = true;
      try {
        const r = await api('POST', '/api/admin/setup/fix', { action });
        flash(r.job ? 'info' : 'success', r.job ? '작업을 시작했습니다. 진행 상황이 위에 표시됩니다.' : '적용했습니다.');
      } catch (e) { flash('error', e.message, 8000); }
      refresh();
    }));
  };
  const e = data.env;
  $('#suEnv').innerHTML = [kv('학생 계정 수', `${e.user_count}개 <span class="muted">RWS_USER_COUNT</span>`), kv('제어 서버 포트', `${e.port} <span class="muted">RWS_PORT</span>`),
    kv('데이터 볼륨', `<span class="mono">${esc(e.data_mount)}</span>`), kv('Secure 쿠키', `${esc(e.cookie_mode)} <span class="muted">RWS_COOKIE_SECURE</span>`)].join('');
  const refresh = async () => { const d = await api('GET', '/api/admin/setup'); if (!alive()) return; data = d; draw(); };
  fill(); draw();
  f.onsubmit = async (ev) => {
    ev.preventDefault();
    const v = Object.fromEntries(new FormData(f));
    try {
      if (!/^https?:\/\//.test(v.site_url)) throw new Error('사이트 주소는 http:// 또는 https:// 로 시작해야 합니다.');
      await api('PUT', '/api/admin/settings', { site_url: v.site_url.replace(/\/+$/, ''), ssh_host: v.ssh_host, brand_name: v.brand_name });
      let msg = '저장했습니다.';
      if (v.default_password !== data.form.default_password) {
        const r = await api('POST', '/api/admin/settings/default-password', { password: v.default_password });
        if (r.moved) msg += ` 기본 비밀번호를 쓰던 ${r.moved}개 계정도 새 값으로 바꿨습니다.`;
      }
      flash('success', msg);
      await refresh(); fill();
    } catch (err) { flash('error', err.message, 8000); }
  };
  $('#suRefresh').onclick = () => refresh().catch((err) => flash('error', err.message));
  poll(() => { if (data.jobs.some((j) => j.status === 'running')) refresh(); }, 5000);
}

loadImages().finally(() => navigate(location.pathname + location.search, false));
