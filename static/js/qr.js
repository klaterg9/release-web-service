/* Large QR code overlay for the admin console and the public release list.
   Any element with data-qr="<url>" opens it (data-qr-title / data-qr-sub label it).
   The QR image comes from /api/public/qr.svg, which only encodes this site's own addresses. */
(() => {
  const ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><path d="M14 14h3v3h-3zM20 14v.01M14 20h.01M17 17h4v4h-4"/></svg>';
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const src = (url) => `/api/public/qr.svg?u=${encodeURIComponent(url)}`;
  let el = null;
  let lastFocus = null;

  function close() {
    if (!el) return;
    if (document.fullscreenElement === el) document.exitFullscreen().catch(() => {});
    el.remove();
    el = null;
    document.removeEventListener('keydown', onKey, true);
    if (lastFocus) lastFocus.focus();
  }

  function onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
  }

  function show({ url, title = '', sub = '' }) {
    close();
    lastFocus = document.activeElement;
    el = document.createElement('div');
    el.className = 'qr-overlay';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-label', `${title || url} ${tx('QR 코드')}`);
    el.innerHTML = `
      <div class="qr-bar">
        <button type="button" class="qr-btn" data-qr-act="full">${tx('전체 화면')}</button>
        <button type="button" class="qr-btn" data-qr-act="copy">${tx('주소 복사')}</button>
        <button type="button" class="qr-btn qr-close" data-qr-act="close" aria-label="${tx('닫기')}">${tx('닫기 ✕')}</button>
      </div>
      <div class="qr-card">
        ${title ? `<div class="qr-title">${esc(title)}</div>` : ''}
        ${sub ? `<div class="qr-sub">${esc(sub)}</div>` : ''}
        <img class="qr-img" src="${src(url)}" alt="${tx('{0} QR 코드', esc(url))}">
        <div class="qr-url">${esc(url)}</div>
        <div class="qr-hint">${tx('휴대폰 카메라로 비추면 바로 열립니다')}</div>
      </div>`;
    el.addEventListener('click', async (e) => {
      const act = e.target.closest('[data-qr-act]')?.dataset.qrAct;
      if (act === 'close' || e.target === el) close();
      else if (act === 'full') {
        if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
        else el.requestFullscreen?.().catch(() => {});
      } else if (act === 'copy') {
        const b = e.target.closest('button');
        try { await navigator.clipboard.writeText(url); b.textContent = tx('복사했습니다'); }
        catch { b.textContent = tx('복사 실패'); }
        setTimeout(() => { if (b.isConnected) b.textContent = tx('주소 복사'); }, 1500);
      }
    });
    document.body.appendChild(el);
    document.addEventListener('keydown', onKey, true);
    el.querySelector('.qr-close').focus();
  }

  // Small icon button that opens the overlay.
  const button = (url, title = '', sub = '', cls = 'qr-open') =>
    `<button type="button" class="${cls}" data-qr="${esc(url)}" data-qr-title="${esc(title)}" data-qr-sub="${esc(sub)}" title="${tx('QR 코드 크게 보기')}" aria-label="${tx('QR 코드 크게 보기')}">${ICON}</button>`;

  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-qr]');
    if (!b) return;
    e.preventDefault();
    e.stopPropagation();
    show({ url: b.dataset.qr, title: b.dataset.qrTitle, sub: b.dataset.qrSub });
  });

  window.RWSQR = { show, button, icon: ICON };
})();
