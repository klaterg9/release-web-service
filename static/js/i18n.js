/* UI language. Korean source text is the key; other languages are dictionaries loaded before this
   file (static/i18n/<lang>.js sets window.I18N). The server picks the language (Admin console ›
   Settings › Language, default Korean) and writes it into <html lang> and <meta name="rws-tz">.
   Maintenance: scripts/i18n-check.py lists keys that have no translation yet. */
const LANG = document.documentElement.lang || 'ko';
const LOCALE = LANG === 'ko' ? 'ko-KR' : 'en-US';
// Time zone of the server (RWS_TZ): every time on screen is shown in it.
const SERVER_TZ = document.querySelector('meta[name="rws-tz"]')?.content || 'Asia/Seoul';

function tx(key, ...args) {
  const dict = LANG === 'ko' ? null : window.I18N;
  const s = (dict && dict[key] != null) ? dict[key] : key;
  return args.length ? s.replace(/\{(\d+)\}/g, (m, i) => (+i < args.length ? args[+i] : m)) : s;
}
