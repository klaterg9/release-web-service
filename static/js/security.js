/* Admin › 접속 차단: fail2ban jails on/off, current bans, unban, whitelist (ignoreip), blacklist (permanent).
   Loaded before admin.js (which owns the router and shared page helpers). */
const fmtSec = (s) => { s = Number(s) || 0; return s < 0 ? tx('영구') : s % 3600 === 0 ? `${tx('{0}시간', s / 3600)}` : s % 60 === 0 ? `${tx('{0}분', s / 60)}` : `${tx('{0}초', s)}`; };

async function pageSecurity(_, alive) {
  let data = await api('GET', '/api/admin/security');
  if (!alive()) return;
  const listForm = (id, btn, ph) => `<form class="table-tools" id="${id}" style="gap:8px">
      <input class="input input-sm mono" name="ip" placeholder="${ph}" required style="width:200px">
      <input class="input input-sm" name="note" placeholder="${tx('설명 (예: 학교 Wi-Fi)')}" maxlength="80" style="flex:1;min-width:160px">
      <button class="btn btn-sm btn-primary" type="submit">${btn}</button></form>`;
  app.innerHTML = `${crumbs(tx('관리 콘솔'), tx('접속 차단'))}
    ${pageHeader(tx('접속 차단 (fail2ban)'), tx('SSH 비밀번호를 반복해서 틀린 IP를 일정 시간 막습니다. 규칙별로 켜고 끌 수 있고, 잘못 막힌 IP는 바로 풀 수 있습니다.'),
      `<button class="btn btn-icon" id="secRefresh" title="${tx('새로고침')}">${ICONS.refresh}</button>`)}
    <div class="stack" style="max-width:1100px">
      <div id="secAlert"></div>
      <div class="grid grid-2" id="secJails"></div>
      <details class="container collapsible" id="secBansCard">
        <summary class="container-header"><div><h2>${tx('자동 차단된 IP <span class="counter" id="secCnt"></span>')}</h2><div class="sub">${tx('눌러서 펼치세요. 해제하면 즉시 접속할 수 있고, 같은 IP가 다시 기준을 넘으면 다시 차단됩니다.')}</div></div>${ICONS.caret}</summary>
        <div class="table-tools"><input class="input input-sm mono grow" id="secBanQ" type="search" placeholder="${tx('IP 또는 규칙 이름으로 찾기')}" autocomplete="off"><span class="muted" id="secBanShown"></span></div>
        <div class="table-wrap table-scroll" id="secBans"></div>
      </details>
      <div class="container">
        <div class="container-header"><div><h2>${tx('화이트리스트 <span class="counter" id="wlCnt"></span>')}</h2><div class="sub">${tx('여기 있는 주소·대역은 몇 번을 틀려도 자동 차단하지 않습니다. 여러 사람이 IP 하나를 같이 쓰는 곳(학교 Wi-Fi, 게이트웨이)은 꼭 넣어 두세요.')}</div></div></div>
        ${listForm('wlForm', tx('추가'), tx('IP 또는 대역 (예: 203.0.113.0/24)'))}
        <div class="table-wrap" id="secWl"></div>
      </div>
      <div class="container">
        <div class="container-header"><div><h2>${tx('블랙리스트 <span class="counter" id="blCnt"></span>')}</h2><div class="sub">${tx('실패 횟수와 상관없이 SSH 접속(서버 본체 22번, 학생 SSH)을 항상 막습니다. 웹 접속은 게이트웨이를 거쳐 들어와 IP로 막을 수 없습니다. IPv4만 지원합니다.')}</div></div></div>
        ${listForm('blForm', tx('차단'), tx('IP 또는 대역 (예: 45.135.0.0/16)'))}
        <div class="table-wrap" id="secBl"></div>
      </div>
    </div>`;

  const act = async (fn, okMsg) => {
    try { data = await fn(); flash('success', okMsg); } catch (e) { flash('error', e.message, 8000); }
    if (alive()) draw();
  };

  const draw = () => {
    const d = data;
    $('#secAlert').innerHTML = !d.installed
      ? `<div class="alert error">${ICONS.alert}<div class="alert-body">${tx('fail2ban 이 설치되어 있지 않습니다. 서버에서 <span class="mono">sudo apt install fail2ban</span> 후 다시 여세요.')}</div></div>`
      : !d.active ? `<div class="alert error">${ICONS.alert}<div class="alert-body">${tx('fail2ban 서비스가 멈춰 있습니다. 아래에서 규칙을 켜면 서비스도 함께 시작합니다.')}</div></div>`
      : !d.jails.some((j) => j.enabled) ? `<div class="alert">${ICONS.info}<div class="alert-body">${tx('모든 차단 규칙이 꺼져 있습니다 (설치 기본값). SSH 게이트웨이·NAT·학교 Wi-Fi처럼 여러 학생이 같은 IP로 들어오는 환경에서는 그 IP가 차단되면 모두 접속하지 못합니다. <strong>먼저 그런 주소를 화이트리스트에 넣은 뒤</strong> 필요한 규칙을 켜세요.')}</div></div>` : '';
    $('#secJails').innerHTML = d.jails.map((j) => {
      const st = !j.enabled ? statusHtml('off', tx('꺼짐')) : j.running ? statusHtml('ok', tx('동작 중')) : statusHtml('err', tx('켜짐 · 동작 안 함'));
      return `<div class="container">
        <div class="container-header">
          <div><h2>${esc(j.label)}</h2><div class="sub">${esc(j.desc)}</div></div>
          <div class="actions"><label class="switch" title="${j.enabled ? tx('끄기') : tx('켜기')}"><input type="checkbox" data-jail="${esc(j.name)}" ${j.enabled ? 'checked' : ''} ${d.installed ? '' : 'disabled'}><span></span></label></div>
        </div>
        <div class="container-body"><div class="kv" style="--cols:3">
          ${kv(tx('상태'), st)}
          ${kv(tx('현재 차단'), j.running ? `${tx('{0}개', j.banned_count)}` : '—')}
          ${kv(tx('누적 차단'), j.running ? `${tx('{0}개', j.total_banned)}` : '—')}
          ${kv(tx('차단 기준'), j.rule ? esc(j.rule) : j.running ? tx('{0} 안에 {1}번 실패', fmtSec(j.findtime), esc(j.maxretry)) : '—')}
          ${kv(tx('차단 시간'), j.running ? fmtSec(j.bantime) : '—')}
          ${kv(tx('규칙 이름'), `<span class="mono">${esc(j.name)}</span>`)}
        </div></div>
      </div>`;
    }).join('');

    const allBans = d.jails.flatMap((j) => (j.bans || []).map((b) => ({ ...b, jail: j.name, label: j.label })))
      .sort((a, b) => String(b.banned_at || '').localeCompare(String(a.banned_at || '')));   // newest first
    const q = $('#secBanQ').value.trim().toLowerCase();
    const bans = q ? allBans.filter((b) => `${b.ip} ${b.jail} ${b.label}`.toLowerCase().includes(q)) : allBans;
    $('#secCnt').textContent = `(${allBans.length})`;
    $('#secBanShown').textContent = q ? `${tx('{0}개 일치', bans.length)}` : '';
    const box = $('#secBans'), keepScroll = box.scrollTop;   // the 15s refresh must not jump the list back to the top
    box.innerHTML = q && !bans.length ? tx('<div class="table-empty"><strong>찾는 IP가 없습니다</strong></div>') : bans.length
      ? `<table class="table"><thead><tr><th>IP</th><th>${tx('규칙')}</th><th>${tx('차단 시각')}</th><th>${tx('해제 예정')}</th><th></th></tr></thead><tbody>
        ${bans.map((b) => `<tr><td class="mono">${esc(b.ip)}</td><td>${esc(b.label)}</td><td class="nowrap">${esc(b.banned_at || '—')}</td><td class="nowrap">${esc(b.until || '—')}</td>
          <td class="nowrap" style="text-align:right">
            <button class="btn btn-sm" data-unban="${esc(b.ip)}" data-jail="${esc(b.jail)}">${tx('차단 해제')}</button>
            <button class="btn btn-sm" data-allow="${esc(b.ip)}">${tx('화이트리스트로')}</button>
            <button class="btn btn-sm btn-danger" data-perm="${esc(b.ip)}">${tx('영구 차단')}</button></td></tr>`).join('')}
        </tbody></table>`
      : tx('<div class="table-empty"><strong>자동 차단된 IP가 없습니다</strong></div>');
    box.scrollTop = keepScroll;

    $('#wlCnt').textContent = `(${d.whitelist.length})`;
    $('#secWl').innerHTML = `<table class="table"><thead><tr><th>${tx('IP · 대역')}</th><th>${tx('설명')}</th><th></th></tr></thead><tbody>
      ${d.always_ignore.map((ip) => `<tr><td class="mono">${esc(ip)}</td><td class="muted">${tx('이 서버 자신 (항상 포함)')}</td><td></td></tr>`).join('')}
      ${d.whitelist.map((e) => `<tr><td class="mono">${esc(e.ip)}</td><td>${esc(e.note || '')}</td>
        <td class="nowrap" style="text-align:right"><button class="btn btn-sm" data-wl-del="${esc(e.ip)}">${tx('빼기')}</button></td></tr>`).join('')}
      </tbody></table>`;

    $('#blCnt').textContent = `(${d.blacklist.length})`;
    $('#secBl').innerHTML = d.blacklist.length
      ? `<table class="table"><thead><tr><th>${tx('IP · 대역')}</th><th>${tx('설명')}</th><th>${tx('추가 시각')}</th><th>${tx('막은 패킷')}</th><th></th></tr></thead><tbody>
        ${d.blacklist.map((e) => `<tr><td class="mono">${esc(e.ip)}</td><td>${esc(e.note || '')}</td><td class="nowrap">${e.added_at ? fmtTime(e.added_at) : '—'}</td><td>${e.packets ?? 0}</td>
          <td class="nowrap" style="text-align:right"><button class="btn btn-sm" data-bl-del="${esc(e.ip)}">${tx('해제')}</button></td></tr>`).join('')}
        </tbody></table>`
      : tx('<div class="table-empty"><strong>블랙리스트가 비어 있습니다</strong></div>');

    $$('#secJails input[data-jail]').forEach((cb) => (cb.onchange = async () => {
      const j = d.jails.find((x) => x.name === cb.dataset.jail);
      const on = cb.checked;
      if (!on && !(await modal({ title: `${j.label} ${tx('차단 끄기')}`, confirmText: tx('끄기'), danger: true,
        body: `<p>${tx('끄면 이 규칙으로 막힌 IP {0}개가 모두 풀리고, 비밀번호 대입 공격도 더 이상 자동으로 막지 않습니다. 블랙리스트는 그대로 유지됩니다.', j.banned_count || 0)}</p>` }))) { cb.checked = true; return; }
      cb.disabled = true;
      act(() => api('PUT', `/api/admin/security/jails/${encodeURIComponent(j.name)}`, { enabled: on }), `${j.label} ${tx('차단을 {0}습니다.', on ? tx('켰') : tx('껐'))}`);
    }));
    $$('#secBans [data-unban]').forEach((b) => (b.onclick = async () => {
      if (!(await modal({ title: tx('차단 해제'), confirmText: tx('해제'), body: `<p>${tx('<span class="mono">{0}</span> 의 차단을 지금 풉니다.', esc(b.dataset.unban))}</p>` }))) return;
      act(() => api('POST', '/api/admin/security/unban', { jail: b.dataset.jail, ip: b.dataset.unban }), `${b.dataset.unban} ${tx('차단을 해제했습니다.')}`);
    }));
    $$('#secBans [data-allow]').forEach((b) => (b.onclick = async () => {
      if (!(await modal({ title: tx('화이트리스트에 추가'), confirmText: tx('추가'), body: `<p>${tx('<span class="mono">{0}</span> 의 차단을 풀고, 앞으로 자동 차단하지 않습니다.', esc(b.dataset.allow))}</p>` }))) return;
      act(() => api('POST', '/api/admin/security/whitelist', { ip: b.dataset.allow, note: tx('차단 목록에서 추가') }), tx('{0} 를 화이트리스트에 넣었습니다.', b.dataset.allow));
    }));
    $$('#secBans [data-perm]').forEach((b) => (b.onclick = async () => {
      if (!(await modal({ title: tx('영구 차단'), confirmText: tx('영구 차단'), danger: true, body: `<p>${tx('<span class="mono">{0}</span> 를 블랙리스트에 넣어 SSH 접속을 계속 막습니다.', esc(b.dataset.perm))}</p>` }))) return;
      act(() => api('POST', '/api/admin/security/blacklist', { ip: b.dataset.perm, note: tx('자동 차단 목록에서 추가') }), `${b.dataset.perm} ${tx('를 블랙리스트에 넣었습니다.')}`);
    }));
    $$('#secWl [data-wl-del]').forEach((b) => (b.onclick = async () => {
      const e = d.whitelist.find((x) => x.ip === b.dataset.wlDel);
      if (!(await modal({ title: tx('화이트리스트에서 빼기'), confirmText: tx('빼기'), danger: true,
        body: `<p>${tx('<span class="mono">{0}</span>{1} 도 이제 실패가 쌓이면 차단됩니다.', esc(e.ip), e.note ? ` (${esc(e.note)})` : '')}</p><p>${tx('학교 Wi-Fi나 게이트웨이처럼 여러 사람이 같이 쓰는 주소를 빼면, 한 사람의 실수로 모두가 접속하지 못할 수 있습니다.')}</p>` }))) return;
      act(() => api('POST', '/api/admin/security/whitelist/remove', { ip: e.ip }), `${e.ip} ${tx('를 화이트리스트에서 뺐습니다.')}`);
    }));
    $$('#secBl [data-bl-del]').forEach((b) => (b.onclick = async () => {
      if (!(await modal({ title: tx('블랙리스트 해제'), confirmText: tx('해제'), body: `<p>${tx('<span class="mono">{0}</span> 의 영구 차단을 풉니다.', esc(b.dataset.blDel))}</p>` }))) return;
      act(() => api('POST', '/api/admin/security/blacklist/remove', { ip: b.dataset.blDel }), `${b.dataset.blDel} ${tx('를 블랙리스트에서 뺐습니다.')}`);
    }));
  };

  const formSubmit = (id, url, msg) => ($(`#${id}`).onsubmit = async (ev) => {
    ev.preventDefault();
    const f = ev.target, v = Object.fromEntries(new FormData(f));
    const btn = f.querySelector('button'); btn.disabled = true;
    try { data = await api('POST', url, { ip: v.ip.trim(), note: v.note }); flash('success', msg(v.ip.trim())); f.reset(); }
    catch (e) { flash('error', e.message, 8000); }
    btn.disabled = false;
    if (alive()) draw();
  });
  $('#secBanQ').oninput = () => draw();
  formSubmit('wlForm', '/api/admin/security/whitelist', (ip) => tx('{0} 를 화이트리스트에 넣었습니다.', ip));
  formSubmit('blForm', '/api/admin/security/blacklist', (ip) => `${ip} ${tx('를 블랙리스트에 넣었습니다.')}`);

  const refresh = async () => { const d = await api('GET', '/api/admin/security'); if (!alive()) return; data = d; draw(); };
  $('#secRefresh').onclick = () => refresh().catch((e) => flash('error', e.message));
  draw();
  poll(() => { if (!document.activeElement?.closest('form')) refresh().catch(() => {}); }, 15000);
}
