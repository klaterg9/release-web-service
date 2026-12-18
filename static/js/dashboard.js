/* Student dashboard. */
let state = null;
let showPw = false;
// Collapsible cards (<details id=…>) start closed; remembered so the 15s re-render keeps them open.
const openCards = new Set();

renderShell({
  user: '', role: 'user', title: tx('실습 포털'),
  nav: {
    title: tx('내 실습 서버'),
    items: [
      { key: 'overview', href: '#overview', icon: 'server', label: tx('인스턴스 요약') },
      { key: 'connect', href: '#connect', icon: 'terminal', label: tx('SSH 접속 정보') },
      { key: 'codex', href: '#codex', icon: 'key', label: tx('접속·AI 도구 가이드') },
      { key: 'deploy', href: '#deploy', icon: 'globe', label: tx('배포 (리버스 프록시)') },
      { key: 'agent', href: '#agent', icon: 'terminal', label: tx('AI 코딩 도구 프롬프트') },
      { key: 'env', href: '#env', icon: 'book', label: tx('서버 기본 환경') },
      { divider: true },
      { key: 'releases', href: '/releases', icon: 'list', label: tx('배포 중인 사이트 보기'), external: true },
      { key: 'password', href: '/password', icon: 'key', label: tx('로그인 비밀번호 변경') },
    ],
  },
});

async function load() {
  try {
    state = await api('GET', '/api/me/overview');
    $('.nav-user .label').textContent = state.username;
    render();
  } catch (e) {
    $('#app').innerHTML = `<div class="alert error">${ICONS.alert}<div class="alert-body">${esc(e.message)}</div></div>`;
  }
}

function header(title, statusHtml, actions = '') {
  return `<div class="breadcrumbs">${tx('<span>{0}</span><span class="sep">›</span><span>내 실습 서버</span><span class="sep">›</span><span>{1}</span>', esc(BRAND), esc(state.username))}</div>
    <div class="page-header"><div><div class="title-row"><h1>${esc(title)}</h1>${statusHtml}</div>
    <p class="desc">${tx('바이브 코딩 실습용 개인 리눅스 서버입니다.')}</p></div><div class="actions">${actions}</div></div>`;
}

function notice() {
  return state.notice ? `<div class="alert">${ICONS.info}<div class="alert-body"><div class="alert-title">${tx('공지')}</div><div style="white-space:pre-wrap">${esc(state.notice)}</div></div></div>` : '';
}

function render() {
  if (!state.approved) return renderPending();
  const i = state.instance;
  const running = i.container.status === 'running';
  const actions = `<button class="btn btn-icon" id="refresh" title="${tx('새로고침')}">${ICONS.refresh}</button>` +
    (running ? `<button class="btn" id="restart">${tx('재시작')}</button>` : `<button class="btn btn-primary" id="start">${tx('인스턴스 시작')}</button>`);
  const homePct = i.usage.home_used / (i.resources.home_quota_mb * 1048576) * 100;

  $('#app').innerHTML = `${header(i.username, `${containerStatus(i.container.status, i.busy)}<span class="badge ${i.tool === 'codex' ? 'blue' : ''}">${esc(i.image === 'codex' ? tx('Codex 이미지') : i.image === 'basic' ? tx('기본 이미지') : (i.images[i.image] || i.image))}</span>`, actions)}
  <div class="stack">
    ${notice()}
    ${!running ? `<div class="alert warning">${ICONS.alert}<div class="alert-body"><div class="alert-title">${tx('인스턴스가 실행 중이 아닙니다')}</div><div>${tx('‘인스턴스 시작’을 누르면 서버가 켜집니다. 문제가 계속되면 관리자에게 문의하세요.')}</div></div></div>` : ''}
    ${homePct >= 90 ? `<div class="alert error">${ICONS.alert}<div class="alert-body"><div class="alert-title">${tx('디스크 용량이 거의 찼습니다')}</div><div>${tx('홈 디렉터리 사용량이 {0}% 입니다. <code>du -sh ~/* ~/.[!.]* | sort -h</code> 로 큰 파일을 찾아 정리하세요. (node_modules, .cache 등)', homePct.toFixed(0))}</div></div></div>` : ''}

    <div class="grid grid-4">
      <div class="container metric"><div class="metric-label">${tx('CPU 사용률')}</div><div class="metric-value">${(i.usage.cpu || 0).toFixed(1)}<small>% / ${i.resources.cpus} vCPU</small></div><div class="metric-sub">1 vCPU = 100%</div></div>
      <div class="container metric"><div class="metric-label">${tx('메모리')}</div><div class="metric-value">${fmtBytes(i.usage.mem).split(' ')[0]}<small>${fmtBytes(i.usage.mem).split(' ')[1] || ''} / ${fmtBytes(i.resources.mem_mb * 1048576, 0)}</small></div>${progressHtml(i.usage.mem, i.resources.mem_mb * 1048576, ' ')}</div>
      <div class="container metric"><div class="metric-label">${tx('홈 디스크')}</div><div class="metric-value">${fmtBytes(i.usage.home_used).split(' ')[0]}<small>${fmtBytes(i.usage.home_used).split(' ')[1] || ''} / ${fmtBytes(i.resources.home_quota_mb * 1048576, 0)}</small></div>${progressHtml(i.usage.home_used, i.resources.home_quota_mb * 1048576, ' ')}</div>
      <div class="container metric"><div class="metric-label">${tx('활성 SSH 세션')}</div><div class="metric-value">${i.usage.ssh || 0}</div><div class="metric-sub">${tx('마지막 SSH 접속')} ${fmtAgo(i.last_ssh_at)}</div></div>
    </div>

    <section class="container" id="overview">
      <div class="container-header"><h2>${tx('인스턴스 요약')}</h2></div>
      <div class="container-body"><div class="kv-cols" style="--cols:3">
        <div class="kv-col">
          ${kv(tx('인스턴스 ID'), `<span class="mono">${esc(i.container.id || '—')}</span>`)}
          ${kv(tx('인스턴스 상태'), containerStatus(i.container.status, i.busy))}
          ${kv(tx('가동 시간'), running ? fmtDuration(i.container.started_at) : '—')}
        </div>
        <div class="kv-col">
          ${kv(tx('호스트 이름'), `<span class="mono">${esc(i.username)}</span>`)}
          ${kv(tx('프라이빗 IP 주소'), `<span class="mono">${esc(i.private_ip)}</span>`)}
          ${kv(tx('이미지'), esc(i.images[i.image] || i.image) + '<div class="text-sm text-muted">Ubuntu 22.04 · Node.js 22 · Python 3.10</div>')}
        </div>
        <div class="kv-col">
          ${kv(tx('vCPU / 메모리'), `${i.resources.cpus} vCPU · ${fmtBytes(i.resources.mem_mb * 1048576, 0)}`)}
          ${kv(tx('홈 디렉터리 용량'), `<span class="mono">/home/${esc(i.username)}</span> · ${fmtBytes(i.resources.home_quota_mb * 1048576, 0)}`)}
          ${kv(tx('시스템 영역 (apt 등)'), fmtBytes(i.resources.rootfs_mb * 1048576, 0) + tx(' <span class="text-muted text-sm">· 초기화 시 삭제</span>'))}
        </div>
      </div></div>
    </section>

    <section class="container" id="connect">
      <div class="container-header"><div><h2>${tx('SSH 접속 정보')}</h2><div class="sub">${tx('아래 <a href="#codex">{0}</a>를 순서대로 따라 하세요.', i.tool === 'codex' ? tx('Codex 연결 가이드') : tx('Claude Code 시작 가이드'))}</div></div></div>
      <div class="container-body">
        ${i.ssh.command ? `<div class="field"><label>${tx('접속 명령어')}</label>${codeBox(i.ssh.command, true)}</div>` : `<div class="alert warning">${ICONS.alert}<div class="alert-body"><div class="alert-title">${tx('SSH 포트가 아직 지정되지 않았습니다')}</div><div>${tx('관리자가 접속 포트를 지정하면 여기에 접속 명령어가 표시됩니다.')}</div></div></div>`}
        <div class="kv kv-conn mt-5">
          ${kv(tx('호스트'), `<span class="mono">${esc(i.ssh.host)}</span>${copyBtn(i.ssh.host)}`)}
          ${kv(tx('포트'), i.ssh.port ? `<span class="mono">${i.ssh.port}</span>${copyBtn(String(i.ssh.port))}` : tx('<span class="text-muted">미지정</span>'))}
          ${kv(tx('사용자 이름'), `<span class="mono">${esc(i.ssh.user)}</span>${copyBtn(i.ssh.user)}`)}
          ${kv(tx('SSH 비밀번호'), `<span class="mono" id="pw">${showPw ? esc(i.ssh_password) : '••••-••••-••••'}</span><button class="inline-copy" id="pwToggle" title="${tx('표시/숨기기')}">${showPw ? ICONS.eyeOff : ICONS.eye}</button>${copyBtn(i.ssh_password)}`)}
        </div>
        <p class="text-muted text-sm mt-3">${tx('SSH 비밀번호는 자동 생성된 값으로, 포털 로그인 비밀번호와 별개입니다. 포털 로그인 비밀번호는 왼쪽 메뉴의 ‘로그인 비밀번호 변경’에서 바꿀 수 있습니다. SSH 비밀번호를 잊었거나 노출되었다면 관리자에게 재발급을 요청하세요.')}</p>
      </div>
    </section>

    ${codexSection(i)}

    ${deploySection(i, running)}

    ${agentSection(i)}

    ${envSection(i)}
  </div>`;

  bind();
}

function kv(label, value) {
  return `<div class="kv-item"><div class="kv-label">${esc(label)}</div><div class="kv-value">${value}</div></div>`;
}

const osTab = /Win/.test(navigator.platform) ? 'win' : 'unix';
let keyTab = (() => { try { return localStorage.getItem('rws-keytab') || osTab; } catch { return osTab; } })();
// Codex guide: 'cli' = SSH with the password and use Codex in the terminal (fastest),
// 'app' = SSH key + config so the Codex desktop app can connect.
let guideMode = (() => { try { return localStorage.getItem('rws-guidemode') || 'cli'; } catch { return 'cli'; } })();

function codexSection(i) {
  const u = i.username, host = i.ssh.host, port = i.ssh.port;
  const alias = `rws-${u}`, key = `rws_${u}`;
  const remote = 'mkdir -p ~/.ssh && chmod 700 ~/.ssh && cat >> ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys';
  const cfg = `Host ${alias}\n  HostName ${host}\n  Port ${port}\n  User ${u}\n  IdentityFile ~/.ssh/${key}`;
  // where: badge telling students which machine/app runs the step (PC vs. server mix-ups were common).
  const step = (where, title, desc, code, extra = '') => `<li><div><h4>${title} <span class="badge ${where.startsWith(tx('서버')) ? 'orange' : 'blue'}">${where}</span></h4>${desc ? `<p>${desc}</p>` : ''}${code ? codeBox(code, true) : ''}${extra}</div></li>`;
  const row = (label, value, hint = '') => `<tr><th>${label}</th><td><span class="mono">${esc(value)}</span>${copyBtn(value)}${hint ? `<div class="text-sm muted">${hint}</div>` : ''}</td></tr>`;
  // Values a step needs, repeated in place so nobody has to scroll back to the connection section.
  const inlineInfo = (rows) => `<div class="keyinfo keyinfo-inline mt-3"><table class="kv-table">${rows}</table></div>`;
  const pwRow = `<tr><th>${tx('SSH 비밀번호')}</th><td><span class="mono">••••-••••-••••</span>${copyBtn(i.ssh_password)}</td></tr>`;
  const pcInfo = (os) => {
    const win = os === 'win';
    const dir = win ? '%USERPROFILE%\\.ssh' : '~/.ssh';
    const sep = win ? '\\' : '/';
    return `<div class="keyinfo mt-5">
      <div class="keyinfo-title">${tx('{0}연결 정보 <span class="text-muted">— 프로그램이 호스트를 직접 입력하라고 하면 이 값을 쓰세요</span>', ICONS.key)}</div>
      <table class="kv-table">
        ${row(tx('호스트 별칭 (Host)'), alias, tx('3단계를 마치면 이 이름만으로 접속·선택할 수 있습니다'))}
        ${row('HostName', host)}${row('Port', String(port))}${row('User', u)}
        ${row(tx('개인 키 (IdentityFile)'), `${dir}${sep}${key}`, win ? tx('예: <code>C:\\Users\\내이름\\.ssh\\') + key + tx('</code> · 전체 경로는 아래 명령으로 확인') : tx('전체 경로는 아래 명령으로 확인 (예: <code>/Users/내이름/.ssh/') + key + '</code>)')}
        ${row(tx('공개 키'), `${dir}${sep}${key}.pub`, tx('서버에 등록하는 파일 (공유해도 안전)'))}
        ${row(tx('SSH 설정 파일'), `${dir}${sep}config`)}
        ${row(tx('작업 폴더 (서버)'), `/home/${u}`)}
      </table>
      <p class="mt-3 text-sm">${tx('아래 명령은 <strong>개인 키 파일의 전체 경로</strong>를 보여 줍니다. 프로그램이 키 파일(IdentityFile) 경로를 물으면 출력된 경로를 그대로 붙여넣으세요.')}</p>
      ${codeBox(keyPathCmd(os))}
    </div>`;
  };
  const codex = i.tool === 'codex';
  // Shown under the login step; data-keep keeps it open across the 15s re-render.
  const deviceHelp = `<details class="faq mt-3" data-keep="faq-device"${openCards.has('faq-device') ? ' open' : ''}>
      <summary>${tx('혹시 <strong>‘Codex, Excel, PowerPoint 및 Word의 기기 코드 로그인’을 켜라</strong>는 메시지가 뜨셨나요?')}</summary>
      <div class="faq-body">
        <p>${tx('ChatGPT 계정에서 기기 코드 로그인이 꺼져 있으면 나오는 안내입니다. 이름에 Excel·PowerPoint·Word 가 함께 있지만 <strong>Codex 로그인에 필요한 그 설정</strong>이 맞습니다. 계정마다 처음 한 번만 켜면 됩니다.')}</p>
        <ol>
          <li>${tx('<strong>내 PC 브라우저</strong>에서 <a href="https://chatgpt.com/" target="_blank" rel="noopener">chatgpt.com</a> 에 로그인합니다.')}</li>
          <li>${tx('왼쪽 아래 프로필 → <strong>설정(Settings)</strong> → <strong>보안(Security)</strong> 으로 갑니다.')}</li>
          <li>${tx('<strong>Codex, Excel, PowerPoint 및 Word의 기기 코드 로그인 활성화</strong> 스위치를 켭니다 (켜지면 파란색). 보안 화면의 <strong>맨 아래</strong>에 있어서 끝까지 스크롤해야 보입니다. 영어 화면이면 <em>Enable device code login</em> 항목입니다.')}</li>
          <li>${tx('서버 창으로 돌아와 <code>codex login --device-auth</code> 를 다시 실행합니다.')}</li>
        </ol>
        <p class="text-sm muted">${tx('학교·회사(팀/Enterprise/Edu) 워크스페이스 계정이라 항목이 없거나 바꿀 수 없으면 그 워크스페이스 관리자가 허용해야 합니다. 그동안은 개인 ChatGPT 계정으로 로그인하세요.')}</p>
      </div></details>`;
  const keyPathCmd = (os) => os === 'win' ? `Resolve-Path "$env:USERPROFILE\\.ssh\\${key}"` : `echo ~/.ssh/${key}`;
  const shared = (pc, os) => `
      ${step(pc, tx('접속 확인'), `${tx('비밀번호를 묻지 않고 서버 프롬프트(<code>{0}@{1}:~$</code>)가 나오면 성공입니다. 처음 한 번 <code>yes</code> 를 묻을 수 있습니다.', u, u)}`, `ssh ${alias}`)}
      ${step(tx('서버'), tx('Codex 로그인 (처음 한 번)'), `${tx('4단계로 접속한 서버 창에서 실행하세요. 화면에 나온 주소를 <strong>내 PC 브라우저</strong>에서 열고 코드를 입력해 ChatGPT 계정으로 로그인합니다. Codex 는 서버에 이미 설치되어 있으니 <code>npm</code>·<code>pip</code> 로 따로 설치하지 마세요.')}`, 'codex --version\ncodex login --device-auth', deviceHelp)}
      ${step(tx('내 PC · Codex 앱'), tx('Codex 앱에서 서버 연결'), `${tx('Codex 앱에서 SSH 원격 연결을 추가할 때 아래 값을 입력하세요. 호스트 목록에 <code>{0}</code> 가 보이면 그걸 골라도 됩니다. 작업 폴더는 <code>/home/{1}</code> 아래에 만드세요.', alias, u)}`, '',
        inlineInfo(row(tx('SSH 대상 (user@host)'), `${u}@${host}`) + row(tx('호스트 (Host)'), host) + row(tx('포트 (Port)'), String(port)) + row(tx('사용자 (User)'), u)
          + `<tr><th>${tx('개인 키 (IdentityFile)')}</th><td><div class="text-sm muted">${tx('키 파일 경로를 물으면 내 PC 에서 아래 명령을 실행해 나온 <strong>전체 경로</strong>를 붙여넣으세요.')}</div>${codeBox(keyPathCmd(os))}</td></tr>`))}
      ${step(tx('서버'), tx('(앱 대신) 터미널에서 바로 쓰기'), tx('4단계처럼 접속한 뒤 홈(<code>~</code>)에서 바로 <code>codex</code> 를 실행해도 됩니다. 프로젝트 폴더(<code>~/myapp</code>)는 Codex 가 알아서 만들고 그 안에서 작업합니다.'), 'codex')}`;
  const unregister = `grep -vF '$k' ~/.ssh/authorized_keys > ~/.ssh/ak.tmp; mv ~/.ssh/ak.tmp ~/.ssh/authorized_keys; chmod 600 ~/.ssh/authorized_keys`;
  const removal = (steps, note = tx('인스턴스가 초기화되어 서버의 키가 이미 지워졌다면 1단계는 건너뜁니다.')) => `<h3 class="mt-5">${tx('키 삭제')}</h3>
    <p class="text-muted text-sm">${tx('키를 새로 만들거나 더 이상 쓰지 않을 때 순서대로 실행하세요.')} ${note}</p>
    <ol class="steps mt-3">${steps}</ol>`;
  const tabs = {
    win: `<ol class="steps">
      ${step(tx('내 PC · PowerShell'), tx('SSH 키 만들기'), tx('<strong>내 PC 의 PowerShell</strong> 에서 실행하세요 (서버에 접속한 창이 아닙니다). 암호(passphrase)를 묻으면 그냥 <kbd>Enter</kbd> 두 번.'), `mkdir -Force "$env:USERPROFILE\\.ssh" | Out-Null\nssh-keygen -t ed25519 -f "$env:USERPROFILE\\.ssh\\${key}"`)}
      ${step(tx('내 PC · PowerShell'), tx('서버에 공개키 등록'), tx('이번 한 번만 아래 <strong>SSH 비밀번호</strong>를 복사해 붙여넣습니다 (입력해도 화면에 표시되지 않습니다). 처음이면 <code>yes</code> 를 입력하세요.'), `Get-Content "$env:USERPROFILE\\.ssh\\${key}.pub" | ssh -p ${port} ${u}@${host} "${remote}"`, inlineInfo(pwRow))}
      ${step(tx('내 PC · PowerShell'), tx('SSH 설정 파일에 서버 등록'), tx('통째로 복사해 붙여넣으세요. 이후 별칭 이름만으로 접속할 수 있고, Codex 앱도 이 파일에 등록된 서버를 목록에 보여 줍니다.'), `@"\n\n${cfg}\n"@ | Add-Content -Encoding ascii "$env:USERPROFILE\\.ssh\\config"`)}
      ${shared(tx('내 PC · PowerShell'), 'win')}
    </ol>${pcInfo('win')}
    ${removal(`
      ${step(tx('내 PC · PowerShell'), tx('서버에서 공개키 지우기'), tx('서버의 <code>authorized_keys</code> 에서 이 PC 의 키 한 줄만 지웁니다. 비밀번호를 물으면 아래 <strong>SSH 비밀번호</strong>를 복사해 붙여넣으세요.'), `$k = (Get-Content "$env:USERPROFILE\\.ssh\\${key}.pub").Split(' ')[1]\nssh ${alias} "${unregister}"`, inlineInfo(pwRow))}
      ${step(tx('내 PC · PowerShell'), tx('내 PC 의 키 파일 지우기'), '', `Remove-Item "$env:USERPROFILE\\.ssh\\${key}", "$env:USERPROFILE\\.ssh\\${key}.pub"`)}
      ${step(tx('내 PC · PowerShell'), tx('SSH 설정 파일에서 서버 지우기'), `${tx('<code>Host {0}</code> 블록만 지우고 나머지 설정은 그대로 둡니다.', alias)}`, `$cfg = "$env:USERPROFILE\\.ssh\\config"\n(Get-Content $cfg -Raw) -replace '(?m)^Host ${alias}\\r?\\n([ \\t]+.*(\\r?\\n|$))*', '' | Set-Content -Encoding ascii -NoNewline $cfg`)}`)}`,
    unix: `<ol class="steps">
      ${step(tx('내 PC · 터미널'), tx('SSH 키 만들기'), tx('<strong>내 PC 의 터미널</strong>에서 실행하세요 (서버에 접속한 창이 아닙니다).'), `mkdir -p ~/.ssh && chmod 700 ~/.ssh\nssh-keygen -t ed25519 -f ~/.ssh/${key} -N ""`)}
      ${step(tx('내 PC · 터미널'), tx('서버에 공개키 등록'), tx('이번 한 번만 아래 <strong>SSH 비밀번호</strong>를 복사해 붙여넣습니다 (입력해도 화면에 표시되지 않습니다). 처음이면 <code>yes</code> 를 입력하세요.'), `ssh-copy-id -i ~/.ssh/${key}.pub -p ${port} ${u}@${host}`, inlineInfo(pwRow))}
      ${step(tx('내 PC · 터미널'), tx('SSH 설정 파일에 서버 등록'), tx('통째로 복사해 붙여넣으세요. 이후 별칭 이름만으로 접속할 수 있고, Codex 앱도 이 파일에 등록된 서버를 목록에 보여 줍니다.'), `cat >> ~/.ssh/config <<'EOF'\n\n${cfg}\nEOF`)}
      ${shared(tx('내 PC · 터미널'), 'unix')}
    </ol>${pcInfo('unix')}
    ${removal(`
      ${step(tx('내 PC · 터미널'), tx('서버에서 공개키 지우기'), tx('서버의 <code>authorized_keys</code> 에서 이 PC 의 키 한 줄만 지웁니다. 비밀번호를 물으면 아래 <strong>SSH 비밀번호</strong>를 복사해 붙여넣으세요.'), `k=$(cut -d' ' -f2 ~/.ssh/${key}.pub)\nssh ${alias} "${unregister}"`, inlineInfo(pwRow))}
      ${step(tx('내 PC · 터미널'), tx('내 PC 의 키 파일 지우기'), '', `rm -f ~/.ssh/${key} ~/.ssh/${key}.pub`)}
      ${step(tx('내 PC · 터미널'), tx('SSH 설정 파일에서 서버 지우기'), `${tx('<code>Host {0}</code> 블록만 지우고 나머지 설정은 그대로 둡니다.', alias)}`, `awk '/^Host /{skip=($2=="${alias}")} !skip' ~/.ssh/config > ~/.ssh/config.tmp && mv ~/.ssh/config.tmp ~/.ssh/config`)}`)}`,
    quick: `<ol class="steps">
      ${step(tx('내 PC · 터미널'), tx('서버에 접속'), tx('Windows 는 PowerShell, macOS·Linux 는 터미널에서 실행하세요. 처음이면 <code>yes</code> 를 입력하고, 비밀번호는 아래 값을 복사해 붙여넣습니다 (입력해도 화면에 표시되지 않습니다). 서버 프롬프트(<code>') + u + '@' + u + tx(':~$</code>)가 나오면 성공입니다.'), i.ssh.command, inlineInfo(pwRow))}
      ${step(tx('서버'), tx('Codex 로그인 (처음 한 번)'), tx('1단계로 접속한 서버 창에서 실행하세요. 화면에 나온 주소를 <strong>내 PC 브라우저</strong>에서 열고, 표시된 코드를 입력해 ChatGPT 계정으로 로그인합니다. Codex 는 이미 설치되어 있으니 따로 설치하지 마세요.'), 'codex login --device-auth', deviceHelp)}
      ${step(tx('서버'), tx('Codex 실행'), tx('홈(<code>~</code>)에서 바로 실행합니다. 프로젝트 폴더(<code>~/myapp</code>)는 Codex 가 알아서 만들고 그 안에서 작업합니다.'), 'codex')}</ol>`,
    start: `<ol class="steps">
      ${step(tx('내 PC · 터미널'), tx('서버에 접속'), tx('Windows 는 PowerShell, macOS·Linux 는 터미널에서 실행하세요. 처음이면 <code>yes</code> 를 입력하고, 비밀번호는 아래 값을 복사해 붙여넣습니다 (입력해도 화면에 표시되지 않습니다). 서버 프롬프트(<code>') + u + '@' + u + tx(':~$</code>)가 나오면 성공입니다.'), i.ssh.command, inlineInfo(pwRow))}
      ${step(tx('서버'), tx('Claude Code 설치 (처음 한 번)'), tx('1단계로 접속한 서버 창에서 실행하세요. 홈 디렉터리(<code>~/.local</code>)에 설치되므로 <code>sudo</code> 는 필요 없습니다.'), 'curl -fsSL https://claude.ai/install.sh | bash\nsource ~/.bashrc\nclaude --version')}
      ${step(tx('서버'), tx('Claude Code 실행·로그인'), tx('홈(<code>~</code>)에서 바로 <code>claude</code> 를 실행합니다. 프로젝트 폴더(<code>~/myapp</code>)는 Claude 가 알아서 만들고 그 안에서 작업합니다. 처음에는 로그인 주소가 나오니 <strong>내 PC 브라우저</strong>에서 열고, 표시된 코드를 터미널에 붙여넣으세요.'), 'claude')}
    </ol>`,
    github: `<ol class="steps">
      ${step(tx('서버'), tx('서버에서 키 만들기'), tx('실습 서버에 SSH 로 접속한 상태에서 실행하세요. 이미 키가 있으면 덮어쓰지 않습니다.'), `[ -f ~/.ssh/id_ed25519 ] || ssh-keygen -t ed25519 -C "${u}@rws" -f ~/.ssh/id_ed25519 -N ""\ncat ~/.ssh/id_ed25519.pub`)}
      ${step(tx('브라우저'), tx('GitHub 에 공개키 등록'), `${tx('위 명령이 출력한 <code>ssh-ed25519 …</code> 한 줄 전체를 복사해 <a href="https://github.com/settings/ssh/new" target="_blank" rel="noopener">GitHub › Settings › SSH keys › New SSH key</a> 에 붙여넣고 저장하세요. 제목은 <code>rws-{0}</code> 처럼 정하면 됩니다.', u)}`, '')}
      ${step(tx('서버'), tx('연결 확인'), tx('처음 한 번 <code>yes</code> 를 입력하세요. <code>Hi 내아이디!</code> 가 나오면 성공입니다.'), 'ssh -T git@github.com')}
      ${step(tx('서버'), tx('git 사용자 정보 설정'), tx('커밋에 표시될 이름과 이메일입니다.'), tx('git config --global user.name "내 이름"\ngit config --global user.email "내GitHub이메일@example.com"'))}
      ${step(tx('서버'), tx('저장소 연결'), tx('저장소 주소는 HTTPS 가 아니라 <strong>SSH 주소</strong>(<code>git@github.com:…</code>)를 쓰세요.'), tx('git clone git@github.com:내아이디/저장소.git\n# 이미 만든 프로젝트라면\ngit remote add origin git@github.com:내아이디/저장소.git\ngit push -u origin main'))}
    </ol>
    <div class="keyinfo mt-5">
      <div class="keyinfo-title">${tx('{0}서버의 키 파일 위치', ICONS.key)}</div>
      <table class="kv-table">
        ${row(tx('개인 키'), `/home/${u}/.ssh/id_ed25519`, tx('서버 밖으로 복사하거나 출력하지 마세요'))}
        ${row(tx('공개 키 (GitHub 에 등록)'), `/home/${u}/.ssh/id_ed25519.pub`)}
      </table></div>
    ${removal(`
      ${step(tx('브라우저'), tx('GitHub 에서 키 지우기'), `${tx('<a href="https://github.com/settings/keys" target="_blank" rel="noopener">GitHub › Settings › SSH keys</a> 에서 <code>rws-{0}</code> 키의 <strong>Delete</strong> 를 누르세요.', u)}`, '')}
      ${step(tx('서버'), tx('서버의 키 파일 지우기'), '', 'rm -f ~/.ssh/id_ed25519 ~/.ssh/id_ed25519.pub')}`, tx('인스턴스가 초기화되었다면 서버의 키는 이미 지워졌으니 1단계만 하면 됩니다.'))}`,
  };
  const mode = codex ? guideMode : 'cli';
  const gh = ['github', tx('서버 → GitHub (선택)')];
  const tabList = !codex ? [['start', tx('Claude Code 시작')], gh]
    : mode === 'cli' ? [['quick', tx('터미널에서 시작')], gh]
      : [['win', tx('내 PC 가 Windows')], ['unix', tx('내 PC 가 macOS·Linux')], gh];
  const active = tabList.some(([k]) => k === keyTab) ? keyTab : tabList[0][0] === 'win' ? osTab : tabList[0][0];
  const tip = active === 'github'
    ? tx('서버의 키는 홈 디렉터리(<code>~/.ssh</code>)에 저장됩니다. 관리자가 인스턴스를 <strong>초기화</strong>하면 키도 지워지므로 GitHub 에 다시 등록해야 합니다.')
    : active === 'start'
      ? tx('<span class="badge blue">내 PC</span> 단계는 내 컴퓨터에서, <span class="badge orange">서버</span> 단계는 1단계로 접속한 서버 창에서 실행합니다. 인스턴스가 <strong>초기화</strong>되면 2단계(Claude Code 설치)를 다시 하면 됩니다.')
    : active === 'quick'
      ? tx('<span class="badge blue">내 PC</span> 단계는 내 컴퓨터에서, <span class="badge orange">서버</span> 단계는 1단계로 접속한 서버 창에서 실행합니다. 접속할 때마다 SSH 비밀번호를 붙여넣습니다. 비밀번호 없이 접속하거나 <strong>Codex 앱</strong>으로 연결하려면 위에서 ‘Codex 앱 연결’을 고르세요. 인스턴스가 <strong>초기화</strong>되면 2단계(Codex 로그인)만 다시 하면 됩니다.')
      : tx('<span class="badge blue">내 PC</span> 단계는 내 컴퓨터에서, <span class="badge orange">서버</span> 단계는 4단계로 접속한 서버 창에서 실행합니다. 개인 키(<code>') + key + tx('</code>, .pub 가 없는 파일)는 내 PC 에만 두고 절대 공유하지 마세요. 인스턴스가 <strong>초기화</strong>되면 2단계(공개키 등록)와 5단계(Codex 로그인)만 다시 하면 됩니다.');
  return `<section class="container" id="codex">
    <div class="container-header"><div><h2>${codex ? tx('Codex 연결 가이드') : tx('Claude Code 시작 가이드')} <span class="counter">${esc(i.images[i.image] || i.image)}</span></h2><div class="sub">${!codex ? tx('SSH 접속 → Claude Code 설치 → 실행') : mode === 'cli' ? tx('SSH 접속 → Codex 로그인 → 실행') : tx('내 PC 에서 키 발급 → 서버에 등록 → Codex 연결')} ${tx('순서로 진행하세요. 명령어는 내 계정 정보로 채워져 있습니다.')}</div></div></div>
    <div class="container-body">
      ${port && codex ? `<div class="guide-modes" id="guideMode">${[
        ['cli', tx('터미널에서 바로 쓰기'), tx('키 설정 없이 SSH 비밀번호로 접속해 Codex CLI 로그인 → 바로 시작 (가장 빠름)')],
        ['app', tx('Codex 앱 연결'), tx('SSH 키를 만들어 비밀번호 없이 접속하고, Codex 앱(데스크톱)에서 서버에 연결')],
      ].map(([k, t, d]) => `<button type="button" data-gm="${k}" class="${mode === k ? 'active' : ''}"><strong>${t}</strong><span>${d}</span></button>`).join('')}</div>` : ''}
      ${port ? `<div class="segmented${codex ? ' mt-4' : ''}" id="keyTabs">${tabList.map(([k, l]) => `<button data-kt="${k}" class="${active === k ? 'active' : ''}">${l}</button>`).join('')}</div>
      <div class="mt-5">${tabs[active]}</div>
      <div class="alert mt-5">${ICONS.info}<div class="alert-body">${tip}</div></div>`
      : `<div class="alert warning">${ICONS.alert}<div class="alert-body">${tx('SSH 포트가 아직 지정되지 않아 명령어를 만들 수 없습니다. 관리자에게 문의하세요.')}</div></div>`}
    </div></section>`;
}

function agentSection(i) {
  const prompt = `${tx('아래는 내 개발 서버 환경 정보야. 앞으로 코드를 작성하고 서버를 실행·배포할 때 이 환경에 맞춰서 작업해줘.\n\n{0}', i.agent_prompt)}`;
  return `<section class="container" id="agent">
    <div class="container-header"><div><h2>${tx('AI 코딩 도구 프롬프트 <span class="counter">Claude Code · Codex</span>')}</h2>
      <div class="sub">${tx('공개 주소 ↔ 내부 포트, 0.0.0.0 바인딩, 경로 설정, 메모리 제한을 AI 에게 알려주는 환경 설명입니다.')}</div></div>
      <button class="btn btn-primary" data-copy="${esc(prompt)}">${tx('{0}프롬프트 복사', ICONS.copy)}</button></div>
    <div class="container-body">
      <div class="alert success">${ICONS.ok}<div class="alert-body"><div class="alert-title">${tx('서버에 자동으로 적용되어 있습니다')}</div>
        <div>${tx('같은 내용이 홈 디렉터리의 <code>~/CLAUDE.md</code> (Claude Code), <code>~/AGENTS.md</code> (Codex) 에 들어 있어 AI 가 시작할 때 자동으로 읽습니다. 배포 주소나 포트를 바꾸면 함께 갱신됩니다. 파일의 <code>RWS:BEGIN</code>~<code>RWS:END</code> 구역만 바뀌고, 그 밖에 직접 쓴 내용은 그대로 유지됩니다.')}</div></div></div>
      <p class="mt-4 text-muted">${tx('다른 AI 도구(웹 ChatGPT·Claude 등)를 쓰거나 대화 중간에 다시 알려주고 싶으면 위의 <strong>프롬프트 복사</strong>를 눌러 붙여넣으세요.')}</p>
      <div class="codebox prompt mt-3"><code>${esc(prompt)}</code><button type="button" title="${tx('복사')}" data-copy="${esc(prompt)}">${ICONS.copy}</button></div>
      <p class="text-muted text-sm mt-3">${tx('자동 적용을 끄려면 서버에서 <code>mkdir -p ~/.config/rws && touch ~/.config/rws/no-agent-sync</code>')}</p>
    </div></section>`;
}

function deploySection(i, running) {
  const extras = i.proxies.filter((p) => !p.is_default).length;
  const rows = i.proxies.map((p) => {
    const st = !running ? statusHtml('off', tx('인스턴스 중지됨'))
      : p.listening ? statusHtml('ok', tx('응답 중')) : statusHtml('warn', tx('앱 대기 없음'));
    return `<tr>
      <td><strong>${p.is_default ? tx('기본') : esc(p.slug)}</strong>${p.is_default ? tx(' <span class="badge">기본</span>') : ''}
        <div class="text-sm desc-cell ${p.description ? '' : 'muted'}" title="${esc(p.description || '')}">${p.description ? esc(p.description) : tx('설명 없음')}</div></td>
      <td><a href="${esc(p.url)}" target="_blank" rel="noopener" class="nowrap">${esc(p.url)} ${ICONS.external.replace('<svg', '<svg style="width:12px;height:12px;vertical-align:-1px"')}</a>${copyBtn(p.url)}</td>
      <td class="mono">${p.port}</td>
      <td><div class="segmented seg-sm" title="${tx('prefix 제거: 정적 사이트·일반 서버 / prefix 유지: Vite·Next 개발 서버')}">
        <button data-mode="${p.id}" data-strip="1" class="${p.strip_prefix ? 'active' : ''}">${tx('제거')}</button><button data-mode="${p.id}" data-strip="0" class="${p.strip_prefix ? '' : 'active'}">${tx('유지')}</button></div></td>
      <td>${st}</td>
      <td class="num nowrap"><button class="btn btn-sm" data-desc="${p.id}" data-value="${esc(p.description || '')}">${tx('설명')}</button>
        <button class="btn btn-sm" data-edit="${p.id}" data-port="${p.port}">${tx('포트 변경')}</button>
        ${p.is_default ? '' : `<button class="btn btn-sm btn-danger" data-del="${p.id}" data-slug="${esc(p.slug)}">${tx('삭제')}</button>`}</td></tr>`;
  }).join('');
  return `<section class="container" id="deploy">
    <div class="container-header"><div><h2>${tx('배포 (리버스 프록시) <span class="counter">({0}/{1})</span>', i.proxies.length, i.max_extra_proxies + 1)}</h2>
      <div class="sub">${tx('서버 안의 포트를 공개 HTTPS 주소에 연결합니다. 기본 1개 + 최대 {0}개 추가. <strong>설명</strong>은 <a href="/releases" target="_blank" rel="noopener">배포 중인 사이트</a> 목록에 함께 표시됩니다.', i.max_extra_proxies)}</div></div>
      <div class="actions"><button class="btn btn-primary" id="addProxy" ${extras >= i.max_extra_proxies ? 'disabled' : ''}>${tx('{0}배포 주소 추가', ICONS.plus)}</button></div></div>
    <div class="container-body flush"><div class="table-wrap"><table class="table">
      <thead><tr><th>${tx('이름 · 설명')}</th><th>${tx('공개 URL')}</th><th>${tx('대상 포트')}</th><th>${tx('경로 전달')}</th><th>${tx('상태')}</th><th class="num">${tx('작업')}</th></tr></thead>
      <tbody>${rows}</tbody></table></div></div>
  </section>`;
}

function envSection(i) {
  const codex = i.tool === 'codex';
  const u = i.username;
  const li = (title, body) => `<li><strong>${title}</strong> — ${body}</li>`;
  const tools = [
    li(tx('운영체제'), `${tx('Ubuntu 22.04 (시간대 {0})', esc(i.tz || 'Asia/Seoul'))}`),
    li('Node.js 22 · npm', tx('<code>npm install -g</code> 는 홈의 <code>~/.npm-global</code> 에 설치되므로 <code>sudo</code> 없이 됩니다')),
    li('Python 3.10', tx('<code>python</code>·<code>pip</code>·<code>venv</code> 사용 가능. 프로젝트마다 <code>python -m venv .venv</code> 를 권장합니다')),
    li(tx('개발 도구'), '<code>git</code> · <code>tmux</code> · <code>vim</code>/<code>nano</code> · <code>build-essential</code>(gcc, make) · <code>curl</code>/<code>wget</code> · <code>jq</code> · <code>tree</code> · <code>htop</code>'),
    li('sudo', `${tx('<code>{0}</code> 계정은 <code>sudo</code> 가능 (비밀번호는 SSH 비밀번호). <code>apt</code> 로 설치한 프로그램은 시스템 영역({1})에 들어가며 인스턴스 초기화 시 사라집니다', esc(u), fmtBytes(i.resources.rootfs_mb * 1048576, 0))}`),
  ].join('');
  const ai = codex ? [
    li(tx('Codex CLI 설치됨'), tx('이미지에 들어 있어 홈 용량을 차지하지 않습니다. <code>npm</code>·<code>pip</code> 로 다시 설치하지 마세요 (약 650MB). 처음 한 번 <code>codex login --device-auth</code>')),
    li(tx('Codex 앱 서버 미리 연결'), tx('Codex 앱이 SSH 로 연결할 때 받는 서버 프로그램(약 440MB)이 이미지의 것으로 연결되어 있어 다운로드 없이 바로 연결됩니다')),
    li(tx('Codex 기본 설정'), tx('<code>/etc/codex/config.toml</code> — <code>sandbox_mode = "danger-full-access"</code>, <code>approval_policy = "on-request"</code>. 컨테이너 자체가 격리 공간이라 Codex 샌드박스는 꺼져 있습니다. 바꾸려면 <code>~/.codex/config.toml</code> 에 덮어쓰세요')),
    li(tx('자동 정리'), tx('SSH 접속이 30분 동안 없으면 Codex 앱이 남겨 둔 백그라운드 서버를 종료해 메모리를 확보합니다. 다시 연결하면 자동으로 켜집니다')),
  ] : [
    li('Claude Code', tx('기본 이미지에는 설치되어 있지 않습니다. <code>curl -fsSL https://claude.ai/install.sh | bash</code> 로 홈(<code>~/.local</code>)에 설치하세요 (<code>sudo</code> 불필요)')),
  ];
  ai.push(li(tx('AI 환경 설명 파일'), `${tx('<code>~/CLAUDE.md</code> · <code>~/AGENTS.md</code>{0} 에 배포 주소·포트·0.0.0.0 바인딩·경로 설정·메모리 제한이 자동으로 들어 있어 AI 가 알아서 맞춰 작업합니다 (<a href="#agent">자세히</a>)', codex ? ' · <code>~/.codex/AGENTS.md</code>' : '')}`));
  const limits = [
    li(tx('홈 디렉터리'), `${tx('<code>/home/{0}</code> · {1} 제한 — <code>df -h ~</code> 로 확인, <code>node_modules</code>·<code>~/.cache</code> 정리', esc(u), fmtBytes(i.resources.home_quota_mb * 1048576, 0))}`),
    li(tx('메모리 · CPU'), `${fmtBytes(i.resources.mem_mb * 1048576, 0)} ${tx('· {0} vCPU — 넘으면 프로세스가 종료될 수 있습니다', i.resources.cpus)}`),
    li(tx('앱 유지'), tx('SSH 를 끊어도 앱이 계속 돌게 하려면 <code>tmux new -s app</code> 안에서 실행 (<kbd>Ctrl</kbd>+<kbd>B</kbd> → <kbd>D</kbd> 로 빠져나오기, <code>tmux attach -t app</code> 로 복귀)')),
  ].join('');
  return `<details class="container collapsible" id="env"${openCards.has('env') ? ' open' : ''}>
    <summary class="container-header"><div><h2>${tx('서버 기본 환경 <span class="counter">{0}</span>', esc(i.images[i.image] || i.image))}</h2>
      <div class="sub">${tx('내 서버에 미리 설치·설정되어 있는 것들입니다. 눌러서 펼치세요.')}</div></div>${ICONS.caret}</summary>
    <div class="container-body">
      <h3>${tx('설치된 도구')}</h3><ul class="env-list mt-2">${tools}</ul>
      <h3 class="mt-5">${tx('AI 코딩 도구')}</h3><ul class="env-list mt-2">${ai.join('')}</ul>
      <h3 class="mt-5">${tx('제한과 팁')}</h3><ul class="env-list mt-2">${limits}</ul>
    </div></details>`;
}

function bind() {
  $$('details.collapsible[id]').forEach((d) => d.addEventListener('toggle', () => { d.open ? openCards.add(d.id) : openCards.delete(d.id); }));
  $('#refresh')?.addEventListener('click', load);
  $('#pwToggle')?.addEventListener('click', () => { showPw = !showPw; render(); });
  $$('details[data-keep]').forEach((d) => d.addEventListener('toggle', () => { d.open ? openCards.add(d.dataset.keep) : openCards.delete(d.dataset.keep); }));
  $$('#guideMode button').forEach((b) => b.addEventListener('click', () => {
    guideMode = b.dataset.gm;
    try { localStorage.setItem('rws-guidemode', guideMode); } catch {}
    render();
  }));
  $$('#keyTabs button').forEach((b) => b.addEventListener('click', () => {
    keyTab = b.dataset.kt;
    try { localStorage.setItem('rws-keytab', keyTab); } catch {}
    render();
  }));
  for (const act of ['start', 'restart']) {
    $(`#${act}`)?.addEventListener('click', async (e) => {
      const ok = act === 'start' || await modal({ title: tx('인스턴스 재시작'), body: tx('<p>실행 중인 프로그램과 SSH 연결이 모두 종료됩니다. 파일은 유지됩니다.</p>'), confirmText: tx('재시작') });
      if (!ok) return;
      e.target.disabled = true; e.target.innerHTML = tx('<span class="spinner"></span>처리 중');
      try { await api('POST', `/api/me/instance/${act}`); flash('success', act === 'start' ? tx('인스턴스를 시작했습니다.') : tx('인스턴스를 재시작했습니다.')); }
      catch (err) { flash('error', err.message); }
      load();
    });
  }
  $('#addProxy')?.addEventListener('click', () => modal({
    title: tx('배포 주소 추가'),
    body: `<div class="field"><label>${tx('이름')}</label><input class="input" id="pSlug" placeholder="api" maxlength="20">${tx('<span class="hint">영문 소문자·숫자·하이픈. 주소는 <code>/{0}-이름/</code> 이 됩니다.</span>', esc(state.username))}</div>
      <div class="field"><label>${tx('대상 포트')}</label><input class="input" id="pPort" type="number" min="1" max="65535" placeholder="8000">${tx('<span class="hint">서버 안에서 앱이 대기하는 포트</span>')}</div>
      <div class="field"><label>${tx('설명 <span class="muted">(선택)</span>')}</label><input class="input" id="pDesc" maxlength="100" placeholder="${tx('예: 할 일 관리 앱')}">${tx('<span class="hint">무슨 사이트인지 한 줄로. 공개 배포 목록에 표시됩니다.</span>')}</div>
      <div class="field"><label>${tx('경로 전달 방식')}</label><select class="input" id="pStrip"><option value="1">${tx('prefix 제거 — 정적 사이트, Express/Flask/FastAPI 등 일반 서버')}</option><option value="0">${tx('prefix 유지 — Vite·Next 개발 서버 (앱에 base path 설정)')}</option></select></div>`,
    confirmText: tx('추가'),
    onConfirm: async () => {
      await api('POST', '/api/me/proxies', { slug: $('#pSlug').value, port: Number($('#pPort').value), strip_prefix: $('#pStrip').value === '1', description: $('#pDesc').value });
      flash('success', tx('배포 주소를 추가했습니다.')); load();
    },
  }));
  $$('[data-desc]').forEach((b) => b.addEventListener('click', () => modal({
    title: tx('배포 설명'),
    body: `<div class="field"><label>${tx('설명')}</label><input class="input" id="dDesc" maxlength="100" value="${esc(b.dataset.value)}" placeholder="${tx('예: 할 일 관리 앱')}">${tx('<span class="hint">무슨 사이트인지 한 줄로 (100자 이하). ‘배포 중인 사이트’ 공개 목록에 표시됩니다. 비우면 지워집니다.</span>')}</div>`,
    confirmText: tx('저장'),
    onConfirm: async () => {
      await api('PATCH', `/api/me/proxies/${b.dataset.desc}`, { description: $('#dDesc').value });
      flash('success', tx('설명을 저장했습니다.')); load();
    },
  })));
  $$('[data-edit]').forEach((b) => b.addEventListener('click', () => modal({
    title: tx('대상 포트 변경'),
    body: `<div class="field"><label>${tx('대상 포트')}</label><input class="input" id="ePort" type="number" min="1" max="65535" value="${b.dataset.port}"></div>`,
    confirmText: tx('저장'),
    onConfirm: async () => {
      await api('PATCH', `/api/me/proxies/${b.dataset.edit}`, { port: Number($('#ePort').value) });
      flash('success', tx('포트를 변경했습니다.')); load();
    },
  })));
  $$('[data-mode]').forEach((b) => b.addEventListener('click', async () => {
    if (b.classList.contains('active')) return;
    try {
      await api('PATCH', `/api/me/proxies/${b.dataset.mode}`, { strip_prefix: b.dataset.strip === '1' });
      flash('success', b.dataset.strip === '1' ? tx('경로 전달을 ‘prefix 제거’로 바꿨습니다.') : tx('경로 전달을 ‘prefix 유지’로 바꿨습니다. 앱에 기준 경로(base)를 설정하세요.'));
    } catch (err) { flash('error', err.message); }
    load();
  }));
  $$('[data-del]').forEach((b) => b.addEventListener('click', () => modal({
    title: tx('배포 주소 삭제'), danger: true, confirmText: tx('삭제'),
    body: `<p>${tx('<strong>{0}</strong> 배포 주소를 삭제합니다. 서버 안의 앱은 영향을 받지 않습니다.', esc(b.dataset.slug))}</p>`,
    onConfirm: async () => { await api('DELETE', `/api/me/proxies/${b.dataset.del}`); flash('success', tx('삭제했습니다.')); load(); },
  })));
}

function renderPending() {
  $('#app').innerHTML = `${header(state.username, statusHtml('info', tx('승인 대기')))}
  <div class="stack">
    ${notice()}
    ${state.requested_at
      ? `<div class="alert">${ICONS.info}<div class="alert-body"><div class="alert-title">${tx('관리자 승인을 기다리고 있습니다')}</div>
      <div>${tx('승인 요청을 보냈습니다 ({0}). 승인되면 이 페이지에서 SSH 접속 정보와 배포 주소를 확인할 수 있습니다.', fmtTime(state.requested_at))}</div>
      <div class="mt-2"><button class="btn btn-sm" id="requestAccess">${tx('승인 다시 요청')}</button></div></div></div>`
      : `<div class="alert warning">${ICONS.alert}<div class="alert-body"><div class="alert-title">${tx('승인 요청이 없습니다')}</div>
      <div>${tx('관리자가 요청을 처리했거나 승인이 해제되었습니다. 서버가 필요하면 승인을 요청하세요.')}</div>
      <div class="mt-2"><button class="btn btn-sm btn-primary" id="requestAccess">${tx('승인 요청')}</button></div></div></div>`}
    <div class="container"><div class="empty-state">${ICONS.server}<h3>${tx('아직 할당된 인스턴스가 없습니다')}</h3><p>${tx('승인되면 자동으로 개인 서버가 생성됩니다. 잠시 후 새로고침하세요.')}</p>
      <div class="mt-5"><button class="btn" id="refresh">${tx('{0}새로고침', ICONS.refresh)}</button></div></div></div>
  </div>`;
  $('#refresh').onclick = load;
  $('#requestAccess').onclick = async () => {
    try {
      await api('POST', '/api/me/request');
      flash('success', tx('승인 요청을 보냈습니다.'));
      load();
    } catch (e) { flash('error', e.message); }
  };
}

const navObserver = new IntersectionObserver((entries) => {
  entries.forEach((e) => e.isIntersecting && setActiveNav(e.target.id));
}, { rootMargin: '-40% 0px -55% 0px' });
const _render = render;
render = function () { _render(); $$('section[id], details[id]').forEach((s) => navObserver.observe(s)); };

// Jumping to a collapsed card from the side menu opens it.
const openFromHash = () => {
  const id = location.hash.slice(1);
  if (id !== 'env') return;
  openCards.add(id);
  const d = document.getElementById(id);
  if (d) { d.open = true; d.scrollIntoView(); }
};
window.addEventListener('hashchange', openFromHash);
// Same hash clicked again (card closed by hand meanwhile) fires no hashchange.
document.addEventListener('click', (e) => { const a = e.target.closest('a[href="#env"]'); if (a && a.getAttribute('href') === location.hash) openFromHash(); });
openFromHash();

load();
setInterval(() => { if (!document.hidden && !$('.modal-backdrop')) load(); }, 15000);
