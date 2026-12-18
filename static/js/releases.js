/* Public list of live student deployments. No login; likes are per browser (cookie set by the API). */
const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const HEART = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-7.5-4.6-9.6-9.3C.9 8.3 3 4.5 6.7 4.5c2.1 0 3.6 1.1 4.3 2.4h2c.7-1.3 2.2-2.4 4.3-2.4 3.7 0 5.8 3.8 4.3 7.2C19.5 16.4 12 21 12 21z"/></svg>';
let rows = [];
let checkedAt = 0;
let sort = (() => { try { return localStorage.getItem('rws-rl-sort') || 'name'; } catch { return 'name'; } })();
const pending = new Set();   // proxy ids with a like request in flight

async function load() {
  const btn = $('#refresh');
  btn.disabled = true;
  try {
    const res = await fetch('/api/public/releases', { cache: 'no-store', credentials: 'same-origin' });
    if (!res.ok) throw new Error(res.status);
    const data = await res.json();
    // Keep the optimistic state of likes still being sent.
    const old = new Map(rows.map((r) => [r.id, r]));
    rows = (data.rows || []).map((r) => (pending.has(r.id) && old.has(r.id) ? { ...r, likes: old.get(r.id).likes, liked: old.get(r.id).liked } : r));
    checkedAt = data.checked_at || 0;
    render();
  } catch {
    if (!rows.length) $('#list').innerHTML = tx('<div class="rl-empty"><strong>목록을 불러오지 못했습니다</strong>잠시 후 다시 시도하세요.</div>');
  } finally {
    btn.disabled = false;
  }
}

function render() {
  const q = $('#q').value.trim().toLowerCase();
  let shown = rows.filter((r) => !q || [r.username, r.slug, r.description, r.title, r.url].some((v) => (v || '').toLowerCase().includes(q)));
  if (sort === 'likes') shown = shown.slice().sort((a, b) => b.likes - a.likes || a.username.localeCompare(b.username));
  const users = new Set(rows.map((r) => r.username)).size;
  $('#stats').innerHTML = `<div class="rl-stat">${tx('<b>{0}<small>명</small></b><span>배포 중인 학생</span>', users)}</div><div class="rl-stat">${tx('<b>{0}<small>개</small></b><span>실행 중인 사이트</span>', rows.length)}</div>`;
  $$('#sort button').forEach((b) => b.classList.toggle('active', b.dataset.sort === sort));
  $('#list').innerHTML = shown.length ? shown.map((r) => `
    <div class="rl-card">
      <a class="rl-link" href="${esc(r.url)}" target="_blank" rel="noopener noreferrer">
        <div class="rl-card-top">${tx('<span class="rl-user">{0}</span>{1}<span class="rl-live">실행 중</span>', esc(r.username), r.is_default ? '' : `<span class="rl-slug">${esc(r.slug)}</span>`)}</div>
        <div class="rl-title${r.title ? '' : ' none'}" title="${esc(r.title)}">${r.title ? esc(r.title) : tx('제목 없음')}</div>
        <div class="rl-desc${r.description ? '' : ' none'}" title="${esc(r.description)}">${r.description ? esc(r.description) : tx('설명이 없습니다')}</div>
        <div class="rl-url" title="${esc(r.url)}">${esc(r.url)}</div>
      </a>
      <div class="rl-actions">${RWSQR.button(r.url, r.title || `${r.username}${r.is_default ? '' : ` · ${r.slug}`}`, r.title ? `${r.username}${r.is_default ? '' : ` · ${r.slug}`}` : (r.description || ''), 'qr-open rl-qr')}<button type="button" class="rl-like${r.liked ? ' on' : ''}" data-like="${r.id}" aria-pressed="${r.liked}" aria-label="${tx('{0} 사이트 좋아요', esc(r.username))}" title="${r.liked ? tx('좋아요 취소') : tx('좋아요')}">${HEART}<span>${r.likes}</span></button></div>
    </div>`).join('')
    : `<div class="rl-empty"><strong>${rows.length ? tx('검색 결과가 없습니다') : tx('지금 실행 중인 사이트가 없습니다')}</strong>${rows.length ? tx('다른 검색어를 입력해 보세요.') : tx('학생이 앱을 실행하면 이곳에 자동으로 나타납니다.')}</div>`;
  const t = checkedAt ? new Date(checkedAt * 1000).toLocaleTimeString(LOCALE, { timeZone: SERVER_TZ, hour12: false }) : '—';
  $('#foot').textContent = tx('{0} 기준 · 30초마다 자동으로 갱신됩니다. 좋아요는 브라우저마다 사이트당 한 번 누를 수 있습니다.', t);
}
const $$ = (s) => [...document.querySelectorAll(s)];

async function toggleLike(id) {
  const r = rows.find((x) => x.id === id);
  if (!r || pending.has(id)) return;
  const want = !r.liked;
  pending.add(id);
  r.liked = want; r.likes += want ? 1 : -1;   // optimistic
  render();
  try {
    const res = await fetch(`/api/public/releases/${id}/like`, {
      method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ liked: want }),
    });
    if (!res.ok) throw new Error(res.status);
    const d = await res.json();
    r.liked = d.liked; r.likes = d.likes;
  } catch {
    r.liked = !want; r.likes += want ? -1 : 1;   // roll back
  } finally {
    pending.delete(id);
    render();
  }
}

$('#list').addEventListener('click', (e) => {
  const b = e.target.closest('[data-like]');
  if (b) toggleLike(Number(b.dataset.like));
});
$('#sort').addEventListener('click', (e) => {
  const b = e.target.closest('[data-sort]');
  if (!b) return;
  sort = b.dataset.sort;
  try { localStorage.setItem('rws-rl-sort', sort); } catch {}
  render();
});
$('#q').addEventListener('input', render);
$('#refresh').addEventListener('click', load);
$('#pageQr').addEventListener('click', () => RWSQR.show({ url: location.origin + '/releases', title: document.title.replace(/^.* · /, '') + tx(' 실습 배포 목록'), sub: tx('지금 배포 중인 학생 사이트 모음') }));
load();
setInterval(() => { if (!document.hidden) load(); }, 30000);
