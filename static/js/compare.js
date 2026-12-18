/* Admin › 비교 분석: compare KPIs across releases, practice periods or custom ranges.
   Loaded before admin.js (which owns the router and shared page helpers). */
// Server time zone (RWS_TZ); replaced by the timeline response before anything is drawn.
let TZ_OFFSET = 9 * 3600, TZ_NAME = SERVER_TZ;
const DAY_S = 86400;
const WINDOW_COLORS = ['#687078', '#0073bb', '#ec7211', '#1d8102', '#8456ce', '#c33d69'];

const cmp = { tab: 'releases', mode: 'total', selRel: null, selPer: null, custom: null, result: null, trend: 'active' };

const dateToTs = (d) => Math.floor(Date.parse(`${d}T00:00:00Z`) / 1000) - TZ_OFFSET;
const dtLocalToTs = (v) => Math.floor(Date.parse(`${v}:00Z`) / 1000) - TZ_OFFSET;
const tsToDate = (ts) => new Date((ts + TZ_OFFSET) * 1000).toISOString().slice(0, 10);
const tsToDtLocal = (ts) => new Date((ts + TZ_OFFSET) * 1000).toISOString().slice(0, 16);
const todayStart = () => Math.floor((Date.now() / 1000 + TZ_OFFSET) / DAY_S) * DAY_S - TZ_OFFSET;
const fmtRange = (s, e) => `${tsToDate(s)} ~ ${tsToDate(e - 1)}`;
const fmtDays = (d) => (d >= 1 ? `${tx('{0}일', d.toFixed(d % 1 ? 1 : 0))}` : `${tx('{0}시간', (d * 24).toFixed(1))}`);

function fmtKpi(v, unit) {
  if (v == null || isNaN(v)) return '—';
  if (unit === 'bytes') return fmtBytes(v);
  if (unit === 'pct') return `${v.toFixed(1)}%`;
  if (unit === 'hours') return v >= 10 ? `${tx('{0}시간', v.toFixed(0))}` : `${tx('{0}시간', v.toFixed(1))}`;
  return Number.isInteger(v) ? fmtNum(v) : v.toLocaleString(LOCALE, { maximumFractionDigits: 1 });
}

/* Chart.js plugin: release markers (vertical lines) and practice-period bands on a daily category axis. */
const timelineMarkers = {
  id: 'timelineMarkers',
  beforeDatasetsDraw(chart, _, opts) {
    const { ctx, chartArea: a, scales: { x } } = chart;
    ctx.save();
    for (const b of opts.bands || []) {
      const x1 = x.getPixelForValue(b.from) - (x.width / chart.data.labels.length) / 2;
      const x2 = x.getPixelForValue(b.to) + (x.width / chart.data.labels.length) / 2;
      ctx.fillStyle = 'rgba(0,115,187,.07)';
      ctx.fillRect(Math.max(a.left, x1), a.top, Math.min(a.right, x2) - Math.max(a.left, x1), a.bottom - a.top);
      ctx.fillStyle = '#0a4a74'; ctx.font = '600 11px Pretendard, sans-serif';
      ctx.fillText(b.label, Math.max(a.left, x1) + 4, a.top + 12);
    }
    ctx.restore();
  },
  afterDatasetsDraw(chart, _, opts) {
    const { ctx, chartArea: a, scales: { x } } = chart;
    ctx.save();
    for (const l of opts.lines || []) {
      const px = x.getPixelForValue(l.index);
      ctx.strokeStyle = '#ec7211'; ctx.lineWidth = 1.5; ctx.setLineDash([4, 3]);
      ctx.beginPath(); ctx.moveTo(px, a.top); ctx.lineTo(px, a.bottom); ctx.stroke();
      ctx.setLineDash([]);
      ctx.font = '700 11px Pretendard, sans-serif';
      const w = ctx.measureText(l.label).width + 8;
      ctx.fillStyle = '#ec7211'; ctx.fillRect(px - w / 2, a.top - 18, w, 16);
      ctx.fillStyle = '#fff'; ctx.fillText(l.label, px - w / 2 + 4, a.top - 6);
    }
    ctx.restore();
  },
};

function newChart(canvas, config) {
  if (canvas._chart) canvas._chart.destroy();
  canvas._chart = new Chart(canvas.getContext('2d'), config);
  return canvas._chart;
}
const AXIS = {
  x: { grid: { display: false }, ticks: { color: '#687078', font: { size: 11 }, maxRotation: 0, autoSkip: true, maxTicksLimit: 12 }, border: { color: '#d5dbdb' } },
  y: { beginAtZero: true, grid: { color: '#eaeded' }, border: { display: false }, ticks: { color: '#687078', font: { size: 11 }, maxTicksLimit: 5, precision: 0 } },
};
const LEGEND = { position: 'bottom', align: 'start', labels: { boxWidth: 12, boxHeight: 12, font: { size: 12 }, color: '#545b64', padding: 12 } };
const TOOLTIP = { backgroundColor: '#232f3e', padding: 8, cornerRadius: 2, mode: 'index', intersect: false };

async function pageCompare(_, alive) {
  const [rel, per, tl] = await Promise.all([api('GET', '/api/admin/releases'), api('GET', '/api/admin/periods'), api('GET', '/api/admin/timeline')]);
  if (!alive()) return;
  if (tl.tz) { TZ_NAME = tl.tz; TZ_OFFSET = tl.tz_offset || 0; }
  if (!cmp.selRel) cmp.selRel = new Set(rel.releases.slice(-2).map((r) => r.id));
  if (!cmp.selPer) cmp.selPer = new Set(per.periods.slice(-2).map((p) => p.id));
  if (!cmp.custom) presetCustom('last7');

  app.innerHTML = `${crumbs(tx('관리 콘솔'), tx('비교 분석'))}
    ${pageHeader(tx('비교 분석'), tx('플랫폼 버전, 실습 기간, 임의 구간별로 운영 지표를 비교합니다. 첫 번째 구간이 비교 기준이 됩니다.'),
      `<button class="btn" id="exportCsv" ${cmp.result ? '' : 'disabled'}>${tx('{0}비교 결과 CSV', ICONS.download)}</button>`)}
    <div class="stack">
      <div class="container">
        <div class="container-header"><div><h2>${tx('전체 타임라인')}</h2><div class="sub">${tx('일별 활동 · <span style="color:#ec7211;font-weight:700">┆ 버전 배포</span> · <span style="color:#0a4a74;font-weight:700">▨ 실습 기간</span>')}</div></div>
          ${tx('<span class="text-muted text-sm">현재 버전 <span class="badge orange">{0}</span></span>', esc(rel.current))}</div>
        <div class="container-body"><div class="chart-box lg"><canvas id="tlChart"></canvas></div></div>
      </div>

      <div class="container">
        <div class="container-header" style="padding-bottom:0;border-bottom:0"><h2>${tx('비교 구간 선택')}</h2></div>
        <div class="container-body" style="padding-top:var(--s4)">
          <div class="tabs" id="cmpTabs" style="margin-bottom:var(--s4)">${[['releases', tx('버전별')], ['periods', tx('실습 기간별')], ['custom', tx('직접 지정')]].map(([k, l]) => `<button data-tab="${k}" class="${cmp.tab === k ? 'active' : ''}">${l}</button>`).join('')}</div>
          <div id="cmpTab"></div>
          <div class="form-actions" style="justify-content:space-between;align-items:center">
            <span class="text-muted text-sm" id="selHint"></span>
            <button class="btn btn-primary" id="runCompare">${tx('{0}비교하기', ICONS.chart)}</button>
          </div>
        </div>
      </div>

      <div id="cmpResult">${cmp.result ? '' : `<div class="container"><div class="empty-state">${ICONS.pie}<h3>${tx('비교할 구간을 선택하세요')}</h3><p>${tx('위에서 2개 이상의 구간을 고르고 ‘비교하기’를 누르면 지표 비교표와 차트가 표시됩니다.')}</p></div></div>`}</div>
    </div>`;

  drawTimeline(tl);
  const renderTab = () => {
    ({ releases: () => tabReleases(rel), periods: () => tabPeriods(per), custom: tabCustom })[cmp.tab]();
    updateHint();
  };
  $$('#cmpTabs button').forEach((b) => (b.onclick = () => { cmp.tab = b.dataset.tab; $$('#cmpTabs button').forEach((x) => x.classList.toggle('active', x === b)); renderTab(); }));
  renderTab();
  $('#runCompare').onclick = () => runCompare(rel, per, alive);
  $('#exportCsv').onclick = exportCsv;
  if (cmp.result) renderResult();
}

function selectedWindows(rel, per) {
  const now = Math.floor(Date.now() / 1000);
  if (cmp.tab === 'releases') {
    return rel.releases.filter((r) => cmp.selRel.has(r.id)).map((r) => ({ label: r.label, start: r.released_at, end: r.ends_at || now }));
  }
  if (cmp.tab === 'periods') {
    return per.periods.filter((p) => cmp.selPer.has(p.id)).map((p) => ({ label: p.label, start: p.start_ts, end: p.end_ts }));
  }
  return cmp.custom.filter((c) => c.start && c.end).map((c, i) => ({ label: c.label || `${tx('구간')} ${i + 1}`, start: dateToTs(c.start), end: dateToTs(c.end) + DAY_S }));
}

function updateHint() {
  const n = cmp.tab === 'releases' ? cmp.selRel.size : cmp.tab === 'periods' ? cmp.selPer.size : cmp.custom.filter((c) => c.start && c.end).length;
  $('#selHint').textContent = n ? `${tx('{0}개 구간 선택됨 · 최대 6개', n)}` : tx('구간을 선택하세요');
}

async function runCompare(rel, per, alive) {
  const windows = selectedWindows(rel, per);
  if (!windows.length) return flash('info', tx('비교할 구간을 1개 이상 선택하세요.'));
  const btn = $('#runCompare');
  btn.disabled = true; btn.innerHTML = tx('<span class="spinner"></span>계산 중');
  try {
    cmp.result = await api('POST', '/api/admin/compare', { windows });
    if (!alive()) return;
    $('#exportCsv').disabled = false;
    renderResult();
    $('#cmpResult').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (e) { flash('error', e.message, 8000); }
  btn.disabled = false; btn.innerHTML = `${tx('{0}비교하기', ICONS.chart)}`;
}

/* ---------- timeline ---------- */
function drawTimeline(tl) {
  const days = tl.daily.map((d) => d.day);
  const idxOf = (ts) => {
    const day = Math.floor((ts + TZ_OFFSET) / DAY_S) * DAY_S - TZ_OFFSET;
    return Math.max(0, Math.min(days.length - 1, days.indexOf(day) === -1 ? (ts < days[0] ? 0 : days.length - 1) : days.indexOf(day)));
  };
  newChart($('#tlChart'), {
    type: 'bar',
    data: {
      labels: tl.daily.map((d) => new Date(d.day * 1000).toLocaleDateString(LOCALE, { timeZone: TZ_NAME, month: 'numeric', day: 'numeric' })),
      datasets: [
        { label: tx('포털 로그인'), data: tl.daily.map((d) => d.web), backgroundColor: '#0073bb', stack: 'a', maxBarThickness: 24, borderRadius: 1 },
        { label: tx('SSH 접속'), data: tl.daily.map((d) => d.ssh), backgroundColor: '#ec7211', stack: 'a', maxBarThickness: 24, borderRadius: 1 },
        { label: tx('활동 학생'), data: tl.daily.map((d) => d.active), type: 'line', borderColor: '#1d8102', backgroundColor: '#1d8102', borderWidth: 2, pointRadius: 2, tension: 0.25, yAxisID: 'y2' },
      ],
    },
    options: {
      responsive: true, maintainAspectRatio: false, animation: false, layout: { padding: { top: 22 } },
      plugins: {
        legend: LEGEND, tooltip: TOOLTIP,
        timelineMarkers: {
          lines: tl.releases.map((r) => ({ index: idxOf(r.released_at), label: r.label })),
          bands: tl.periods.map((p) => ({ from: idxOf(p.start_ts), to: idxOf(p.end_ts - 1), label: p.label })),
        },
      },
      scales: {
        x: { ...AXIS.x, stacked: true },
        y: { ...AXIS.y, stacked: true, title: { display: true, text: tx('접속 수'), color: '#687078', font: { size: 11 } } },
        y2: { ...AXIS.y, position: 'right', grid: { display: false }, title: { display: true, text: tx('활동 학생'), color: '#687078', font: { size: 11 } } },
      },
    },
    plugins: [timelineMarkers],
  });
}

/* ---------- selection tabs ---------- */
function tabReleases(rel) {
  const rows = rel.releases;
  $('#cmpTab').innerHTML = `
    <div class="actions" style="justify-content:space-between;margin-bottom:var(--s3)">
      ${tx('<span class="text-muted text-sm">각 버전은 배포 시각부터 다음 버전 배포 전까지의 구간으로 계산됩니다.</span>')}
      <button class="btn" id="addRel">${tx('{0}버전 등록', ICONS.plus)}</button></div>
    <div class="table-wrap" style="border:1px solid var(--border);border-radius:var(--radius)"><table class="table">
      <thead><tr><th class="col-check"></th><th>${tx('버전')}</th><th>${tx('배포 시각')}</th><th>${tx('적용 구간')}</th><th class="num">${tx('기간')}</th><th>${tx('변경 내용')}</th><th class="num">${tx('작업')}</th></tr></thead>
      <tbody>${rows.length ? rows.slice().reverse().map((r) => {
        const end = r.ends_at || Math.floor(Date.now() / 1000);
        return `<tr class="${cmp.selRel.has(r.id) ? 'selected' : ''}">
          <td class="col-check"><label class="check"><input type="checkbox" data-rel="${r.id}" ${cmp.selRel.has(r.id) ? 'checked' : ''}></label></td>
          <td><strong>${esc(r.label)}</strong> ${r.ends_at ? '' : tx('<span class="badge green">현재</span>')} ${r.source === 'auto' ? tx('<span class="badge">자동</span>') : ''}</td>
          <td class="nowrap">${fmtTime(r.released_at).slice(0, 16)}</td>
          <td class="nowrap muted">${fmtRange(r.released_at, end)}</td>
          <td class="num nowrap">${fmtDays((end - r.released_at) / DAY_S)}</td>
          <td class="muted" style="max-width:360px">${esc(r.notes || '')}</td>
          <td class="num nowrap"><button class="btn btn-sm" data-rel-edit="${r.id}">${tx('수정')}</button> <button class="btn btn-sm btn-danger" data-rel-del="${r.id}">${tx('삭제')}</button></td></tr>`;
      }).join('') : tx('<tr><td colspan="7"><div class="table-empty"><strong>등록된 버전이 없습니다</strong></div></td></tr>')}</tbody></table></div>`;
  $$('[data-rel]').forEach((c) => (c.onchange = () => { const id = +c.dataset.rel; c.checked ? cmp.selRel.add(id) : cmp.selRel.delete(id); c.closest('tr').classList.toggle('selected', c.checked); updateHint(); }));
  const form = (r = {}) => `
    <div class="field"><label>${tx('버전 이름')}</label><input class="input" id="fLabel" value="${esc(r.label || '')}" placeholder="v1.1.0" maxlength="40"></div>
    <div class="field"><label>${tx('배포 시각 ({0})', TZ_NAME)}</label><input class="input" id="fAt" type="datetime-local" value="${tsToDtLocal(r.released_at || Math.floor(Date.now() / 1000))}"></div>
    <div class="field"><label>${tx('변경 내용')}</label><textarea class="input" id="fNotes" placeholder="${tx('예: 홈 용량 1GB → 2GB, 배포 주소 3개로 확대')}">${esc(r.notes || '')}</textarea>${tx('<span class="hint">포트폴리오에서 ‘무엇을 바꿨더니 어떻게 달라졌는지’ 설명하는 근거가 됩니다.</span>')}</div>`;
  const body = () => ({ label: $('#fLabel').value, released_at: dtLocalToTs($('#fAt').value), notes: $('#fNotes').value });
  const reload = () => navigate(location.pathname, false);
  $('#addRel').onclick = () => modal({ title: tx('버전 등록'), confirmText: tx('등록'), body: form(), onConfirm: async () => { await api('POST', '/api/admin/releases', body()); flash('success', tx('버전을 등록했습니다.')); reload(); } });
  $$('[data-rel-edit]').forEach((b) => (b.onclick = () => {
    const r = rows.find((x) => x.id === +b.dataset.relEdit);
    modal({ title: `${tx('버전 수정 —')} ${r.label}`, confirmText: tx('저장'), body: form(r), onConfirm: async () => { await api('PATCH', `/api/admin/releases/${r.id}`, body()); flash('success', tx('저장했습니다.')); reload(); } });
  }));
  $$('[data-rel-del]').forEach((b) => (b.onclick = () => {
    const r = rows.find((x) => x.id === +b.dataset.relDel);
    modal({ title: tx('버전 삭제'), danger: true, confirmText: tx('삭제'), body: `<p>${tx('<strong>{0}</strong> 버전 기록을 삭제합니다. 수집된 데이터는 삭제되지 않으며, 이전 버전의 구간이 늘어납니다.', esc(r.label))}</p>`,
      onConfirm: async () => { await api('DELETE', `/api/admin/releases/${r.id}`); cmp.selRel.delete(r.id); flash('success', tx('삭제했습니다.')); reload(); } });
  }));
}

function tabPeriods(per) {
  const rows = per.periods;
  $('#cmpTab').innerHTML = `
    <div class="actions" style="justify-content:space-between;margin-bottom:var(--s3)">
      ${tx('<span class="text-muted text-sm">수업 회차·학기·기수처럼 이름 붙인 기간을 등록해 두고 비교합니다.</span>')}
      <button class="btn" id="addPer">${tx('{0}기간 등록', ICONS.plus)}</button></div>
    <div class="table-wrap" style="border:1px solid var(--border);border-radius:var(--radius)"><table class="table">
      <thead><tr><th class="col-check"></th><th>${tx('기간 이름')}</th><th>${tx('시작')}</th><th>${tx('종료')}</th><th class="num">${tx('기간')}</th><th>${tx('메모')}</th><th class="num">${tx('작업')}</th></tr></thead>
      <tbody>${rows.length ? rows.slice().reverse().map((p) => `<tr class="${cmp.selPer.has(p.id) ? 'selected' : ''}">
          <td class="col-check"><label class="check"><input type="checkbox" data-per="${p.id}" ${cmp.selPer.has(p.id) ? 'checked' : ''}></label></td>
          <td><strong>${esc(p.label)}</strong></td><td class="nowrap">${tsToDate(p.start_ts)}</td><td class="nowrap">${tsToDate(p.end_ts - 1)}</td>
          <td class="num nowrap">${fmtDays((p.end_ts - p.start_ts) / DAY_S)}</td><td class="muted" style="max-width:360px">${esc(p.notes || '')}</td>
          <td class="num nowrap"><button class="btn btn-sm" data-per-edit="${p.id}">${tx('수정')}</button> <button class="btn btn-sm btn-danger" data-per-del="${p.id}">${tx('삭제')}</button></td></tr>`).join('')
        : `<tr><td colspan="7"><div class="table-empty">${tx('<strong>등록된 실습 기간이 없습니다</strong>‘기간 등록’으로 1차 실습, 2학기 등 비교할 기간을 만드세요.')}</div></td></tr>`}</tbody></table></div>`;
  $$('[data-per]').forEach((c) => (c.onchange = () => { const id = +c.dataset.per; c.checked ? cmp.selPer.add(id) : cmp.selPer.delete(id); c.closest('tr').classList.toggle('selected', c.checked); updateHint(); }));
  const t = todayStart();
  const form = (p = {}) => `
    <div class="field"><label>${tx('기간 이름')}</label><input class="input" id="fLabel" value="${esc(p.label || '')}" placeholder="${tx('예: 1차 실습 (3학년 1반)')}" maxlength="60"></div>
    <div class="form-row"><div class="field"><label>${tx('시작일')}</label><input class="input" id="fStart" type="date" value="${tsToDate(p.start_ts || t - 6 * DAY_S)}"></div>
      <div class="field"><label>${tx('종료일 (포함)')}</label><input class="input" id="fEnd" type="date" value="${tsToDate((p.end_ts || t + DAY_S) - 1)}"></div></div>
    <div class="field"><label>${tx('메모')}</label><textarea class="input" id="fNotes" placeholder="${tx('대상, 실습 주제 등')}">${esc(p.notes || '')}</textarea></div>`;
  const body = () => ({ label: $('#fLabel').value, start_ts: dateToTs($('#fStart').value), end_ts: dateToTs($('#fEnd').value) + DAY_S, notes: $('#fNotes').value });
  const reload = () => navigate(location.pathname, false);
  $('#addPer').onclick = () => modal({ title: tx('실습 기간 등록'), confirmText: tx('등록'), body: form(), onConfirm: async () => { await api('POST', '/api/admin/periods', body()); flash('success', tx('기간을 등록했습니다.')); reload(); } });
  $$('[data-per-edit]').forEach((b) => (b.onclick = () => {
    const p = rows.find((x) => x.id === +b.dataset.perEdit);
    modal({ title: `${tx('기간 수정 —')} ${p.label}`, confirmText: tx('저장'), body: form(p), onConfirm: async () => { await api('PATCH', `/api/admin/periods/${p.id}`, body()); flash('success', tx('저장했습니다.')); reload(); } });
  }));
  $$('[data-per-del]').forEach((b) => (b.onclick = () => {
    const p = rows.find((x) => x.id === +b.dataset.perDel);
    modal({ title: tx('기간 삭제'), danger: true, confirmText: tx('삭제'), body: `<p>${tx('<strong>{0}</strong> 기간을 삭제합니다. 수집된 데이터는 그대로 유지됩니다.', esc(p.label))}</p>`,
      onConfirm: async () => { await api('DELETE', `/api/admin/periods/${p.id}`); cmp.selPer.delete(p.id); flash('success', tx('삭제했습니다.')); reload(); } });
  }));
}

function presetCustom(kind) {
  const t = todayStart();
  const d = (ts) => tsToDate(ts);
  const kstNow = new Date((t + TZ_OFFSET) * 1000);
  if (kind === 'last7') cmp.custom = [{ label: tx('이전 7일'), start: d(t - 13 * DAY_S), end: d(t - 7 * DAY_S) }, { label: tx('최근 7일'), start: d(t - 6 * DAY_S), end: d(t) }];
  if (kind === 'week') {
    const mon = t - ((kstNow.getUTCDay() + 6) % 7) * DAY_S;
    cmp.custom = [{ label: tx('지난 주'), start: d(mon - 7 * DAY_S), end: d(mon - DAY_S) }, { label: tx('이번 주'), start: d(mon), end: d(mon + 6 * DAY_S) }];
  }
  if (kind === 'month') {
    const y = kstNow.getUTCFullYear(), m = kstNow.getUTCMonth();
    const first = (yy, mm) => Date.UTC(yy, mm, 1) / 1000 - TZ_OFFSET;
    cmp.custom = [{ label: tx('지난 달'), start: d(first(y, m - 1)), end: d(first(y, m) - DAY_S) }, { label: tx('이번 달'), start: d(first(y, m)), end: d(first(y, m + 1) - DAY_S) }];
  }
  if (kind === 'last30') cmp.custom = [{ label: tx('이전 30일'), start: d(t - 59 * DAY_S), end: d(t - 30 * DAY_S) }, { label: tx('최근 30일'), start: d(t - 29 * DAY_S), end: d(t) }];
}

function tabCustom() {
  $('#cmpTab').innerHTML = `
    <div class="actions" style="justify-content:space-between;margin-bottom:var(--s4)">
      <div class="segmented" id="presets"><button data-p="last7">${tx('최근 7일 vs 이전 7일')}</button><button data-p="week">${tx('이번 주 vs 지난 주')}</button><button data-p="month">${tx('이번 달 vs 지난 달')}</button><button data-p="last30">${tx('최근 30일 vs 이전 30일')}</button></div>
      <button class="btn" id="addRow" ${cmp.custom.length >= 6 ? 'disabled' : ''}>${tx('{0}구간 추가', ICONS.plus)}</button></div>
    <div class="stack" style="gap:var(--s3)">${cmp.custom.map((c, i) => `
      <div class="form-row" style="--cols:4;grid-template-columns:28px minmax(0,2fr) minmax(0,1fr) minmax(0,1fr) 32px;align-items:end">
        <span class="badge" style="background:${WINDOW_COLORS[i]};color:#fff;justify-content:center;height:32px;border-radius:2px">${i + 1}</span>
        <div class="field"><label>${i === 0 ? tx('이름 (기준)') : tx('이름')}</label><input class="input" data-c="${i}" data-k="label" value="${esc(c.label)}"></div>
        <div class="field"><label>${tx('시작일')}</label><input class="input" type="date" data-c="${i}" data-k="start" value="${c.start}"></div>
        <div class="field"><label>${tx('종료일 (포함)')}</label><input class="input" type="date" data-c="${i}" data-k="end" value="${c.end}"></div>
        <button class="btn btn-icon" data-rm="${i}" title="${tx('삭제')}" ${cmp.custom.length <= 1 ? 'disabled' : ''}>${ICONS.close}</button>
      </div>`).join('')}</div>`;
  $$('#presets button').forEach((b) => (b.onclick = () => { presetCustom(b.dataset.p); tabCustom(); updateHint(); }));
  $$('[data-c]').forEach((inp) => (inp.oninput = () => { cmp.custom[+inp.dataset.c][inp.dataset.k] = inp.value; updateHint(); }));
  $$('[data-rm]').forEach((b) => (b.onclick = () => { cmp.custom.splice(+b.dataset.rm, 1); tabCustom(); updateHint(); }));
  $('#addRow').onclick = () => { const t = tsToDate(todayStart()); cmp.custom.push({ label: `${tx('구간')} ${cmp.custom.length + 1}`, start: t, end: t }); tabCustom(); updateHint(); };
}

/* ---------- results ---------- */
function kpiValue(w, m) {
  const v = w.kpis[m.key];
  return cmp.mode === 'daily' && m.per_day ? v / Math.max(w.days, 1 / 24) : v;
}

function deltaHtml(v, base, m) {
  if (base == null || v == null) return '';
  if (base === 0 && v === 0) return '<span class="delta flat">—</span>';
  if (base === 0) return tx('<span class="delta flat">신규</span>');
  const pct = (v - base) / Math.abs(base) * 100;
  if (Math.abs(pct) < 0.5) return '<span class="delta flat">±0%</span>';
  const good = m.better ? (m.better === 'up') === (pct > 0) : null;
  return `<span class="delta ${good == null ? 'flat' : good ? 'good' : 'bad'}">${pct > 0 ? '▲' : '▼'} ${Math.abs(pct).toFixed(pct > 999 ? 0 : 1)}%</span>`;
}

function renderResult() {
  const { meta, windows } = cmp.result;
  const base = windows[0];
  const groups = [...new Set(meta.map((m) => m.group))];
  $('#cmpResult').innerHTML = `<div class="stack">
    <div class="grid" style="grid-template-columns:repeat(${Math.min(windows.length, 3)},minmax(0,1fr))">
      ${windows.map((w, i) => `<div class="container metric" style="border-top:3px solid ${WINDOW_COLORS[i]}">
        <div class="metric-label"><strong style="color:var(--text)">${esc(w.label)}</strong>${i === 0 ? tx('<span class="badge">기준</span>') : ''}</div>
        <div class="metric-sub" style="margin-top:2px">${fmtRange(w.start, w.end)} · ${fmtDays(w.days)}</div>
        <div class="kv mt-4" style="--cols:3;gap:var(--s3)">
          ${[[tx('활동 학생'), 'active_students'], [tx('SSH 사용'), 'ssh_hours'], [tx('배포 요청'), 'proxy_requests']].map(([l, k]) => {
            const m = meta.find((x) => x.key === k);
            return `<div><div class="kv-label">${l}</div><div style="font-size:18px;line-height:24px">${fmtKpi(w.kpis[k], m.unit)}</div>${i ? `<div class="text-sm">${deltaHtml(w.kpis[k], base.kpis[k], m)}</div>` : ''}</div>`;
          }).join('')}
        </div></div>`).join('')}
    </div>

    <div class="container">
      <div class="container-header"><div><h2>${tx('지표 비교표')}</h2><div class="sub">${tx('변화율은 첫 번째 구간(기준) 대비 · <span class="delta good">개선</span> <span class="delta bad">악화</span> <span class="delta flat">중립</span>')}</div></div>
        <div class="segmented" id="modeSeg"><button data-m="total" class="${cmp.mode === 'total' ? 'active' : ''}">${tx('구간 합계')}</button><button data-m="daily" class="${cmp.mode === 'daily' ? 'active' : ''}">${tx('일평균')}</button></div></div>
      <div class="table-wrap"><table class="table cmp-table">
        <thead><tr><th>${tx('지표')}</th>${windows.map((w, i) => `<th class="num"><span class="swatch" style="background:${WINDOW_COLORS[i]}"></span>${esc(w.label)}</th>`).join('')}</tr></thead>
        <tbody>${groups.map((g) => `<tr class="group-row"><td colspan="${windows.length + 1}">${esc(g)}</td></tr>` + meta.filter((m) => m.group === g).map((m) => `<tr>
          <td>${esc(m.label)}${cmp.mode === 'daily' && m.per_day ? tx(' <span class="text-muted text-sm">/일</span>') : ''}</td>
          ${windows.map((w, i) => `<td class="num nowrap">${fmtKpi(kpiValue(w, m), m.unit)}${i ? ` ${deltaHtml(kpiValue(w, m), kpiValue(base, m), m)}` : ''}</td>`).join('')}
        </tr>`).join('')).join('')}</tbody></table></div>
      <div class="container-footer">${tx('구간 길이가 다르면 ‘일평균’으로 비교하세요. 리소스 지표는 30초 간격 수집값(14일 이후는 시간별 집계) 기준입니다.')}</div>
    </div>

    <div class="grid grid-2">
      <div class="container"><div class="container-header"><div><h2 style="font-size:16px">${tx('기준 대비 지수')}</h2><div class="sub">${tx('기준 구간 = 100 · 일평균 환산')}</div></div></div>
        <div class="container-body"><div class="chart-box lg"><canvas id="idxChart"></canvas></div></div></div>
      <div class="container"><div class="container-header"><div><h2 style="font-size:16px">${tx('경과일별 추이')}</h2><div class="sub">${tx('각 구간 시작일을 D+0 으로 맞춰 비교')}</div></div>
        <select class="input input-sm" id="trendSel">${[['active', tx('활동 학생')], ['ssh', tx('SSH 접속')], ['web', tx('포털 로그인')], ['proxy', tx('배포 요청')]].map(([k, l]) => `<option value="${k}" ${cmp.trend === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
        <div class="container-body"><div class="chart-box lg"><canvas id="trendChart"></canvas></div></div></div>
    </div>
  </div>`;

  $$('#modeSeg button').forEach((b) => (b.onclick = () => { cmp.mode = b.dataset.m; renderResult(); }));
  $('#trendSel').onchange = (e) => { cmp.trend = e.target.value; drawTrend(); };

  const idxKeys = ['active_students', 'web_logins', 'ssh_logins', 'ssh_hours', 'proxy_requests', 'container_hours', 'host_cpu_avg'];
  const idxMeta = idxKeys.map((k) => meta.find((m) => m.key === k));
  const daily = (w, m) => (m.per_day ? w.kpis[m.key] / Math.max(w.days, 1 / 24) : w.kpis[m.key]);
  newChart($('#idxChart'), {
    type: 'bar',
    data: {
      labels: idxMeta.map((m) => m.label),
      datasets: windows.map((w, i) => ({
        label: w.label, backgroundColor: WINDOW_COLORS[i], borderRadius: 1, maxBarThickness: 18,
        data: idxMeta.map((m) => { const b = daily(base, m); return b ? daily(w, m) / b * 100 : (daily(w, m) ? null : 100); }),
      })),
    },
    options: {
      indexAxis: 'y', responsive: true, maintainAspectRatio: false, animation: false,
      plugins: { legend: LEGEND, tooltip: { ...TOOLTIP, mode: 'nearest', callbacks: { label: (c) => ` ${c.dataset.label}: ${c.parsed.x == null ? tx('기준 0') : c.parsed.x.toFixed(0)}` } } },
      scales: { x: { ...AXIS.y, ticks: { ...AXIS.y.ticks, callback: (v) => v } }, y: { ...AXIS.x, ticks: { ...AXIS.x.ticks, autoSkip: false } } },
    },
  });
  drawTrend();
}

function drawTrend() {
  const { windows } = cmp.result;
  const len = Math.max(...windows.map((w) => w.daily.length));
  newChart($('#trendChart'), {
    type: 'line',
    data: {
      labels: Array.from({ length: len }, (_, i) => `D+${i}`),
      datasets: windows.map((w, i) => ({
        label: w.label, data: w.daily.map((d) => d[cmp.trend]), borderColor: WINDOW_COLORS[i], backgroundColor: WINDOW_COLORS[i],
        borderWidth: i === 0 ? 2 : 2.5, borderDash: i === 0 ? [5, 4] : [], pointRadius: len > 31 ? 0 : 3, tension: 0.25,
      })),
    },
    options: { responsive: true, maintainAspectRatio: false, animation: false, interaction: { mode: 'index', intersect: false },
      plugins: { legend: LEGEND, tooltip: TOOLTIP }, scales: AXIS },
  });
}

function exportCsv() {
  if (!cmp.result) return;
  const { meta, windows } = cmp.result;
  const q = (v) => `"${String(v).replace(/"/g, '""')}"`;
  const lines = [[tx('구분'), tx('지표'), tx('단위'), ...windows.flatMap((w) => [`${w.label} ${tx('합계')}`, `${w.label} ${tx('일평균')}`]), ...windows.slice(1).map((w) => `${w.label} ${tx('변화율(%)')}`)].map(q).join(',')];
  lines.push([q(tx('구간')), q(tx('기간')), q(''), ...windows.flatMap((w) => [q(fmtRange(w.start, w.end)), q(`${tx('{0}일', w.days.toFixed(2))}`)])].join(','));
  for (const m of meta) {
    const tot = windows.map((w) => w.kpis[m.key]);
    const per = windows.map((w) => (m.per_day ? w.kpis[m.key] / Math.max(w.days, 1 / 24) : w.kpis[m.key]));
    const ch = per.slice(1).map((v) => (per[0] ? ((v - per[0]) / Math.abs(per[0]) * 100).toFixed(1) : ''));
    lines.push([q(m.group), q(m.label), q(m.unit), ...tot.flatMap((v, i) => [+v.toFixed(3), +per[i].toFixed(3)]), ...ch].join(','));
  }
  const blob = new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `rws-compare-${tsToDate(Math.floor(Date.now() / 1000))}.csv` });
  document.body.appendChild(a); a.click(); a.remove();
}
