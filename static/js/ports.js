/* Admin › SSH 포트: external(gateway) → internal port mapping with bulk forwarding checks.
   Loaded before admin.js (which owns the router and shared page helpers). */
const CHECK_STATUS = {
  ok: ['ok', tx('정상')], mismatch: ['err', tx('잘못된 연결')], unreachable: ['warn', tx('응답 없음')],
  unknown: ['warn', tx('확인 불가')], unset: ['off', tx('미지정')],
};
const ports = { edits: {}, selected: new Set(), filter: 'all', checking: new Set() };

async function pagePorts(_, alive) {
  let data = await api('GET', '/api/admin/ports');
  if (!alive()) return;
  ports.edits = {};
  ports.checking.clear();

  app.innerHTML = `${crumbs(tx('관리 콘솔'), tx('SSH 포트'))}
    ${pageHeader(tx('SSH 포트 매핑'), tx('게이트웨이 외부 포트 → 이 서버의 내부 포트. 학생 포털의 접속 명령어에는 외부 포트가 표시됩니다.'),
      `<button class="btn" id="pasteBtn">${tx('붙여넣기로 입력')}</button><button class="btn" id="internalBtn">${tx('내부 포트 일괄 지정')}</button>`)}
    <div class="stack">
      <div class="grid grid-4" id="pTiles"></div>
      <div class="container">
        <div class="container-header">
          <div><h2>${tx('계정별 포트 <span class="counter" id="pCnt"></span>')}</h2><div class="sub">${tx('SSH 호스트: <span class="mono">{0}</span> · 점검은 게이트웨이를 거쳐 실제로 접속해 확인합니다', esc(data.ssh_host))}</div></div>
          <div class="actions">
            <button class="btn" id="checkSel">${tx('선택 점검')}</button>
            <button class="btn" id="checkAll">${tx('{0}전체 점검', ICONS.refresh)}</button>
            <button class="btn btn-primary" id="saveBtn" disabled>${tx('변경 사항 저장')}</button>
          </div>
        </div>
        <div class="table-tools">
          <div class="segmented" id="pFilter">${[['all', tx('전체')], ['problem', tx('문제 있음')], ['unset', tx('미지정')], ['ok', tx('정상')], ['unchecked', tx('미점검')]].map(([k, l]) => `<button data-f="${k}" class="${ports.filter === k ? 'active' : ''}">${l}</button>`).join('')}</div>
          <span class="grow"></span><span class="text-muted text-sm" id="pSel"></span>
        </div>
        <div class="table-wrap"><table class="table" id="pTable"></table></div>
        <div class="container-footer">${tx('점검 방식: 컨테이너가 켜져 있으면 SSH 호스트 키로 계정을 식별하고, 꺼져 있으면 내부 포트에 임시 응답기를 띄워 확인합니다. 다른 계정 포트나 서버 본체 SSH(22)로 잘못 연결된 경우도 구분합니다.')}</div>
      </div>
    </div>`;

  const extOf = (r) => (r.username in ports.edits ? ports.edits[r.username] : r.ssh_public_port);
  const dirty = () => Object.keys(ports.edits).filter((u) => (ports.edits[u] || null) !== (data.rows.find((r) => r.username === u).ssh_public_port || null));
  const statusOf = (r) => {
    if (ports.checking.has(r.username)) return statusHtml('busy', tx('점검 중'));
    const c = r.check;
    if (!c) return extOf(r) ? statusHtml('off', tx('미점검')) : statusHtml('off', tx('미지정'));
    const stale = (c.external || null) !== (extOf(r) || null);
    if (stale && !extOf(r)) return statusHtml('off', tx('미지정'));
    const [k, l] = CHECK_STATUS[c.status] || ['warn', c.status];
    return `${statusHtml(k, l)}<div class="text-sm muted">${esc(stale ? tx('포트가 변경됨 — 다시 점검하세요') : c.message)}</div>`;
  };
  const isProblem = (r) => r.check && ['mismatch', 'unreachable', 'unknown'].includes(r.check.status);

  const renderTiles = () => {
    const rs = data.rows;
    const n = (f) => rs.filter(f).length;
    $('#pTiles').innerHTML = [
      metric(tx('정상'), `${n((r) => r.check?.status === 'ok')}<small>/ ${rs.length}</small>`),
      metric(tx('문제 있음'), `${n(isProblem)}`, tx('잘못된 연결 · 응답 없음')),
      metric(tx('외부 포트 미지정'), `${n((r) => !r.ssh_public_port)}`),
      metric(tx('마지막 점검'), (() => { const t = Math.max(0, ...rs.map((r) => r.check?.checked_at || 0)); return t ? `<span style="font-size:20px">${fmtAgo(t)}</span>` : '—'; })(), ''),
    ].join('');
  };

  const renderTable = () => {
    let rows = data.rows;
    if (ports.filter === 'problem') rows = rows.filter(isProblem);
    if (ports.filter === 'unset') rows = rows.filter((r) => !extOf(r));
    if (ports.filter === 'ok') rows = rows.filter((r) => r.check?.status === 'ok');
    if (ports.filter === 'unchecked') rows = rows.filter((r) => !r.check);
    $('#pCnt').textContent = `(${rows.length})`;
    const allSel = rows.length && rows.every((r) => ports.selected.has(r.username));
    $('#pTable').innerHTML = `<thead><tr><th class="col-check"><label class="check"><input type="checkbox" id="pAll" ${allSel ? 'checked' : ''}></label></th>
      <th>${tx('계정')}</th><th>${tx('인스턴스')}</th><th class="num">${tx('내부 포트')}</th><th style="width:170px">${tx('외부 포트')}</th><th>${tx('점검 결과')}</th><th>${tx('마지막 점검')}</th></tr></thead>
      <tbody>${rows.length ? rows.map((r) => {
        const changed = dirty().includes(r.username);
        return `<tr class="${ports.selected.has(r.username) ? 'selected' : ''}">
        <td class="col-check"><label class="check"><input type="checkbox" data-psel="${r.username}" ${ports.selected.has(r.username) ? 'checked' : ''}></label></td>
        <td><a href="/admin/instances/${r.username}"><strong>${r.username}</strong></a>${r.note ? `<div class="text-sm muted">${esc(r.note)}</div>` : ''}</td>
        <td>${containerStatus(r.status)}</td>
        <td class="num mono">${r.ssh_port}</td>
        <td><input class="input input-sm mono${changed ? ' dirty' : ''}" style="width:130px" type="number" min="1" max="65535" data-ext="${r.username}" value="${extOf(r) ?? ''}" placeholder="${tx('미지정')}"></td>
        <td>${statusOf(r)}</td>
        <td class="muted nowrap text-sm">${r.check ? fmtTime(r.check.checked_at) : '—'}</td></tr>`;
      }).join('') : tx('<tr><td colspan="7"><div class="table-empty"><strong>해당하는 계정이 없습니다</strong></div></td></tr>')}</tbody>`;
    $('#pAll').onchange = (e) => { rows.forEach((r) => (e.target.checked ? ports.selected.add(r.username) : ports.selected.delete(r.username))); renderTable(); };
    $$('[data-psel]').forEach((c) => (c.onchange = () => { c.checked ? ports.selected.add(c.dataset.psel) : ports.selected.delete(c.dataset.psel); c.closest('tr').classList.toggle('selected', c.checked); updateBar(); }));
    $$('[data-ext]').forEach((inp) => (inp.oninput = () => {
      ports.edits[inp.dataset.ext] = inp.value ? +inp.value : null;
      inp.classList.toggle('dirty', dirty().includes(inp.dataset.ext));
      updateBar();
    }));
    updateBar();
  };

  const updateBar = () => {
    const d = dirty().length;
    $('#saveBtn').disabled = !d;
    $('#saveBtn').textContent = d ? `${tx('변경 사항 저장 ({0})', d)}` : tx('변경 사항 저장');
    $('#checkSel').textContent = ports.selected.size ? `${tx('선택 점검 ({0})', ports.selected.size)}` : tx('선택 점검');
    $('#pSel').textContent = ports.selected.size ? `${tx('{0}개 선택됨', ports.selected.size)}` : '';
  };

  const runCheck = async (names) => {
    if (!names.length) return flash('info', tx('점검할 계정을 선택하세요.'));
    const overrides = Object.fromEntries(names.filter((n) => ports.edits[n]).map((n) => [n, ports.edits[n]]));
    names.forEach((n) => ports.checking.add(n));
    renderTable();
    ['#checkSel', '#checkAll'].forEach((s) => ($(s).disabled = true));
    try {
      const r = await api('POST', '/api/admin/ports/check', { usernames: names, overrides });
      if (!alive()) return;
      for (const [n, res] of Object.entries(r.results)) data.rows.find((x) => x.username === n).check = res;
      const v = Object.values(r.results);
      const bad = v.filter((x) => ['mismatch', 'unreachable', 'unknown'].includes(x.status)).length;
      flash(bad ? 'error' : 'success', tx('{0}개 점검 완료 · 정상 {1} · 문제 {2} · 미지정 {3}', v.length, v.filter((x) => x.status === 'ok').length, bad, v.filter((x) => x.status === 'unset').length), 6000);
    } catch (e) { flash('error', e.message, 8000); }
    ports.checking.clear();
    if (!alive()) return;
    ['#checkSel', '#checkAll'].forEach((s) => ($(s).disabled = false));
    renderTiles(); renderTable();
  };

  const save = async () => {
    const d = dirty();
    if (!d.length) return;
    try {
      await api('POST', '/api/admin/ports/public', { mapping: Object.fromEntries(d.map((u) => [u, ports.edits[u] || null])) });
      flash('success', `${tx('{0}개 계정의 외부 포트를 저장했습니다.', d.length)}`);
      data = await api('GET', '/api/admin/ports');
      if (!alive()) return;
      ports.edits = {};
      renderTiles(); renderTable();
    } catch (e) { flash('error', e.message, 8000); }
  };

  $$('#pFilter button').forEach((b) => (b.onclick = () => { ports.filter = b.dataset.f; $$('#pFilter button').forEach((x) => x.classList.toggle('active', x === b)); renderTable(); }));
  $('#checkSel').onclick = () => runCheck([...ports.selected]);
  $('#checkAll').onclick = () => runCheck(data.rows.map((r) => r.username));
  $('#saveBtn').onclick = save;
  $('#pasteBtn').onclick = () => modal({
    title: tx('붙여넣기로 외부 포트 입력'), confirmText: tx('표에 반영'),
    body: `<p class="text-muted">${tx('게이트웨이 화면에서 복사한 목록을 붙여넣으세요. 표에만 반영되며 <strong>‘변경 사항 저장’</strong>을 눌러야 저장됩니다. 반영된 계정은 자동으로 선택되어 바로 점검할 수 있습니다.')}</p>
      <div class="field mt-4"><label>${tx('한 줄에 하나')}</label><textarea class="input mono" id="pasteArea" style="min-height:220px" placeholder="user01 38821&#10;50002 31113&#10;TCP 50003 user03 :30566"></textarea>
      ${tx('<span class="hint">‘user01 38821’, ‘50001 38821’(내부 포트 기준), 게이트웨이 목록 형식 ‘TCP 50001 user01 :38821’ 모두 인식합니다.</span>')}</div>`,
    onConfirm: async () => {
      const byInternal = Object.fromEntries(data.rows.map((r) => [String(r.ssh_port), r.username]));
      const found = {}, bad = [];
      for (const line of $('#pasteArea').value.split('\n').map((l) => l.trim()).filter(Boolean)) {
        // "user01 38821", "50001 38821" or a gateway row like "TCP 50001 user01 :38821"
        const nums = line.match(/\d{2,5}/g)?.filter((n) => !/^\d\d$/.test(n)) || [];
        const ext = nums[nums.length - 1];
        const user = (line.match(/user\d{2}/i)?.[0] || '').toLowerCase() || (nums.length >= 2 ? byInternal[nums[0]] : '');
        if (!user || !ext || byInternal[ext]) { bad.push(line); continue; }
        found[user] = +ext;
      }
      if (bad.length) throw new Error(`${tx('해석할 수 없는 줄:')} ${bad.slice(0, 5).join(' / ')}`);
      if (!Object.keys(found).length) throw new Error(tx('입력된 내용이 없습니다.'));
      Object.assign(ports.edits, found);
      Object.keys(found).forEach((u) => ports.selected.add(u));
      renderTable();
      flash('info', `${tx('{0}개 계정에 반영했습니다. ‘선택 점검’으로 확인 후 저장하세요.', Object.keys(found).length)}`, 6000);
    },
  });
  $('#internalBtn').onclick = () => modal({
    title: tx('내부 SSH 포트 일괄 지정'), confirmText: tx('할당'),
    body: `<p>${tx('user00 부터 순서대로 이 서버의 내부 포트를 할당합니다. 외부 포트 매핑은 바뀌지 않습니다.')}</p>
      <div class="field mt-4"><label>${tx('시작 포트')}</label><input class="input" id="intStart" type="number" min="1024" value="${data.rows[0]?.ssh_port || 50001}">${tx('<span class="hint">이미 생성된 컨테이너는 리소스 설정에서 저장(재생성)해야 반영됩니다.</span>')}</div>`,
    onConfirm: async () => { await api('POST', '/api/admin/ports/assign', { start: +$('#intStart').value }); flash('success', tx('내부 포트를 할당했습니다.')); navigate(location.pathname, false); },
  });

  renderTiles();
  renderTable();
}
