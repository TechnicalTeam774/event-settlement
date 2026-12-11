/* Event Settlement - light / dark theme, shared with the FinOps portal (same site, key "kfo.ui"). */
(function () {
  'use strict';
  var KEY = 'kfo.ui', CH = 'kfo-ui', mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  function read() { try { var s = JSON.parse(localStorage.getItem(KEY)); return s && typeof s === 'object' ? s : {}; } catch (e) { return {}; } }
  var st = read(), bus = null;
  try { bus = new BroadcastChannel(CH); } catch (e) { /* old browser */ }
  function choice() { return st.theme === 'dark' || st.theme === 'light' ? st.theme : 'auto'; }
  function effective() { var c = choice(); return c === 'auto' ? (mq && mq.matches ? 'dark' : 'light') : c; }
  function apply() {
    var t = effective();
    document.documentElement.setAttribute('data-theme', t);
    var b = document.querySelectorAll('[data-action="theme"]');
    for (var i = 0; i < b.length; i++) {
      b[i].textContent = t === 'dark' ? 'Light' : 'Dark';
      b[i].setAttribute('aria-label', t === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');
    }
  }
  function toggle() {
    st = read();
    st.theme = effective() === 'dark' ? 'light' : 'dark';
    if (!st.lang) st.lang = 'ar';
    try { localStorage.setItem(KEY, JSON.stringify(st)); } catch (e) { /* private mode */ }
    if (bus) { try { bus.postMessage(st); } catch (e) { /* ignore */ } }
    apply();
  }
  window.addEventListener('storage', function (e) { if (e.key === KEY) { st = read(); apply(); } });
  if (bus) bus.onmessage = function (e) { if (e.data && e.data.theme) { st.theme = e.data.theme; apply(); } };
  if (mq && mq.addEventListener) mq.addEventListener('change', function () { if (choice() === 'auto') apply(); });
  document.addEventListener('click', function (e) {
    var b = e.target && e.target.closest ? e.target.closest('[data-action="theme"]') : null;
    if (b) { e.preventDefault(); e.stopPropagation(); toggle(); }
  }, true);
  window.ESTheme = { apply: apply, toggle: toggle, current: effective };
  apply();
})();
