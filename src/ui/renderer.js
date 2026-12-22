'use strict';

const DEFAULT_LOGO = '../../assets/logo.gif';

const DEFAULT_SETTINGS = {
  theme: 'dark', accent: '#e93fd8', bg: '', chromeBg: '', textColor: '',
  opsecMode: false, uniformUA: false, stripReferer: false, opsecClearOnQuit: false,
  radius: 10, fontSize: 13, font: 'system', fontCustom: '', density: 'comfortable',
  searchEngine: 'duckduckgo', customSearch: '', homePage: 'https://duckduckgo.com',
  blockTrackers: true, showBookmarkBar: false, showHome: true, showProfile: true, showShield: true,
  proxyMode: 'system', proxyRules: 'socks5://127.0.0.1:9050',
  webrtcGuard: true, httpsFirst: true,
  splashEnabled: true, splashDurationMs: 2200, splashUrl: '',
  bgUrl: '', bgType: '', bgSound: false, bgDim: true,
  customCss: '', customJs: '', runPageJs: false, pageJs: '',
  restoreSession: true,
};

const SEARCH_ENGINES = {
  duckduckgo: 'https://duckduckgo.com/?q=',
  google: 'https://www.google.com/search?q=',
  bing: 'https://www.bing.com/search?q=',
  brave: 'https://search.brave.com/search?q=',
  startpage: 'https://www.startpage.com/sp/search?query=',
};
const FONT_PRESETS = {
  system: "system-ui,-apple-system,'Segoe UI',Roboto,Ubuntu,Cantarell,sans-serif",
  mono: "ui-monospace,'Cascadia Mono',Consolas,'DejaVu Sans Mono',monospace",
  serif: "Georgia,'Times New Roman',serif",
  rounded: "'Segoe UI Rounded','Trebuchet MS',system-ui,sans-serif",
};

const $ = (id) => document.getElementById(id);
const el = {};
['tabstrip','tab-new','views','newtab','nt-search','nt-form','nt-bookmarks','nt-logo-img','nt-unlock','nt-unlock-pass',
 'omnibox','nav-back','nav-forward','nav-reload','nav-home','shield','bookmark-star','profile-btn','brand-logo',
 'btn-settings','settings','settings-close','scrim','bookmarkbar','toasts','win-min','win-max','win-close',
 'signin','signin-close','profile-status','profile-name','profile-email','signin-save','signin-signout',
 'set-theme','set-accent','set-bg','set-chrome-bg','set-text','set-radius','radius-out','set-fontsize','fontsize-out',
 'set-font','set-font-custom','set-density','set-bookmarkbar','set-restore-session','set-show-home','set-show-profile','set-show-shield',
 'set-splash-enabled','set-splash-ms','splashms-out','set-splash-url','splash-preview',
 'set-search','set-custom-search','set-home','set-block','set-https-first','set-webrtc','set-proxy-mode','set-proxy-rules',
 'set-custom-css','set-custom-js','set-run-page-js','set-page-js',
 'vpn-btn','vpn-btn-label','update-banner','update-text','update-now','update-later',
 'vpn-modal','vpn-close','vpn-status','vpn-ip','vpn-check-ip','vpn-mode','tor-copy-cmd',
 'opsec-mode','opsec-uniform-ua','opsec-strip-referer','opsec-clear-quit',
 'wg-name','wg-config','wg-file','wg-save','wg-list','wg-connect','wg-disconnect','wg-status-btn','wg-output','wg-presets',
 'app-version-text','btn-check-updates','update-status',
 'tor-start-btn','load-error','load-error-text','load-error-retry','load-error-direct','load-error-dismiss',
 'nt-clock','nt-ampm','nt-date','nt-greeting','wx-temp','wx-desc','wx-refresh','wx-icon','wx-city','wx-city-form',
 'todo-form','todo-input','todo-list','nt-note','nt-quote','nt-quote-author',
 'closed-list','closed-clear','focus-time','focus-toggle','focus-reset',
 'rail-home','rail-bookmarks','rail-todo','rail-vpn','rail-settings',
 'update-pill','update-pill-label',
 'vpn-provider-select','vpn-provider-note','vpn-create-account','vpn-signin-provider','vpn-wg-help','vpn-account-email','vpn-account-save','vpn-account-status','vpn-install-help',
 'ext-btn','ext-url','ext-install-url-btn','ext-file','ext-list','ext-status',
 'ext-modal','ext-close','ext-open-from-settings',
 'store-bar','store-bar-text','store-install','store-dismiss',
 'proton-create','proton-signin','proton-get-config','proton-server-label','proton-file','proton-connect','proton-disconnect','proton-status','proton-account-line','proton-config-line',
 'set-bg-url','bg-apply-url','bg-file','set-bg-sound','set-bg-dim','bg-clear','bg-status',
 'vault-setup','vault-locked','vault-status','vault-pass','vault-pass2','vault-enable','vault-unlock-pass','vault-unlock','vault-disable',
 'set-config-json','btn-apply-config','btn-export-config','import-config-file','btn-reset-all','clear-data',
 'dl-btn','dl-panel','dl-list','dl-empty','dl-clear','dl-close',
 'menu-new-tab','menu-downloads','menu-extensions','menu-print','menu-clear-data','menu-help','menu-exit',
 'menu-new-private','menu-passwords',
 'pw-bar','pw-bar-text','pw-save','pw-dismiss','pw-modal','pw-close','pw-list','pw-empty',
 'zoom-out','zoom-in','zoom-pct','zoom-reset',
].forEach((id) => { el[id.replace(/-([a-z])/g, (_m, c) => c.toUpperCase())] = $(id); });

function loadJSON(key, fallback, oldKey) {
  let parsed = null;
  try { parsed = JSON.parse(localStorage.getItem(key)); } catch { parsed = null; }
  if (parsed == null && oldKey) {
    try { parsed = JSON.parse(localStorage.getItem(oldKey)); } catch { parsed = null; }
  }
  if (Array.isArray(fallback)) return Array.isArray(parsed) ? parsed : fallback;
  return { ...fallback, ...(parsed && typeof parsed === 'object' ? parsed : {}) };
}
function loadStoredVault() {
  for (const key of ['larp.vault', 'feather.vault']) {
    try {
      const raw = JSON.parse(localStorage.getItem(key));
      if (raw && raw.salt && raw.iv && raw.data) return { salt: raw.salt, iv: raw.iv, data: raw.data, key: null };
    } catch { /* next */ }
  }
  return null;
}

const storedVault = loadStoredVault();
const state = {
  tabs: [], activeId: null,
  settings: loadJSON('larp.settings', DEFAULT_SETTINGS, 'feather.settings'),
  bookmarks: storedVault ? [] : loadJSON('larp.bookmarks', [], 'feather.bookmarks'),
  vault: storedVault,
  profile: loadJSON('larp.profile', {}, 'feather.profile'),
  tunnel: '',
};
if (!state.profile.name && !state.profile.email) state.profile = null;

// One-time migration: old default blue accent -> new pink/black Chrome-style default.
try {
  if (!localStorage.getItem('larp.uiVersion')) {
    if (state.settings.accent === '#5aa2ff') state.settings.accent = DEFAULT_SETTINGS.accent;
    localStorage.setItem('larp.uiVersion', '2');
  }
} catch { /* storage unavailable */ }

function saveSettings() { localStorage.setItem('larp.settings', JSON.stringify(state.settings)); }
// ---------- session restore ----------
let sessionTimer = null;
function sessionSnapshot() {
  const urls = state.tabs.filter((t) => !t.private && t.url && /^https?:/i.test(t.url)).map((t) => t.url);
  const active = activeTab();
  return { tabs: urls.slice(0, 25), active: active && !active.private ? Math.max(0, urls.indexOf(active.url)) : 0 };
}
function saveSessionSoon() {
  clearTimeout(sessionTimer);
  sessionTimer = setTimeout(() => { try { localStorage.setItem('larp.session', JSON.stringify(sessionSnapshot())); } catch { /* storage */ } }, 400);
}
function syncToMain() {
  const s = state.settings;
  window.larp.syncConfig({
    blockTrackers: s.blockTrackers, webrtcGuard: s.webrtcGuard,
    proxyMode: s.proxyMode, proxyRules: s.proxyRules,
    splashEnabled: s.splashEnabled, splashDurationMs: s.splashDurationMs, splashUrl: s.splashUrl,
    opsecMode: s.opsecMode, uniformUA: s.uniformUA, stripReferer: s.stripReferer, opsecClearOnQuit: s.opsecClearOnQuit,
  });
}
function logoUrl() { return (state.settings.splashUrl || '').trim() || DEFAULT_LOGO; }

// ---------- vault crypto (AES-256-GCM, PBKDF2-SHA256) ----------
const encoder = new TextEncoder(); const decoder = new TextDecoder();
const PBKDF2_ITERATIONS = 250000;
const toB64 = (buffer) => btoa(String.fromCharCode(...new Uint8Array(buffer)));
const fromB64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
async function deriveKey(passphrase, salt) {
  const material = await crypto.subtle.importKey('raw', encoder.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: PBKDF2_ITERATIONS },
    material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function encryptVault(key, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoder.encode(JSON.stringify(value)));
  return { iv: toB64(iv), data: toB64(cipher) };
}
function persistBookmarks() {
  if (state.vault) {
    if (!state.vault.key) return Promise.resolve();
    return encryptVault(state.vault.key, state.bookmarks).then(({ iv, data }) =>
      localStorage.setItem('larp.vault', JSON.stringify({ salt: state.vault.salt, iv, data })));
  }
  localStorage.setItem('larp.bookmarks', JSON.stringify(state.bookmarks));
  return Promise.resolve();
}
async function enableVault(passphrase) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await deriveKey(passphrase, salt);
  const { iv, data } = await encryptVault(key, state.bookmarks);
  localStorage.setItem('larp.vault', JSON.stringify({ salt: toB64(salt), iv, data }));
  localStorage.removeItem('larp.bookmarks');
  state.vault = { salt: toB64(salt), iv, data, key };
}
async function unlockVault(passphrase) {
  if (!state.vault) return false;
  const key = await deriveKey(passphrase, fromB64(state.vault.salt));
  try {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(state.vault.iv) }, key, fromB64(state.vault.data));
    state.bookmarks = JSON.parse(decoder.decode(plain));
    state.vault.key = key;
  } catch { return false; }
  renderVaultUi(); renderBookmarkBar(); renderNewTabBookmarks();
  return true;
}
function disableVault() {
  if (!state.vault) return;
  if (!state.vault.key) { showToast('Unlock the vault first', true); return; }
  localStorage.setItem('larp.bookmarks', JSON.stringify(state.bookmarks));
  localStorage.removeItem('larp.vault');
  state.vault = null;
  renderVaultUi(); renderBookmarkBar(); renderNewTabBookmarks();
  showToast('Bookmark encryption removed');
}

// ---------- tabs ----------
function getTab(id) { return state.tabs.find((t) => t.id === id) || null; }
function activeTab() { return getTab(state.activeId); }
function safeUrl(wv) { try { return wv.getURL() || ''; } catch { return ''; } }
function originOf(url) { try { const u = new URL(String(url)); return /^https?:$/.test(u.protocol) ? `${u.protocol}//${u.host}` : ''; } catch { return ''; } }
function canGo(wv, dir) { try { return dir === 'back' ? wv.canGoBack() : wv.canGoForward(); } catch { return false; } }
function tabLabel(tab) {
  if (tab.title && tab.title !== 'New tab') return tab.title;
  try { return new URL(tab.url).hostname.replace(/^www\./, '') || 'New tab'; } catch { return 'New tab'; }
}
function renderTabs() {
  el.tabstrip.replaceChildren(...state.tabs.map((tab) => {
    const node = document.createElement('div');
    node.className = 'tab' + (tab.id === state.activeId ? ' active' : '') + (tab.loading ? ' loading' : '') + (tab.private ? ' private' : '');
    if (tab.private) node.title = 'Private tab — nothing saved';
    let favicon;
    if (tab.private) {
      favicon = document.createElement('span');
      favicon.className = 'tab-favicon';
      favicon.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';
    } else if (tab.favicon) {
      favicon = document.createElement('img');
      favicon.className = 'tab-favicon-img';
      favicon.src = tab.favicon;
      favicon.alt = '';
      favicon.draggable = false;
    } else {
      favicon = document.createElement('span');
      favicon.className = 'tab-favicon';
      favicon.textContent = tabLabel(tab).trim().charAt(0).toLowerCase();
    }
    const title = document.createElement('span');
    title.className = 'tab-title'; title.textContent = tabLabel(tab);
    const close = document.createElement('button');
    close.className = 'tab-close'; close.textContent = '×'; close.title = 'Close tab';
    node.append(favicon, title, close);
    node.addEventListener('mousedown', (e) => { if (e.button === 0 && !e.target.closest('.tab-close')) activate(tab.id); });
    node.addEventListener('auxclick', (e) => { if (e.button === 1) { e.preventDefault(); closeTab(tab.id); } });
    close.addEventListener('click', (e) => { e.stopPropagation(); closeTab(tab.id); });
    return node;
  }));
}
function updateBrandLogo() {
  const t = activeTab();
  el.brandLogo.src = t && t.favicon ? t.favicon : logoUrl();
}
function activate(id) {
  const tab = getTab(id); if (!tab) return;
  state.activeId = id;
  for (const other of state.tabs) if (other.webview) other.webview.classList.toggle('active', other.id === id);
  const hasPage = Boolean(tab.webview);
  el.newtab.classList.toggle('hidden', hasPage);
  el.omnibox.value = hasPage ? safeUrl(tab.webview) || tab.url || '' : '';
  updateNavState(); updateStar(); updateBrandLogo(); renderTabs();
  try { window.larp.extSetActiveTab(hasPage && tab.webview ? tab.webview.getWebContentsId() : 0); } catch { /* guest not attached yet */ }
  updateStoreBar();
  renderZoom();
  if (hasPage) { try { tab.webview.focus(); } catch { /* not ready */ } } else { el.ntSearch.focus(); }
}
function updateNavState() {
  const tab = activeTab(); const wv = tab ? tab.webview : null;
  el.navBack.disabled = !wv || !canGo(wv, 'back');
  el.navForward.disabled = !wv || !canGo(wv, 'forward');
  el.navReload.disabled = !wv;
  el.bookmarkStar.disabled = !wv;
}
function updateStar() {
  const tab = activeTab(); const url = tab && tab.webview ? safeUrl(tab.webview) : '';
  const saved = Boolean(url) && state.bookmarks.some((b) => b.url === url);
  el.bookmarkStar.classList.toggle('saved', saved);
}
function wireWebview(tab, webview) {
  const sync = () => {
    if (tab.id !== state.activeId) return;
    el.omnibox.value = safeUrl(webview) || tab.url || '';
    updateNavState(); updateStar();
  };
  webview.addEventListener('did-start-loading', () => { tab.loading = true; if (tab.id === state.activeId) hideLoadError(); renderTabs(); });
  webview.addEventListener('did-stop-loading', () => { tab.loading = false; renderTabs(); sync(); });
  webview.addEventListener('page-title-updated', (e) => { tab.title = e.title || tab.title; renderTabs(); });
  webview.addEventListener('page-favicon-updated', (e) => {
    const list = (e.favicons || []).filter((u) => /^(https?|data):/i.test(u));
    if (!list.length) return;
    tab.favicon = list[list.length - 1];
    renderTabs();
    updateBrandLogo();
    const url = safeUrl(webview);
    const bm = state.bookmarks.find((b) => b.url === url);
    if (bm && bm.favicon !== tab.favicon) { bm.favicon = tab.favicon; void persistBookmarks(); }
  });
  webview.addEventListener('did-navigate', (e) => { tab.url = e.url; sync(); updateStoreBar(); saveSessionSoon(); });
  webview.addEventListener('did-navigate-in-page', (e) => { if (!e.isMainFrame) return; tab.url = e.url; sync(); updateStoreBar(); saveSessionSoon(); });
  webview.addEventListener('ipc-message', (e) => {
    if (e.channel === 'pw-save') {
      try {
        const data = JSON.parse(String(e.args && e.args[0] || '{}'));
        if (data.password) showPwBar(originOf(safeUrl(webview) || tab.url), data.username || '', String(data.password));
      } catch { /* malformed */ }
      return;
    }
    if (e.channel === 'zoom-wheel') {
      const arg = e.args && e.args[0];
      const deltaY = Number(arg && arg.deltaY) || 0;
      if (!deltaY) return;
      // Ctrl + wheel: wheel down (positive delta) zooms out, up zooms in.
      setZoomForTab(tab, (typeof tab.zoom === 'number' ? tab.zoom : 0) + (deltaY < 0 ? 0.5 : -0.5));
      return;
    }
    if (e.channel !== 'larp-store-install') return;
    const arg = e.args && e.args[0];
    const id = typeof arg === 'string' ? arg : '';
    if (!/^[a-p]{32}$/.test(id)) return;
    let host = '';
    try { host = new URL(webview.getURL()).host; } catch { /* not loaded */ }
    if (host !== 'chromewebstore.google.com') return;
    storePendingId = id;
    updateStoreBar();
  });
  webview.addEventListener('did-fail-load', (e) => {
    if (e.errorCode === -3) return;
    lastFailedUrl = e.validatedURL || tab.url || '';
    if (tab.id === state.activeId) showLoadError(lastFailedUrl, e.errorDescription || `error ${e.errorCode}`);
  });
  webview.addEventListener('crashed', () => showToast('This tab crashed.', true));
  webview.addEventListener('enter-html-full-screen', () => document.body.classList.add('page-fullscreen'));
  webview.addEventListener('leave-html-full-screen', () => document.body.classList.remove('page-fullscreen'));
  webview.addEventListener('dom-ready', () => {
    const runPage = (code) => {
      try { const p = webview.executeJavaScript(code); if (p && p.catch) p.catch(() => {}); } catch { /* ignore */ }
    };
    if (/chromewebstore\.google\.com\/detail\//i.test(safeUrl(webview))) runPage(STORE_HOOK);
    if (state.settings.opsecMode) {
      // Basic fingerprint hardening for OPSEC mode (hardware/driver signals vary).
      runPage(`(() => { try {
        Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
        Object.defineProperty(navigator, 'languages', { get: () => ['en-US', 'en'] });
      } catch (e) {} })();`);
    }
    if (state.settings.runPageJs && state.settings.pageJs) runPage(state.settings.pageJs);
  });
}
function createWebview(tab, url) {
  const webview = document.createElement('webview');
  webview.className = 'webview';
  webview.setAttribute('allowpopups', '');
  // Private tabs live in an in-memory partition: cookies, cache and logins
  // vanish with the app, and nothing is saved or autofilled there.
  if (tab.private) webview.setAttribute('partition', 'private');
  webview.setAttribute('src', url);
  el.views.appendChild(webview);
  tab.webview = webview;
  wireWebview(tab, webview);
  return webview;
}function openInTab(tab, url) {
  tab.url = url;
  if (!tab.webview) createWebview(tab, url);
  else {
    try { const p = tab.webview.loadURL(url); if (p && p.catch) p.catch(() => {}); }
    catch { tab.webview.setAttribute('src', url); }
  }
  activate(tab.id);
}
function createTab(url, opts) {
  const tab = { id: crypto.randomUUID(), title: 'New tab', url: '', loading: false, webview: null, favicon: '', private: Boolean(opts && opts.private) };
  state.tabs.push(tab);
  if (url) openInTab(tab, url); else activate(tab.id);
  renderTabs();
  saveSessionSoon();
  return tab;
}
function closeTab(id) {
  const index = state.tabs.findIndex((t) => t.id === id); if (index === -1) return;
  const [tab] = state.tabs.splice(index, 1);
  const closedUrl = tab.webview ? safeUrl(tab.webview) || tab.url : tab.url;
  if (!tab.private && closedUrl && /^https?:/i.test(closedUrl)) recordClosedTab({ url: closedUrl, title: tab.title });
  if (tab.webview) tab.webview.remove();
  if (tab.private && !state.tabs.some((t) => t.private)) void window.larp.privateClear();
  saveSessionSoon();
  if (state.activeId === id) {
    const next = state.tabs[index] || state.tabs[index - 1] || null;
    if (next) activate(next.id); else createTab();
  } else renderTabs();
}
function cycleTab(dir) {
  if (state.tabs.length < 2) return;
  const i = state.tabs.findIndex((t) => t.id === state.activeId);
  activate(state.tabs[(i + dir + state.tabs.length) % state.tabs.length].id);
}

// ---------- navigation ----------
function searchUrl(q) {
  const e = state.settings.searchEngine;
  const base = e === 'custom' ? state.settings.customSearch || SEARCH_ENGINES.duckduckgo : SEARCH_ENGINES[e] || SEARCH_ENGINES.duckduckgo;
  return base + encodeURIComponent(q);
}
function upgradeToHttps(url) {
  if (!state.settings.httpsFirst || !/^http:\/\//i.test(url)) return url;
  try {
    const p = new URL(url);
    if (p.hostname === 'localhost' || p.hostname === '127.0.0.1' || p.hostname.endsWith('.local')) return url;
    p.protocol = 'https:'; return p.toString();
  } catch { return url; }
}
function resolveInput(raw) {
  const text = String(raw || '').trim(); if (!text) return '';
  if (/^(https?|file|about|data):/i.test(text)) return upgradeToHttps(text);
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) return text;
  if (/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?([/?#]|$)/i.test(text)) return `http://${text}`;
  const looksLikeHost = !/\s/.test(text) && (/^[\w-]+(\.[\w-]+)+(:\d+)?([/?#].*)?$/.test(text) || /^www\./i.test(text));
  if (looksLikeHost) return `https://${text}`;
  return searchUrl(text);
}
function go(input) { const t = activeTab(); const url = resolveInput(input); if (!t || !url) return; openInTab(t, url); }
function goBack() { const wv = activeTab() && activeTab().webview; if (wv && canGo(wv, 'back')) wv.goBack(); }
function goForward() { const wv = activeTab() && activeTab().webview; if (wv && canGo(wv, 'forward')) wv.goForward(); }
function reloadActive(hard) {
  const t = activeTab(); if (!t || !t.webview) return;
  try { if (t.loading) t.webview.stop(); else if (hard) t.webview.reloadIgnoringCache(); else t.webview.reload(); } catch { /* not ready */ }
}

// ---------- bookmarks ----------
function toggleBookmark() {
  if (state.vault && !state.vault.key) { showToast('Unlock your bookmarks first', true); return; }
  const tab = activeTab(); if (!tab || !tab.webview) return;
  const url = safeUrl(tab.webview); if (!url) return;
  const i = state.bookmarks.findIndex((b) => b.url === url); const removed = i >= 0;
  if (removed) state.bookmarks.splice(i, 1);
  else {
    let title = tab.title;
    if (!title || title === 'New tab') { try { title = new URL(url).hostname; } catch { title = url; } }
    state.bookmarks.push({ url, title, favicon: tab.favicon || '' });
  }
  void persistBookmarks(); updateStar(); renderBookmarkBar(); renderNewTabBookmarks();
  showToast(removed ? 'Bookmark removed' : 'Bookmarked');
}
function renderBookmarkBar() {
  el.bookmarkbar.classList.toggle('hidden', !state.settings.showBookmarkBar);
  if (state.vault && !state.vault.key) {
    const chip = document.createElement('span'); chip.className = 'bookmark'; chip.textContent = 'Bookmarks locked';
    el.bookmarkbar.replaceChildren(chip); return;
  }
  el.bookmarkbar.replaceChildren(...state.bookmarks.map((b) => {
    const n = document.createElement('button'); n.className = 'bookmark';
    n.textContent = b.title || b.url; n.title = b.url;
    n.addEventListener('click', () => go(b.url));
    n.addEventListener('auxclick', (e) => { if (e.button === 1) { e.preventDefault(); createTab(b.url); } });
    return n;
  }));
}
function renderNewTabBookmarks() {
  el.ntBookmarks.replaceChildren(...state.bookmarks.slice(0, 8).map((b) => {
    const row = document.createElement('div'); row.className = 'nt-bm-row';
    const main = document.createElement('button'); main.className = 'nt-bm-main'; main.title = b.url;
    const label = b.title || b.url;
    let fav;
    if (b.favicon) {
      fav = document.createElement('img'); fav.className = 'nt-bm-fav-img'; fav.src = b.favicon; fav.alt = ''; fav.draggable = false;
    } else {
      let host = '';
      try { host = new URL(b.url).hostname; } catch { host = ''; }
      if (host) {
        fav = document.createElement('img'); fav.className = 'nt-bm-fav-img';
        fav.src = `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=64`;
        fav.alt = ''; fav.draggable = false;
      } else {
        fav = document.createElement('span'); fav.className = 'nt-bm-fav';
        fav.textContent = label.trim().charAt(0).toLowerCase();
      }
    }
    const name = document.createElement('span'); name.className = 'nt-bm-name'; name.textContent = label;
    const host = document.createElement('span'); host.className = 'nt-bm-host';
    try { host.textContent = new URL(b.url).hostname.replace(/^www\./, ''); } catch { host.textContent = ''; }
    main.append(fav, name, host);
    main.addEventListener('click', () => go(b.url));
    const x = document.createElement('button'); x.className = 'nt-bm-x'; x.textContent = '×'; x.title = 'Remove bookmark';
    x.addEventListener('click', () => {
      const i = state.bookmarks.findIndex((bm) => bm.url === b.url);
      if (i >= 0) state.bookmarks.splice(i, 1);
      void persistBookmarks(); updateStar(); renderBookmarkBar(); renderNewTabBookmarks();
    });
    row.append(main, x);
    return row;
  }));
  if (!state.bookmarks.length && !(state.vault && !state.vault.key)) {
    const hint = document.createElement('p'); hint.className = 'nt-empty'; hint.textContent = 'Press ☆ on any page to save it here.';
    el.ntBookmarks.append(hint);
  }
}

// ---------- profile / sign-in ----------
function renderProfile() {
  const p = state.profile;
  if (p && (p.name || p.email)) {
    const initials = (p.name || p.email).trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
    el.profileBtn.textContent = initials || '•';
    el.profileBtn.title = `Signed in${p.provider ? ' with ' + p.provider : ''}: ${p.name || p.email}`;
    el.profileStatus.textContent = `Signed in${p.provider ? ' via ' + p.provider : ''} as ${p.name ? p.name + ' ' : ''}${p.email || ''}. Provider sign-in pages open in tabs; your local profile only personalizes LarpBrowser.`;
  } else {
    el.profileBtn.textContent = '?';
    el.profileBtn.title = 'Sign in';
  }
}
function openSignin() {
  if (state.profile) { el.profileName.value = state.profile.name || ''; el.profileEmail.value = state.profile.email || ''; }
  renderProfile();
  el.signin.classList.remove('hidden');
}
function closeSignin() { el.signin.classList.add('hidden'); }

// ---------- settings ----------
let customCssStyle = null;
const BG_VIDEO_RE = /\.(mp4|webm|mov|m4v)(\?|#|$)/i;
function bgKind(url, declared) {
  if (declared) return declared;
  return BG_VIDEO_RE.test(String(url || '')) ? 'video' : 'image';
}
function applyBackground() {
  const s = state.settings;
  const layer = document.getElementById('nt-bg');
  if (!layer) return;
  const url = (s.bgUrl || '').trim();
  document.body.classList.toggle('has-bg', Boolean(url));
  if (!url) { layer.replaceChildren(); layer.classList.remove('dim'); return; }
  if (el.bgStatus) el.bgStatus.textContent = url.startsWith('file:') ? 'Local background file active.' : `Background: ${url.slice(0, 80)}`;
  layer.classList.toggle('dim', s.bgDim !== false);
  if (bgKind(url, s.bgType) === 'video') {
    const vid = document.createElement('video');
    vid.className = 'nt-bg-video';
    vid.src = url;
    vid.autoplay = true; vid.loop = true; vid.playsInline = true;
    vid.muted = !s.bgSound;
    layer.replaceChildren(vid);
    vid.play().catch(() => {});
  } else {
    const img = document.createElement('img');
    img.className = 'nt-bg-img';
    img.src = url; img.alt = '';
    layer.replaceChildren(img);
  }
}
function ensureCustomCss() {
  if (!customCssStyle) { customCssStyle = document.createElement('style'); customCssStyle.id = 'custom-css'; document.head.append(customCssStyle); }
  customCssStyle.textContent = state.settings.customCss || '';
}
function applySettings() {
  const s = state.settings; const root = document.documentElement.style;
  document.documentElement.dataset.theme = s.theme;
  root.setProperty('--accent', s.accent);
  if (s.bg) root.setProperty('--bg', s.bg); else root.removeProperty('--bg');
  if (s.chromeBg) root.setProperty('--bg-chrome', s.chromeBg); else root.removeProperty('--bg-chrome');
  if (s.textColor) root.setProperty('--text', s.textColor); else root.removeProperty('--text');
  root.setProperty('--radius', `${Number(s.radius) || 10}px`);
  root.setProperty('--fontsize', `${Number(s.fontSize) || 13}px`);
  root.setProperty('--font', (s.fontCustom || '').trim() || FONT_PRESETS[s.font] || FONT_PRESETS.system);
  document.body.dataset.density = s.density;
  const logo = logoUrl();
  el.ntLogoImg.src = logo; el.brandLogo.src = logo; el.splashPreview.src = logo;
  el.navHome.style.display = s.showHome ? '' : 'none';
  el.profileBtn.style.display = s.showProfile ? '' : 'none';
  el.shield.style.display = s.showShield ? '' : 'none';
  el.shield.classList.toggle('off', !s.blockTrackers);
  el.shield.title = s.blockTrackers ? 'Tracker blocking: on' : 'Tracker blocking: off';
  ensureCustomCss();
  applyBackground();
  renderBookmarkBar();
  syncSettingsInputs();
  syncToMain();
}
function syncSettingsInputs() {
  const s = state.settings;
  el.setTheme.value = s.theme; el.setAccent.value = s.accent;
  el.setBg.value = s.bg || '#06030a'; el.setChromeBg.value = s.chromeBg || '#150a1d'; el.setText.value = s.textColor || '#f4eef9';
  el.setRadius.value = s.radius; el.radiusOut.textContent = s.radius;
  el.setFontsize.value = s.fontSize; el.fontsizeOut.textContent = s.fontSize;
  el.setFont.value = s.font; el.setFontCustom.value = s.fontCustom || '';
  el.setDensity.value = s.density;
  el.setBookmarkbar.checked = s.showBookmarkBar; el.setShowHome.checked = s.showHome;
  el.setRestoreSession.checked = s.restoreSession !== false;
  el.setShowProfile.checked = s.showProfile; el.setShowShield.checked = s.showShield;
  el.setSplashEnabled.checked = s.splashEnabled; el.setSplashMs.value = s.splashDurationMs; el.splashmsOut.textContent = s.splashDurationMs;
  el.setSplashUrl.value = s.splashUrl || '';
  el.setBgUrl.value = s.bgUrl || '';
  el.setBgSound.checked = Boolean(s.bgSound);
  el.setBgDim.checked = s.bgDim !== false;
  if (el.bgStatus) el.bgStatus.textContent = s.bgUrl ? (String(s.bgUrl).startsWith('file:') ? 'Local background file active.' : `Background: ${String(s.bgUrl).slice(0, 80)}`) : 'No custom background set.';
  el.setSearch.value = s.searchEngine; el.setCustomSearch.value = s.customSearch;
  el.setCustomSearch.disabled = s.searchEngine !== 'custom';
  el.setHome.value = s.homePage;
  el.setBlock.checked = s.blockTrackers; el.setHttpsFirst.checked = s.httpsFirst; el.setWebrtc.checked = s.webrtcGuard;
  el.setProxyMode.value = s.proxyMode; el.setProxyRules.value = s.proxyRules; el.setProxyRules.disabled = s.proxyMode !== 'manual';
  el.setCustomCss.value = s.customCss || ''; el.setCustomJs.value = s.customJs || '';
  el.setRunPageJs.checked = s.runPageJs; el.setPageJs.value = s.pageJs || '';
  el.opsecMode.checked = s.opsecMode; el.opsecUniformUa.checked = s.uniformUA;
  el.opsecStripReferer.checked = s.stripReferer; el.opsecClearQuit.checked = s.opsecClearOnQuit;
  el.vpnMode.value = s.proxyMode === 'manual' && /9050/.test(s.proxyRules || '') ? 'tor' : s.proxyMode;
  el.appVersionText.textContent = `Current version: LarpBrowser ${window.larp.version}`;
  renderVpnStatus();
  el.setConfigJson.value = JSON.stringify(s, null, 2);
}
function updateSetting(key, value) {
  state.settings[key] = value;
  saveSettings(); applySettings();
  if (key === 'blockTrackers') window.larp.setBlocker(Boolean(value));
  if (key === 'webrtcGuard') window.larp.setWebRtc(Boolean(value));
  if (key === 'proxyMode' || key === 'proxyRules') void applyRouteWithProbe();
  if (['opsecMode', 'uniformUA', 'stripReferer', 'opsecClearOnQuit'].includes(key)) {
    window.larp.setOpsec({
      opsecMode: state.settings.opsecMode, uniformUA: state.settings.uniformUA,
      stripReferer: state.settings.stripReferer, opsecClearOnQuit: state.settings.opsecClearOnQuit,
    });
  }
}
function runCustomJs() {
  const code = state.settings.customJs;
  if (!code || !code.trim()) return;
  // The browser owner's own code, run in their own browser UI.
  try { new Function(code)(); } catch (err) { showToast(`Custom JS error: ${err.message}`, true); }
}
function toggleSettings(force) {
  const open = typeof force === 'boolean' ? force : !el.settings.classList.contains('open');
  el.settings.classList.toggle('open', open);
  el.scrim.classList.toggle('visible', open);
  el.views.classList.toggle('covered', open);
  if (open) { el.setConfigJson.value = JSON.stringify(state.settings, null, 2); renderZoom(); }
}

// ---------- downloads ----------
function formatBytes(n) {
  n = Number(n) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1073741824) return `${(n / 1048576).toFixed(1)} MB`;
  return `${(n / 1073741824).toFixed(2)} GB`;
}
function downloadSummary(d) {
  if (d.state === 'progressing' || d.state === 'paused') {
    const pct = d.total > 0 ? Math.round((d.received / d.total) * 100) : 0;
    return `${d.state === 'paused' ? 'Paused · ' : ''}${pct}%${d.total > 0 ? ` of ${formatBytes(d.total)}` : ''}`;
  }
  if (d.state === 'completed') return formatBytes(d.received || d.total || 0);
  if (d.state === 'interrupted') return 'Interrupted';
  if (d.state === 'cancelled') return 'Cancelled';
  return String(d.state || '');
}
function renderDownloads() {
  const list = state.downloads || [];
  // Chrome hides the downloads button until you have downloaded something.
  el.dlBtn.classList.toggle('hidden', list.length === 0);
  el.dlEmpty.classList.toggle('hidden', list.length > 0);
  el.dlList.textContent = '';
  for (const d of list) {
    const row = document.createElement('div');
    row.className = 'dl-item' + (d.state === 'completed' ? '' : ' active');
    const pct = d.total > 0 ? Math.min(100, Math.round((d.received / d.total) * 100)) : 0;
    const barPct = d.state === 'completed' ? 100 : (d.state === 'progressing' ? pct : 0);
    row.innerHTML = '<div class="dl-line"><span class="dl-name"></span><span class="dl-state"></span></div>'
      + `<div class="dl-bar"><i style="width:${barPct}%"></i></div>`
      + `<div class="dl-actions">
           <button class="mini-btn" data-act="open"${d.state === 'completed' ? '' : ' disabled'}>Open</button>
           <button class="mini-btn" data-act="show">Folder</button>
           <button class="mini-btn danger" data-act="remove">✕</button>
         </div>`;
    // textContent for anything the file name could carry HTML in.
    row.querySelector('.dl-name').textContent = d.filename || '';
    row.querySelector('.dl-state').textContent = downloadSummary(d);
    row.querySelectorAll('button[data-act]').forEach((b) => b.addEventListener('click', async () => {
      const act = b.dataset.act;
      if (act === 'open') {
        const r = await window.larp.downloadOpen(d.id);
        if (r && !r.ok) showToast(r.output || 'Could not open file', true);
      } else if (act === 'show') {
        await window.larp.downloadShow(d.id);
      } else if (act === 'remove') {
        await window.larp.downloadRemove(d.id);
        state.downloads = state.downloads.filter((x) => x.id !== d.id);
        renderDownloads();
      }
    }));
    el.dlList.append(row);
  }
}
function upsertDownload(d) {
  const list = state.downloads || (state.downloads = []);
  const i = list.findIndex((x) => x.id === d.id);
  if (i >= 0) list[i] = d; else list.unshift(d);
  renderDownloads();
}
function toggleDownloads(force) {
  const open = typeof force === 'boolean' ? force : el.dlPanel.classList.contains('hidden');
  el.dlPanel.classList.toggle('hidden', !open);
  if (open) { el.dlPanel.scrollTop = 0; renderDownloads(); }
}
window.larp.onDownloadEvent(({ kind, item }) => {
  upsertDownload(item);
  if (kind === 'done') {
    if (item.state === 'completed') showToast(`Downloaded ${item.filename}`);
    else showToast(`Download failed: ${item.filename}`, true);
  }
});
void window.larp.downloadsList().then((list) => { state.downloads = list || []; renderDownloads(); });
el.dlBtn.addEventListener('click', () => toggleDownloads());
el.dlClose.addEventListener('click', () => toggleDownloads(false));
el.dlClear.addEventListener('click', async () => { await window.larp.downloadClear(); state.downloads = []; renderDownloads(); });

// ---------- zoom ----------
function zoomPercent(level) { return Math.round(Math.pow(1.2, level) * 100); }
function currentZoom() { const t = activeTab(); return t && typeof t.zoom === 'number' ? t.zoom : 0; }
function renderZoom() {
  const lvl = currentZoom();
  el.zoomPct.textContent = `${zoomPercent(lvl)}%`;
  el.zoomIn.disabled = lvl >= 5;
  el.zoomOut.disabled = lvl <= -5;
}
function setZoomForTab(tab, level) {
  if (!tab || !tab.webview) return;
  const lvl = Math.max(-5, Math.min(5, Math.round(level * 2) / 2));
  try { tab.webview.setZoomLevel(lvl); } catch { return; }
  tab.zoom = lvl;
  if (tab.id === state.activeId) renderZoom();
}
function setZoom(level) { setZoomForTab(activeTab(), level); }
window.larp.onZoomChanged(({ level }) => { const t = activeTab(); if (t) t.zoom = level; renderZoom(); });
el.zoomIn.addEventListener('click', () => setZoom(currentZoom() + 0.5));
el.zoomOut.addEventListener('click', () => setZoom(currentZoom() - 0.5));
el.zoomReset.addEventListener('click', () => setZoom(0));

// ---------- menu section (inside the settings drawer) ----------
el.menuNewTab.addEventListener('click', () => { createTab(); toggleSettings(false); });
el.menuDownloads.addEventListener('click', () => { toggleSettings(false); toggleDownloads(true); });
el.menuExtensions.addEventListener('click', () => { toggleSettings(false); openExtModal(); });
el.menuPrint.addEventListener('click', async () => {
  const t = activeTab();
  if (!t || !t.webview) { showToast('Nothing to print', true); return; }
  try { await window.larp.printTab(t.webview.getWebContentsId()); } catch { showToast('Could not print this page', true); }
});
el.menuClearData.addEventListener('click', () => el.clearData.click());
el.menuHelp.addEventListener('click', () => { createTab('https://github.com/renaldasscript/LarpBrowser#readme'); toggleSettings(false); });
el.menuExit.addEventListener('click', () => window.larp.close());
el.menuNewPrivate.addEventListener('click', () => { createTab(null, { private: true }); toggleSettings(false); });

// ---------- saved passwords ----------
let pwPending = null;
function showPwBar(origin, username, password) {
  pwPending = { origin, username, password };
  const host = origin.replace(/^https?:\/\//, '');
  el.pwBarText.textContent = `Save password for ${host}${username ? ` (${username})` : ''}?`;
  el.pwBar.classList.remove('hidden');
}
function hidePwBar() { pwPending = null; el.pwBar.classList.add('hidden'); }
el.pwSave.addEventListener('click', async () => {
  if (!pwPending) { hidePwBar(); return; }
  const r = await window.larp.pwSave(pwPending);
  showToast(r && r.ok ? 'Password saved' : ((r && r.output) || 'Could not save password'), !(r && r.ok));
  hidePwBar();
});
el.pwDismiss.addEventListener('click', hidePwBar);
async function renderPasswords() {
  let list = [];
  try { list = await window.larp.pwList(); } catch { list = []; }
  el.pwEmpty.classList.toggle('hidden', list.length > 0);
  el.pwList.replaceChildren(...list.map((p) => {
    const row = document.createElement('div'); row.className = 'ext-row';
    const info = document.createElement('div'); info.className = 'ext-info';
    const name = document.createElement('strong'); name.textContent = p.origin;
    const meta = document.createElement('span'); meta.className = 'ext-meta';
    meta.textContent = p.username ? `user: ${p.username}` : 'no username saved';
    info.append(name, meta);
    const actions = document.createElement('div'); actions.className = 'ext-actions';
    const del = document.createElement('button'); del.className = 'btn inline danger'; del.textContent = 'Delete';
    del.addEventListener('click', async () => { await window.larp.pwDelete(p.id); void renderPasswords(); });
    actions.append(del);
    row.append(info, actions);
    return row;
  }));
}
function openPwModal() { el.pwModal.classList.remove('hidden'); void renderPasswords(); }
function closePwModal() { el.pwModal.classList.add('hidden'); }
el.menuPasswords.addEventListener('click', () => { toggleSettings(false); openPwModal(); });
el.pwClose.addEventListener('click', closePwModal);
el.pwModal.addEventListener('click', (e) => { if (e.target === el.pwModal) closePwModal(); });

// ---------- vault UI ----------
function renderVaultUi() {
  const has = Boolean(state.vault); const unlocked = has && Boolean(state.vault.key);
  el.vaultSetup.classList.toggle('hidden', has);
  el.vaultLocked.classList.toggle('hidden', !has);
  if (has) {
    el.vaultStatus.textContent = unlocked ? 'Bookmarks encrypted and unlocked for this session.' : 'Bookmarks are encrypted and locked.';
    el.vaultDisable.disabled = !unlocked;
  }
  const locked = has && !unlocked;
  el.ntUnlock.classList.toggle('hidden', !locked);
  el.ntBookmarks.classList.toggle('hidden', locked);
}

// ---------- toasts ----------
function showToast(message, isError) {
  const n = document.createElement('div');
  n.className = 'toast' + (isError ? ' error' : ''); n.textContent = message;
  el.toasts.append(n);
  setTimeout(() => { n.classList.add('out'); setTimeout(() => n.remove(), 250); }, 3500);
}

// ---------- events ----------
el.tabNew.addEventListener('click', () => createTab());
el.navBack.addEventListener('click', goBack);
el.navForward.addEventListener('click', goForward);
el.navReload.addEventListener('click', () => reloadActive(false));
el.navHome.addEventListener('click', () => go(state.settings.homePage));
el.bookmarkStar.addEventListener('click', toggleBookmark);
el.btnSettings.addEventListener('click', () => toggleSettings());
el.settingsClose.addEventListener('click', () => toggleSettings(false));
el.scrim.addEventListener('click', () => toggleSettings(false));
el.shield.addEventListener('click', () => updateSetting('blockTrackers', !state.settings.blockTrackers));
el.profileBtn.addEventListener('click', openSignin);
el.signinClose.addEventListener('click', closeSignin);
el.signin.addEventListener('click', (e) => { if (e.target === el.signin) closeSignin(); });
document.querySelectorAll('.provider-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const provider = btn.dataset.provider; const url = btn.dataset.url;
    try { localStorage.setItem('larp.pendingProvider', provider); } catch { /* ignore */ }
    createTab(url);
    closeSignin();
    showToast(`Opening ${provider} sign-in in a new tab`);
  });
});
el.signinSave.addEventListener('click', () => {
  const name = el.profileName.value.trim(); const email = el.profileEmail.value.trim();
  if (!name && !email) { showToast('Enter a name or email', true); return; }
  let provider = '';
  try { provider = localStorage.getItem('larp.pendingProvider') || ''; } catch { /* ignore */ }
  state.profile = { name, email, provider: provider || undefined };
  localStorage.setItem('larp.profile', JSON.stringify(state.profile));
  renderProfile(); closeSignin();
  showToast(`Signed in${provider ? ' with ' + provider : ''}`);
});
el.signinSignout.addEventListener('click', () => {
  state.profile = null;
  localStorage.removeItem('larp.profile'); localStorage.removeItem('larp.pendingProvider');
  el.profileName.value = ''; el.profileEmail.value = '';
  renderProfile(); closeSignin();
  showToast('Local profile cleared');
});
el.omnibox.addEventListener('focus', () => el.omnibox.select());
el.omnibox.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); go(el.omnibox.value); el.omnibox.blur(); }
  else if (e.key === 'Escape') { e.preventDefault(); const t = activeTab(); el.omnibox.value = t && t.webview ? safeUrl(t.webview) : ''; el.omnibox.blur(); }
});
el.ntForm.addEventListener('submit', (e) => { e.preventDefault(); go(el.ntSearch.value); el.ntSearch.value = ''; });
el.winMin.addEventListener('click', () => window.larp.minimize());
el.winMax.addEventListener('click', () => window.larp.maximize());
el.winClose.addEventListener('click', () => window.larp.close());

el.setTheme.addEventListener('change', () => updateSetting('theme', el.setTheme.value));
el.setAccent.addEventListener('input', () => updateSetting('accent', el.setAccent.value));
el.setBg.addEventListener('input', () => updateSetting('bg', el.setBg.value));
el.setChromeBg.addEventListener('input', () => updateSetting('chromeBg', el.setChromeBg.value));
el.setText.addEventListener('input', () => updateSetting('textColor', el.setText.value));
el.setRadius.addEventListener('input', () => updateSetting('radius', Number(el.setRadius.value)));
el.setFontsize.addEventListener('input', () => updateSetting('fontSize', Number(el.setFontsize.value)));
el.setFont.addEventListener('change', () => updateSetting('font', el.setFont.value));
el.setFontCustom.addEventListener('change', () => updateSetting('fontCustom', el.setFontCustom.value));
el.setDensity.addEventListener('change', () => updateSetting('density', el.setDensity.value));
el.setBookmarkbar.addEventListener('change', () => updateSetting('showBookmarkBar', el.setBookmarkbar.checked));
el.setRestoreSession.addEventListener('change', () => updateSetting('restoreSession', el.setRestoreSession.checked));
el.setShowHome.addEventListener('change', () => updateSetting('showHome', el.setShowHome.checked));
el.setShowProfile.addEventListener('change', () => updateSetting('showProfile', el.setShowProfile.checked));
el.setShowShield.addEventListener('change', () => updateSetting('showShield', el.setShowShield.checked));
el.setSplashEnabled.addEventListener('change', () => updateSetting('splashEnabled', el.setSplashEnabled.checked));
el.setSplashMs.addEventListener('input', () => updateSetting('splashDurationMs', Number(el.setSplashMs.value)));
el.setSplashUrl.addEventListener('change', () => updateSetting('splashUrl', el.setSplashUrl.value.trim()));
el.bgApplyUrl.addEventListener('click', () => {
  const url = el.setBgUrl.value.trim();
  updateSetting('bgType', bgKind(url, ''));
  updateSetting('bgUrl', url);
});
el.setBgSound.addEventListener('change', () => updateSetting('bgSound', el.setBgSound.checked));
el.setBgDim.addEventListener('change', () => updateSetting('bgDim', el.setBgDim.checked));
el.bgClear.addEventListener('click', () => { updateSetting('bgUrl', ''); updateSetting('bgType', ''); });
el.bgFile.addEventListener('change', async () => {
  const file = el.bgFile.files && el.bgFile.files[0];
  if (!file) return;
  el.bgStatus.textContent = `Saving ${file.name}…`;
  const buf = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < buf.length; i += CHUNK) binary += String.fromCharCode(...buf.subarray(i, i + CHUNK));
  const r = await window.larp.bgSaveFile({ name: file.name, data: btoa(binary) });
  if (r.ok) {
    updateSetting('bgType', /^video\//i.test(file.type) || BG_VIDEO_RE.test(file.name) ? 'video' : 'image');
    updateSetting('bgUrl', r.url);
    showToast('Background set');
  } else {
    showToast(`Background failed: ${r.output || 'unknown error'}`, true);
  }
  el.bgFile.value = '';
});
el.setSearch.addEventListener('change', () => updateSetting('searchEngine', el.setSearch.value));
el.setCustomSearch.addEventListener('change', () => updateSetting('customSearch', el.setCustomSearch.value.trim()));
el.setHome.addEventListener('change', () => updateSetting('homePage', el.setHome.value.trim() || DEFAULT_SETTINGS.homePage));
el.setBlock.addEventListener('change', () => updateSetting('blockTrackers', el.setBlock.checked));
el.setHttpsFirst.addEventListener('change', () => updateSetting('httpsFirst', el.setHttpsFirst.checked));
el.setWebrtc.addEventListener('change', () => updateSetting('webrtcGuard', el.setWebrtc.checked));
el.setProxyMode.addEventListener('change', () => updateSetting('proxyMode', el.setProxyMode.value));
el.setProxyRules.addEventListener('change', () => updateSetting('proxyRules', el.setProxyRules.value.trim()));
el.setCustomCss.addEventListener('change', () => updateSetting('customCss', el.setCustomCss.value));
el.setCustomJs.addEventListener('change', () => { updateSetting('customJs', el.setCustomJs.value); runCustomJs(); });
el.setRunPageJs.addEventListener('change', () => updateSetting('runPageJs', el.setRunPageJs.checked));
el.setPageJs.addEventListener('change', () => updateSetting('pageJs', el.setPageJs.value));

el.btnApplyConfig.addEventListener('click', () => {
  try {
    const parsed = JSON.parse(el.setConfigJson.value);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Config must be a JSON object');
    state.settings = { ...DEFAULT_SETTINGS, ...parsed };
    saveSettings(); applySettings();
    window.larp.setBlocker(state.settings.blockTrackers);
    window.larp.setWebRtc(state.settings.webrtcGuard);
    void applyRouteWithProbe();
    showToast('Config applied');
  } catch (err) { showToast(`Invalid JSON: ${err.message}`, true); }
});
el.btnExportConfig.addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(state.settings, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = 'larpbrowser-config.json'; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
el.importConfigFile.addEventListener('change', async () => {
  const file = el.importConfigFile.files && el.importConfigFile.files[0];
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Config must be a JSON object');
    state.settings = { ...DEFAULT_SETTINGS, ...parsed };
    saveSettings(); applySettings();
    showToast('Config imported');
  } catch (err) { showToast(`Import failed: ${err.message}`, true); }
  el.importConfigFile.value = '';
});
el.btnResetAll.addEventListener('click', () => {
  if (!confirm('Reset ALL settings (appearance, splash, CSS/JS, search, privacy) to defaults? Bookmarks and your profile are kept.')) return;
  state.settings = { ...DEFAULT_SETTINGS };
  saveSettings(); applySettings();
  window.larp.setBlocker(true); window.larp.setWebRtc(true); window.larp.setProxy({ mode: 'system', rules: '' });
  showToast('Settings reset to defaults');
});
el.vaultEnable.addEventListener('click', async () => {
  const pass = el.vaultPass.value;
  if (pass.length < 8) { showToast('Use at least 8 characters', true); return; }
  if (pass !== el.vaultPass2.value) { showToast('Passphrases do not match', true); return; }
  await enableVault(pass);
  el.vaultPass.value = ''; el.vaultPass2.value = '';
  renderVaultUi(); renderBookmarkBar(); renderNewTabBookmarks();
  showToast('Bookmarks encrypted');
});
el.vaultUnlock.addEventListener('click', async () => {
  const ok = await unlockVault(el.vaultUnlockPass.value);
  el.vaultUnlockPass.value = '';
  showToast(ok ? 'Bookmarks unlocked' : 'Wrong passphrase', !ok);
});
el.vaultDisable.addEventListener('click', disableVault);
el.ntUnlock.addEventListener('submit', async (e) => {
  e.preventDefault();
  const ok = await unlockVault(el.ntUnlockPass.value);
  el.ntUnlockPass.value = '';
  showToast(ok ? 'Bookmarks unlocked' : 'Wrong passphrase', !ok);
});
el.clearData.addEventListener('click', async () => {
  if (!confirm('Clear cookies, cache and site data for all browsing?')) return;
  await window.larp.clearData();
  showToast('Browsing data cleared');
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && el.settings.classList.contains('open')) toggleSettings(false);
});
window.larp.onShortcut((action) => {
  switch (action) {
    case 'new-tab': createTab(); break;
    case 'new-private-tab': createTab(null, { private: true }); break;
    case 'close-tab': if (state.activeId) closeTab(state.activeId); break;
    case 'focus-address': el.omnibox.focus(); el.omnibox.select(); break;
    case 'reload': reloadActive(false); break;
    case 'hard-reload': reloadActive(true); break;
    case 'back': goBack(); break;
    case 'forward': goForward(); break;
    case 'next-tab': cycleTab(1); break;
    case 'prev-tab': cycleTab(-1); break;
    case 'settings': toggleSettings(); break;
    case 'downloads': toggleDownloads(); break;
    case 'print': el.menuPrint.click(); break;
    case 'zoom-in': setZoom(currentZoom() + 0.5); break;
    case 'zoom-out': setZoom(currentZoom() - 0.5); break;
    case 'zoom-reset': setZoom(0); break;
    case 'devtools': { const wv = activeTab() && activeTab().webview; try { if (wv) wv.openDevTools(); } catch { /* not ready */ } break; }
  }
});
window.larp.onOpenTab((url) => createTab(url));
window.larp.onDownload((data) => {
  if (data.state === 'start') showToast(`Downloading ${data.name}`);
  else if (data.state === 'completed') showToast(`Downloaded ${data.name}`);
  else showToast(`Download failed: ${data.name}`, true);
});
window.larp.onWindowState((maximized) => {
  el.winMax.textContent = maximized ? '❐' : '□';
  el.winMax.title = maximized ? 'Restore' : 'Maximize';
});

// ---------- VPN center ----------
function routeLabel() {
  const s = state.settings;
  if (s.proxyMode === 'manual' && /9050/.test(s.proxyRules || '')) return 'Tor onion network';
  if (s.proxyMode === 'manual') return 'Custom proxy';
  if (s.proxyMode === 'system') return 'System VPN / WireGuard';
  return 'Direct — no VPN';
}
function renderVpnStatus() {
  const label = routeLabel();
  const tunnel = state.tunnel || '';
  const protectedRoute = state.settings.proxyMode !== 'direct' || Boolean(tunnel);
  el.vpnStatus.textContent = label + (tunnel ? ` · tunnel: ${tunnel}` : '') + (state.settings.opsecMode ? ' · OPSEC on' : '');
  el.vpnBtnLabel.textContent = tunnel
    ? 'VPN on'
    : (state.settings.proxyMode === 'manual' && /9050/.test(state.settings.proxyRules || '') ? 'Tor' : protectedRoute ? 'VPN' : 'No VPN');
  el.vpnBtn.classList.toggle('protected', protectedRoute);
  el.vpnBtn.title = `VPN & onion routing — ${label}${tunnel ? ` (WireGuard: ${tunnel})` : ''}`;
}
async function refreshTunnelStatus() {
  try {
    const r = await window.larp.vpnStatus();
    state.tunnel = r && r.ok ? String(r.output || '').trim() : '';
  } catch { state.tunnel = ''; }
  renderVpnStatus();
}
function openVpn() { renderVpnStatus(); renderWgProfiles(); renderWgPresets(); el.vpnModal.classList.remove('hidden'); void refreshTunnelStatus(); }
function closeVpn() { el.vpnModal.classList.add('hidden'); }
function openExtModal() { void renderExtensions(); el.extModal.classList.remove('hidden'); if (el.extUrl) el.extUrl.focus(); }
function closeExtModal() { el.extModal.classList.add('hidden'); }

// Runs inside Chrome Web Store detail pages: turns the official
// "Add to Chrome" button into a request to LarpBrowser (always confirmed
// by the renderer bar — pages can never install silently).
const STORE_HOOK = `(() => {
  if (window.__larpStoreHook) return;
  window.__larpStoreHook = true;
  const idFromLoc = () => { const m = location.pathname.match(/\\/detail\\/(?:[^/]+\\/)?([a-p]{32})/i); return m ? m[1] : ''; };
  document.addEventListener('click', (ev) => {
    try {
      const t = ev.target && ev.target.closest ? ev.target.closest('button, a, [role="button"]') : null;
      if (!t) return;
      const txt = ((t.textContent || '') + ' ' + (t.getAttribute('aria-label') || '')).trim();
      if (!/add to chrome|install/i.test(txt)) return;
      const id = idFromLoc();
      if (!id) return;
      ev.preventDefault();
      ev.stopPropagation();
      if (window.__larpExt && window.__larpExt.sendToHost) window.__larpExt.sendToHost('larp-store-install', id);
    } catch (e) { /* page quirks */ }
  }, true);
})();`;
let storePendingId = '';
function storeIdFromUrl(u) {
  const m = String(u || '').match(/chromewebstore\.google\.com\/detail\/(?:[^/]+\/)?([a-p]{32})/i);
  return m ? m[1] : '';
}
function updateStoreBar() {
  if (!el.storeBar) return;
  const tab = activeTab();
  let u = '';
  try { u = tab && tab.webview ? safeUrl(tab.webview) : ''; } catch { /* no guest */ }
  const onStore = /chromewebstore\.google\.com\/detail\//i.test(u);
  const id = onStore ? (storeIdFromUrl(u) || storePendingId) : '';
  if (!id) { storePendingId = ''; el.storeBar.classList.add('hidden'); return; }
  storePendingId = id;
  el.storeBarText.textContent = `Chrome Web Store — install ${id.slice(0, 12)}… into LarpBrowser?`;
  el.storeBar.classList.remove('hidden');
}

function loadWgProfiles() { return loadJSON('larp.wgProfiles', []); }
function saveWgProfiles(list) { localStorage.setItem('larp.wgProfiles', JSON.stringify(list)); }
function renderWgProfiles() {
  const list = loadWgProfiles();
  el.wgList.replaceChildren(...list.map((p) => {
    const opt = document.createElement('option');
    opt.value = p.name; opt.textContent = p.name;
    return opt;
  }));
  if (!list.length) {
    const opt = document.createElement('option');
    opt.value = ''; opt.textContent = 'No WireGuard profiles saved yet';
    el.wgList.append(opt);
  }
}
function wgOutput(text) { el.wgOutput.textContent = text; }
const COUNTRY_NAMES = { NL: 'Netherlands', US: 'United States', UK: 'United Kingdom', GB: 'United Kingdom', DE: 'Germany', FR: 'France', CH: 'Switzerland', SE: 'Sweden', JP: 'Japan', SG: 'Singapore', CA: 'Canada', PL: 'Poland', RO: 'Romania', IS: 'Iceland' };
function renderWgPresets() {
  const presets = loadWgProfiles().filter((p) => p.server);
  el.wgPresets.replaceChildren(...presets.map((p) => {
    const b = document.createElement('button');
    b.className = 'mini-btn';
    b.textContent = `${COUNTRY_NAMES[p.country] || p.country || 'Preset'} · ${p.server}`;
    b.title = 'Load this built-in Proton config';
    b.addEventListener('click', () => {
      el.wgList.value = p.name;
      el.wgName.value = p.name;
      el.wgConfig.value = p.config;
      wgOutput(`Loaded ${p.name} — press Connect.`);
    });
    return b;
  }));
}
async function mergeWgPresets() {
  try {
    const presets = await window.larp.wgPresets();
    if (!Array.isArray(presets) || !presets.length) return;
    const list = loadWgProfiles();
    let changed = false;
    for (const p of presets) {
      if (!p || !p.config || list.some((x) => x.name === p.name)) continue;
      list.push({ name: p.name, config: p.config, country: p.country, server: p.server });
      changed = true;
    }
    if (changed) saveWgProfiles(list);
  } catch { /* no presets available */ }
}

async function resolveLatestTagWithFallback() {
  try { return await window.larp.getLatestTag(); } catch { /* quota-free route failed, try API */ }
  const res = await fetch('https://api.github.com/repos/renaldasscript/LarpBrowser/releases/latest', {
    headers: { Accept: 'application/vnd.github+json' },
  });
  if (!res.ok) throw new Error(`GitHub returned ${res.status} (rate limit — wait a bit and click the pill to retry)`);
  const rel = await res.json();
  return rel.tag_name || '';
}

// ---------- updates ----------
let pendingUpdate = null; // { tag, url }
let updateState = 'checking'; // checking | uptodate | available | failed | downloading
let lastUpdateCheckAt = 0;
function setUpdatePill(label, cls, title) {
  if (!el.updatePill || !el.updatePillLabel) return;
  el.updatePill.className = `update-pill ${cls}`;
  el.updatePillLabel.textContent = label;
  el.updatePill.title = title || label;
}
async function startUpdate() {
  if (updateState === 'downloading') return;
  if (!pendingUpdate) { await checkForUpdates(true); if (!pendingUpdate) return; }
  updateState = 'downloading';
  el.updateBanner.classList.add('hidden');
  setUpdatePill('Downloading update…', 'downloading', 'Downloading the latest LarpBrowser release…');
  const r = await window.larp.applyUpdate();
  if (!r.ok) {
    updateState = 'available';
    setUpdatePill('Old version — click to update', 'avail', `LarpBrowser ${pendingUpdate.tag} is available. Click to try again.`);
    el.updateStatus.textContent = r.output || 'Update failed.';
    showToast(`Update failed: ${r.output || 'unknown error'}`, true);
  }
}
function parseVersion(v) { return String(v || '').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0); }
function isNewer(a, b) {
  const pa = parseVersion(a); const pb = parseVersion(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  }
  return false;
}
async function checkForUpdates(manual, isRetry) {
  lastUpdateCheckAt = Date.now();
  if (updateState !== 'downloading') { updateState = 'checking'; setUpdatePill('Checking…', 'checking', 'Checking GitHub Releases for a newer LarpBrowser…'); }
  if (manual) { el.updateStatus.textContent = 'Checking GitHub Releases…'; }
  try {
    const tag = await resolveLatestTagWithFallback();
    if (!tag || !isNewer(tag, window.larp.version)) {
      updateState = 'uptodate';
      pendingUpdate = null;
      el.updateBanner.classList.add('hidden');
      setUpdatePill('✓ Up to date', 'ok', `You are up to date (LarpBrowser ${window.larp.version}). Click to check again.`);
      if (manual) { el.updateStatus.textContent = `You're up to date (LarpBrowser ${window.larp.version}).`; showToast('LarpBrowser is up to date'); }
      return;
    }
    let dismissed = '';
    try { dismissed = localStorage.getItem('larp.updateDismissedVersion') || ''; } catch { /* ignore */ }
    pendingUpdate = { tag, url: `https://github.com/renaldasscript/LarpBrowser/releases/tag/${tag}` };
    updateState = 'available';
    setUpdatePill('Old version — click to update', 'avail', `You are on an old version (LarpBrowser ${window.larp.version}). ${tag} is available — click to download, install and reopen updated.`);
    if (manual || dismissed !== tag) {
      el.updateText.textContent = `Update available: LarpBrowser ${tag} (you have ${window.larp.version}).`;
      el.updateBanner.classList.remove('hidden');
    }
    if (manual) el.updateStatus.textContent = `Update available: ${tag} — click the pink pill (top right) or “Update now” in the banner.`;
  } catch (err) {
    if (updateState !== 'downloading') {
      updateState = 'failed';
      setUpdatePill('Update check failed', 'failed', `Update check failed: ${err.message}. Click to retry.`);
    }
    if (manual) { el.updateStatus.textContent = `Update check failed: ${err.message}`; showToast(`Update check failed: ${err.message}`, true); }
    else if (!isRetry) setTimeout(() => checkForUpdates(false, true), 3000);
  }
}

// ---------- VPN / OPSEC / updates events ----------
const VPN_PROVIDERS = [
  { name: 'Mullvad', signup: 'https://mullvad.net/en/account/create', login: 'https://mullvad.net/en/account/login', wg: 'https://mullvad.net/en/download/wireguard-config', note: 'Mullvad uses an account number instead of an email. After login you can generate a WireGuard config per server/country.' },
  { name: 'Proton VPN', signup: 'https://account.protonvpn.com/signup', login: 'https://account.protonvpn.com/login', wg: 'https://account.protonvpn.com/downloads', note: 'In the Proton dashboard open Downloads and generate WireGuard configuration files.' },
  { name: 'NordVPN', signup: 'https://nordaccount.com/signup/', login: 'https://nordaccount.com/login/', wg: 'https://nordvpn.com/features/manual-configuration/', note: 'Nord uses manual WireGuard keys (manual setup) rather than a downloadable .conf per server.' },
  { name: 'Surfshark', signup: 'https://my.surfshark.com/signup', login: 'https://my.surfshark.com/', wg: 'https://my.surfshark.com/vpn/manual-setup/', note: 'Use the manual WireGuard setup in your Surfshark account area.' },
  { name: 'ExpressVPN', signup: 'https://www.expressvpn.com/vpn-download', login: 'https://www.expressvpn.com/sign-in', wg: 'https://www.expressvpn.com', note: 'ExpressVPN mainly uses its own app; manual configuration options are limited.' },
  { name: 'CyberGhost', signup: 'https://www.cyberghostvpn.com/buy', login: 'https://www.cyberghostvpn.com/my-account/', wg: 'https://www.cyberghostvpn.com/my-account/', note: 'Install the CyberGhost app, or check manual setup inside your account.' },
  { name: 'Private Internet Access', signup: 'https://www.privateinternetaccess.com/buy', login: 'https://www.privateinternetaccess.com/account/', wg: 'https://www.privateinternetaccess.com/account/', note: 'Generate WireGuard configs in the PIA app/account after login.' },
  { name: 'Windscribe', signup: 'https://windscribe.com/signup', login: 'https://windscribe.com/login', wg: 'https://windscribe.com/login', note: 'After login, generate a WireGuard config from your Windscribe account pages.' },
  { name: 'IVPN', signup: 'https://www.ivpn.net/pricing/', login: 'https://www.ivpn.net/account/', wg: 'https://www.ivpn.net/account/', note: 'IVPN provides WireGuard configs per server/city in your account.' },
  { name: 'Tor Project', signup: 'https://www.torproject.org/download/', login: 'https://www.torproject.org/download/', wg: 'https://www.torproject.org/download/', note: 'No account needed — use Tor mode at the top of this panel (Start Tor automatically).' },
];
function loadVpnAccounts() { return loadJSON('larp.vpnAccounts', {}); }
function currentVpnProvider() {
  return VPN_PROVIDERS.find((p) => p.name === el.vpnProviderSelect.value) || VPN_PROVIDERS[0];
}
function renderVpnAccountStatus() {
  refreshProtonPanel();
  const provider = currentVpnProvider();
  const saved = loadVpnAccounts()[provider.name] || '';
  el.vpnAccountEmail.value = saved;
  el.vpnAccountStatus.textContent = saved
    ? `Saved locally for ${provider.name}: ${saved} (label only — your password is never stored here; always sign in on ${provider.name}'s own site).`
    : `No account label saved for ${provider.name} yet.`;
  el.vpnProviderNote.textContent = provider.note;
}
// ---------- extensions UI ----------
async function renderExtensions() {
  if (!el.extList) return;
  let list = [];
  try { list = await window.larp.extList(); } catch { list = []; }
  el.extList.replaceChildren(...list.map((ext) => {
    const row = document.createElement('div'); row.className = 'ext-row';
    const info = document.createElement('div'); info.className = 'ext-info';
    const name = document.createElement('strong');
    name.textContent = ext.badge ? `${ext.name || ext.id} · ${ext.badge}` : (ext.name || ext.id);
    const meta = document.createElement('span'); meta.className = 'ext-meta';
    const bits = [];
    if (ext.version) bits.push(`v${ext.version}`);
    bits.push(ext.enabled ? 'enabled' : 'disabled');
    if (ext.background) bits.push(ext.bgStatus === 'running' ? 'background running' : (ext.bgStatus || 'background'));
    else bits.push('content scripts only');
    if (ext.popup) bits.push('popup');
    if (ext.options) bits.push('options');
    meta.textContent = bits.join(' · ');
    info.append(name, meta);
    if (ext.desc) {
      const d = document.createElement('span'); d.className = 'ext-desc'; d.textContent = ext.desc;
      info.append(d);
    }
    const actions = document.createElement('div'); actions.className = 'ext-actions';
    if (ext.popup || ext.background) {
      const act = document.createElement('button'); act.className = 'btn inline';
      act.textContent = ext.popup ? 'Popup' : 'Action';
      act.addEventListener('click', async () => {
        if (ext.popup) {
          const r = await window.larp.extOpenPopup(ext.id);
          if (r && !r.ok) showToast(r.output || 'Could not open popup', true);
        } else {
          const r = await window.larp.extActionClick(ext.id);
          if (r && !r.ok) showToast(r.output || 'No background running for this extension', true);
        }
      });
      actions.append(act);
    }
    if (ext.options) {
      const opt = document.createElement('button'); opt.className = 'btn inline';
      opt.textContent = 'Options';
      opt.addEventListener('click', async () => {
        const r = await window.larp.extOpenOptions(ext.id);
        if (r && !r.ok) showToast(r.output || 'Could not open options page', true);
      });
      actions.append(opt);
    }
    const toggle = document.createElement('button'); toggle.className = 'btn inline'; toggle.textContent = ext.enabled ? 'Disable' : 'Enable';
    toggle.addEventListener('click', async () => { await window.larp.extToggle(ext.id); await renderExtensions(); });
    const remove = document.createElement('button'); remove.className = 'btn danger inline'; remove.textContent = 'Remove';
    remove.addEventListener('click', async () => { await window.larp.extRemove(ext.id); await renderExtensions(); });
    actions.append(toggle, remove);
    row.append(info, actions);
    return row;
  }));
  const running = list.filter((x) => x.bgStatus === 'running').length;
  el.extStatus.textContent = list.length
    ? `${list.length} extension(s) installed${running ? ` · ${running} background(s) running` : ''}. Reload open tabs to activate new content scripts.`
    : 'No extensions installed yet.';
}
async function installExtFromUrl() {
  const url = el.extUrl.value.trim();
  if (!url) { showToast('Paste a Web Store link or .crx URL first', true); return; }
  el.extStatus.textContent = 'Downloading extension…';
  const r = await window.larp.extInstallUrl(url);
  if (r.ok) { showToast('Extension installed'); }
  else showToast(`Install failed: ${r.output || 'unknown error'}`, true);
  el.extStatus.textContent = r.output || '';
  await renderExtensions();
}
el.extInstallUrlBtn.addEventListener('click', () => { void installExtFromUrl(); });
el.extFile.addEventListener('change', async () => {
  const file = el.extFile.files && el.extFile.files[0];
  if (!file) return;
  el.extStatus.textContent = `Installing ${file.name}…`;
  const buf = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < buf.length; i += CHUNK) binary += String.fromCharCode(...buf.subarray(i, i + CHUNK));
  const r = await window.larp.extInstallFile({ name: file.name.replace(/\.(crx|zip)$/i, ''), data: btoa(binary) });
  if (r.ok) showToast('Extension installed');
  else showToast(`Install failed: ${r.output || 'unknown error'}`, true);
  el.extStatus.textContent = r.output || '';
  el.extFile.value = '';
  await renderExtensions();
});
el.extBtn.addEventListener('click', openExtModal);
el.extClose.addEventListener('click', closeExtModal);
el.extModal.addEventListener('click', (e) => { if (e.target === el.extModal) closeExtModal(); });
if (el.extOpenFromSettings) el.extOpenFromSettings.addEventListener('click', openExtModal);
// ---------- built-in Proton VPN ----------
function protonProfileName() {
  return loadJSON('larp.protonProfile', null) || '';
}
function protonSavedProfile() {
  const name = protonProfileName();
  const list = loadWgProfiles();
  return (name && list.find((p) => p.name === name)) || list.find((p) => /proton/i.test(p.name)) || null;
}
function refreshProtonPanel() {
  if (!el.protonAccountLine) return;
  const accounts = loadVpnAccounts();
  const label = accounts['Proton VPN'] || '';
  el.protonAccountLine.textContent = label ? label : 'Not saved yet';
  const profile = protonSavedProfile();
  el.protonConfigLine.textContent = profile ? profile.name : 'None imported yet';
  if (!profile) el.protonStatus.textContent = 'Not connected. Import a Proton WireGuard config (saved below as a WireGuard profile) and press Connect — approve the system prompt.';
}
el.protonCreate.addEventListener('click', () => {
  createTab('https://account.protonvpn.com/signup'); closeVpn();
  showToast('Creating your Proton account on Proton’s site — your password never enters LarpBrowser');
});
el.protonSignin.addEventListener('click', () => {
  createTab('https://account.protonvpn.com/login'); closeVpn();
  showToast('Signing in to Proton on their official site');
});
el.protonGetConfig.addEventListener('click', () => {
  createTab('https://account.protonvpn.com/downloads'); closeVpn();
  showToast('In Proton’s dashboard, download a WireGuard config, then import it here');
});
el.protonFile.addEventListener('change', async () => {
  const file = el.protonFile.files && el.protonFile.files[0];
  if (!file) return;
  const config = await file.text();
  if (!/\[Interface\]/.test(config)) { showToast('That file is not a WireGuard config', true); el.protonFile.value = ''; return; }
  const label = el.protonServerLabel.value.trim().replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 28);
  const name = (label ? `proton-${label}` : 'proton').slice(0, 32);
  const list = loadWgProfiles().filter((p) => p.name !== name);
  list.push({ name, config });
  saveWgProfiles(list);
  try { localStorage.setItem('larp.protonProfile', JSON.stringify(name)); } catch { /* ignore */ }
  renderWgProfiles();
  el.wgList.value = name;
  refreshProtonPanel();
  el.protonStatus.textContent = `Imported Proton config “${name}”. Press Connect to Proton.`;
  showToast(`Proton config “${name}” saved`);
  el.protonFile.value = '';
});
el.protonConnect.addEventListener('click', async () => {
  const profile = protonSavedProfile();
  if (!profile) {
    el.protonStatus.textContent = 'No Proton config saved yet — create/sign in above, get a WireGuard config from Proton, then Import Proton .conf.';
    showToast('Import a Proton config first', true);
    return;
  }
  el.protonConnect.disabled = true;
  el.protonStatus.textContent = `Connecting via ${profile.name}… approve the system prompt if one appears.`;
  const r = await window.larp.vpnConnect(profile);
  wgOutput(r.output || '');
  if (r.ok) {
    updateSetting('proxyMode', 'system');
    el.vpnMode.value = 'system';
    renderVpnStatus();
    el.protonStatus.textContent = `Connected via Proton (${profile.name}). Websites now see the Proton exit IP.`;
    showToast('Connected to Proton VPN');
  } else {
    el.protonStatus.textContent = `Connect failed (${profile.name}): ${r.output || 'see output below'}`;
    showToast('Proton connect failed — see panel output', true);
  }
  el.protonConnect.disabled = false;
});
el.protonDisconnect.addEventListener('click', async () => {
  const profile = protonSavedProfile();
  el.protonDisconnect.disabled = true;
  const r = await window.larp.vpnDisconnect(profile ? profile.name : '');
  wgOutput(r.output || '');
  if (r.ok) el.protonStatus.textContent = 'Proton disconnected.';
  else el.protonStatus.textContent = `Disconnect reported: ${r.output || 'see output below'}`;
  showToast(r.ok ? 'Proton disconnected' : 'Disconnect reported an error — see output', !r.ok);
  el.protonDisconnect.disabled = false;
});
el.vpnInstallHelp.addEventListener('click', () => {
  const isWin = /win/i.test(navigator.platform || '');
  wgOutput(isWin
    ? 'Install WireGuard for Windows from https://www.wireguard.com/install/ (Run the installer, approve UAC), then come back here: paste your Proton .conf above and press Connect. LarpBrowser relaunches the tunnel service via UAC — no terminal needed.'
    : 'Install WireGuard:  sudo apt install wireguard resolvconf   (Arch: sudo pacman -S wireguard-tools) — then paste your Proton .conf above and press Connect; you will be asked for your password (pkexec).');
});
function renderVpnProviders() {
  el.vpnProviderSelect.replaceChildren(...VPN_PROVIDERS.map((p) => {
    const opt = document.createElement('option');
    opt.value = p.name; opt.textContent = p.name;
    return opt;
  }));
  renderVpnAccountStatus();
}
el.vpnProviderSelect.addEventListener('change', renderVpnAccountStatus);
el.vpnCreateAccount.addEventListener('click', () => {
  const p = currentVpnProvider();
  createTab(p.signup); closeVpn();
  showToast(`Creating a ${p.name} account — finish signup on their site, then import your WireGuard config here`);
});
el.vpnSigninProvider.addEventListener('click', () => {
  const p = currentVpnProvider();
  createTab(p.login); closeVpn();
  showToast(`Signing in to ${p.name} on their official site`);
});
el.vpnWgHelp.addEventListener('click', () => {
  const p = currentVpnProvider();
  createTab(p.wg); closeVpn();
  showToast(`${p.name}: download/generate your WireGuard config there, then paste it below`);
});
el.vpnAccountSave.addEventListener('click', () => {
  const p = currentVpnProvider();
  const value = el.vpnAccountEmail.value.trim();
  if (!value) { showToast('Enter your account email/number first', true); return; }
  const accounts = loadVpnAccounts();
  accounts[p.name] = value;
  localStorage.setItem('larp.vpnAccounts', JSON.stringify(accounts));
  renderVpnAccountStatus();
  showToast(`${p.name} account label saved locally`);
});
el.vpnBtn.addEventListener('click', openVpn);
el.vpnClose.addEventListener('click', closeVpn);
el.vpnModal.addEventListener('click', (e) => { if (e.target === el.vpnModal) closeVpn(); });
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { closeVpn(); closeSignin(); }
});
document.querySelectorAll('.vpn-provider').forEach((btn) => {
  btn.addEventListener('click', () => {
    createTab(btn.dataset.url);
    closeVpn();
    showToast(`Opening ${btn.dataset.provider} sign-in — download a WireGuard config there, then import it below`);
  });
});
document.querySelectorAll('.open-url-btn').forEach((btn) => {
  btn.addEventListener('click', () => { createTab(btn.dataset.url); closeVpn(); });
});
el.vpnMode.addEventListener('change', () => {
  const mode = el.vpnMode.value;
  if (mode === 'tor') {
    updateSetting('proxyRules', 'socks5://127.0.0.1:9050');
    updateSetting('proxyMode', 'manual');
    showToast('Tor onion routing on (needs Tor running on 127.0.0.1:9050)');
  } else if (mode === 'manual') {
    updateSetting('proxyMode', 'manual');
  } else {
    updateSetting('proxyMode', mode);
  }
  renderVpnStatus();
});
el.vpnCheckIp.addEventListener('click', async () => {
  el.vpnIp.textContent = 'checking…';
  try {
    const res = await fetch('https://api.ipify.org?format=json');
    const data = await res.json();
    el.vpnIp.textContent = `${data.ip}  (via ${routeLabel()})`;
  } catch {
    el.vpnIp.textContent = 'check failed — is Tor/VPN actually connected?';
  }
});
el.torCopyCmd.addEventListener('click', async () => {
  const isWin = /win/i.test(navigator.platform || '');
  const cmd = isWin
    ? 'Get Tor Expert Bundle from torproject.org/download, unzip it, then run: .\\tor.exe -SocksPort 9050'
    : 'sudo apt install tor && sudo service tor start   # other distros: install the "tor" package, then start it';
  try { await navigator.clipboard.writeText(cmd); showToast('Tor install command copied'); }
  catch { wgOutput(cmd); }
});
el.opsecMode.addEventListener('change', () => {
  const on = el.opsecMode.checked;
  updateSetting('opsecMode', on);
  if (on) {
    updateSetting('uniformUA', true);
    updateSetting('stripReferer', true);
    updateSetting('opsecClearOnQuit', true);
    updateSetting('blockTrackers', true);
    updateSetting('webrtcGuard', true);
    updateSetting('proxyRules', 'socks5://127.0.0.1:9050');
    updateSetting('proxyMode', 'manual');
    el.vpnMode.value = 'tor';
    showToast('OPSEC mode on — Tor onion routing + shields enabled');
  }
  renderVpnStatus();
});
el.opsecUniformUa.addEventListener('change', () => updateSetting('uniformUA', el.opsecUniformUa.checked));
el.opsecStripReferer.addEventListener('change', () => updateSetting('stripReferer', el.opsecStripReferer.checked));
el.opsecClearQuit.addEventListener('change', () => updateSetting('opsecClearOnQuit', el.opsecClearQuit.checked));

el.wgSave.addEventListener('click', () => {
  const name = el.wgName.value.trim().replace(/[^\w-]/g, '-').slice(0, 32);
  const config = el.wgConfig.value;
  if (!name) { showToast('Give the profile a name', true); return; }
  if (!/\[Interface\]/.test(config)) { showToast('Paste a WireGuard config ([Interface]…[Peer])', true); return; }
  const list = loadWgProfiles().filter((p) => p.name !== name);
  list.push({ name, config });
  saveWgProfiles(list);
  renderWgProfiles();
  el.wgList.value = name;
  showToast(`WireGuard profile “${name}” saved`);
});
el.wgFile.addEventListener('change', async () => {
  const file = el.wgFile.files && el.wgFile.files[0];
  if (!file) return;
  el.wgConfig.value = await file.text();
  el.wgName.value = file.name.replace(/\.conf$/i, '').replace(/[^\w-]/g, '-').slice(0, 32);
  el.wgFile.value = '';
});
function selectedWgProfile() {
  const list = loadWgProfiles();
  return list.find((p) => p.name === el.wgList.value) || list[0] || null;
}
el.wgConnect.addEventListener('click', async () => {
  const profile = selectedWgProfile();
  if (!profile) { showToast('Save a WireGuard profile first', true); return; }
  el.wgConnect.disabled = true; el.wgConnect.textContent = 'Connecting…';
  const r = await window.larp.vpnConnect(profile);
  wgOutput(r.output || '');
  if (r.ok) {
    updateSetting('proxyMode', 'system');
    el.vpnMode.value = 'system';
    showToast(`WireGuard “${profile.name}” connected — traffic now routes via your system tunnel`);
  } else {
    showToast('WireGuard connect failed — see output below', true);
  }
  renderVpnStatus();
  void refreshTunnelStatus();
  el.wgConnect.disabled = false; el.wgConnect.textContent = 'Connect';
});
el.wgDisconnect.addEventListener('click', async () => {
  const profile = selectedWgProfile();
  el.wgDisconnect.disabled = true; el.wgDisconnect.textContent = 'Disconnecting…';
  const r = await window.larp.vpnDisconnect(profile ? profile.name : '');
  wgOutput(r.output || '');
  showToast(r.ok ? 'WireGuard disconnected' : 'Disconnect reported an error — see output below', !r.ok);
  el.wgDisconnect.disabled = false; el.wgDisconnect.textContent = 'Disconnect';
  void refreshTunnelStatus();
});
el.wgStatusBtn.addEventListener('click', async () => {
  const r = await window.larp.vpnStatus();
  state.tunnel = r && r.ok ? String(r.output || '').trim() : '';
  renderVpnStatus();
  wgOutput(state.tunnel ? `Active WireGuard tunnel(s): ${state.tunnel}` : 'No WireGuard tunnel is running.');
});
el.updateNow.addEventListener('click', () => { void startUpdate(); });
el.updatePill.addEventListener('click', () => {
  if (updateState === 'available') void startUpdate();
  else if (updateState !== 'downloading') void checkForUpdates(true);
});
window.larp.onUpdateProgress((p) => {
  if (!p) return;
  if (p.state === 'downloading') {
    setUpdatePill(p.percent != null ? `Downloading update… ${p.percent}%` : 'Downloading update…', 'downloading', 'Downloading the latest LarpBrowser release…');
  } else if (p.state === 'installing') {
    setUpdatePill('Updating… closing & reopening', 'downloading', 'Installing the update — the old version will close, be replaced, and LarpBrowser will reopen updated.');
  }
});
el.updateLater.addEventListener('click', () => {
  if (pendingUpdate) {
    try { localStorage.setItem('larp.updateDismissedVersion', pendingUpdate.tag); } catch { /* ignore */ }
  }
  el.updateBanner.classList.add('hidden');
  showToast('No problem — Settings → Check for updates anytime');
});
el.btnCheckUpdates.addEventListener('click', () => checkForUpdates(true));

// ---------- route probing (never brick browsing on a dead proxy) ----------
async function applyRouteWithProbe() {
  const s = state.settings;
  if (s.proxyMode !== 'manual') {
    window.larp.setProxy({ mode: s.proxyMode, rules: s.proxyRules });
    renderVpnStatus();
    return true;
  }
  const r = await window.larp.proxyProbe(s.proxyRules);
  if (r.ok) {
    window.larp.setProxy({ mode: 'manual', rules: s.proxyRules });
    renderVpnStatus();
    return true;
  }
  const isTor = /9050/.test(s.proxyRules || '');
  state.settings.proxyMode = 'direct';
  saveSettings();
  applySettings();
  try {
    el.wgOutput.textContent = `Proxy/Tor probe failed at ${r.host}:${r.port} — traffic is DIRECT right now so pages keep working. Press “Start Tor automatically” (or install Tor), then select Tor again.`;
  } catch { /* panel not built yet */ }
  showToast(`${isTor ? 'Tor' : 'Proxy'} isn't reachable at ${r.host}:${r.port} — staying Direct. Start Tor in the VPN panel, then try again.`, true);
  renderVpnStatus();
  return false;
}

// ---------- load error card (instead of a blank white page) ----------
let lastFailedUrl = '';
function showLoadError(url, desc) {
  el.loadErrorText.textContent = `${url ? `${url}\n` : ''}${desc}`;
  el.loadError.classList.remove('hidden');
}
function hideLoadError() { if (el.loadError) el.loadError.classList.add('hidden'); }

// ---------- dashboard (new tab) ----------
const QUOTES = [
  { t: 'The best way to predict the future is to create it.', a: 'Peter Drucker' },
  { t: 'Stay curious, keep learning.', a: 'LarpBrowser' },
  { t: 'Simplicity is the soul of efficiency.', a: 'Austin Freeman' },
  { t: 'What we think, we become.', a: 'Buddha' },
  { t: 'The best time to plant a tree was 20 years ago. The second best time is now.', a: 'Proverb' },
  { t: 'Small steps every day compound into big change.', a: 'LarpBrowser' },
  { t: 'Focus is a matter of deciding what not to do.', a: 'John Carmack' },
  { t: 'Creativity is intelligence having fun.', a: 'Albert Einstein' },
];
let closedTabs = loadJSON('larp.closedTabs', []);
function recordClosedTab(entry) {
  closedTabs = [entry, ...closedTabs.filter((c) => c.url !== entry.url)].slice(0, 6);
  try { localStorage.setItem('larp.closedTabs', JSON.stringify(closedTabs)); } catch { /* ignore */ }
  renderClosedTabs();
}
function renderClosedTabs() {
  if (!el.closedList) return;
  el.closedList.replaceChildren(...closedTabs.map((c) => {
    const btn = document.createElement('button'); btn.className = 'closed-row'; btn.title = c.url;
    const dot = document.createElement('span'); dot.className = 'closed-dot';
    const name = document.createElement('span'); name.className = 'closed-name'; name.textContent = c.title && c.title !== 'New tab' ? c.title : c.url;
    const host = document.createElement('span'); host.className = 'closed-host';
    try { host.textContent = new URL(c.url).hostname.replace(/^www\./, ''); } catch { host.textContent = ''; }
    btn.append(dot, name, host);
    btn.addEventListener('click', () => createTab(c.url));
    return btn;
  }));
  if (!closedTabs.length) {
    const hint = document.createElement('p'); hint.className = 'nt-empty'; hint.textContent = 'Tabs you close show up here.';
    el.closedList.append(hint);
  }
}
let todos = [];
try {
  const rawTodos = localStorage.getItem('larp.todos');
  todos = rawTodos ? JSON.parse(rawTodos) : [
    { id: crypto.randomUUID(), text: 'Finish project proposal', done: false },
    { id: crypto.randomUUID(), text: 'Review wireframes', done: true },
    { id: crypto.randomUUID(), text: 'Buy groceries', done: false },
  ];
  if (!Array.isArray(todos)) todos = [];
} catch { todos = []; }
function saveTodos() { try { localStorage.setItem('larp.todos', JSON.stringify(todos)); } catch { /* ignore */ } }
function renderTodos() {
  if (!el.todoList) return;
  el.todoList.replaceChildren(...todos.map((todo) => {
    const li = document.createElement('li');
    if (todo.done) li.className = 'done';
    const box = document.createElement('input'); box.type = 'checkbox'; box.checked = Boolean(todo.done);
    box.addEventListener('change', () => { todo.done = box.checked; saveTodos(); renderTodos(); });
    const span = document.createElement('span'); span.className = 'todo-text'; span.textContent = todo.text;
    const del = document.createElement('button'); del.className = 'nt-bm-x'; del.textContent = '×'; del.title = 'Remove';
    del.addEventListener('click', () => { todos = todos.filter((t) => t.id !== todo.id); saveTodos(); renderTodos(); });
    li.append(box, span, del);
    return li;
  }));
  if (!todos.length) {
    const li = document.createElement('li'); li.className = 'nt-empty'; li.textContent = 'Nothing here — add your first task above.';
    el.todoList.append(li);
  }
}
function tickClock() {
  const now = new Date();
  const h = now.getHours();
  const h12 = h % 12 || 12;
  el.ntClock.textContent = `${String(h12).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  el.ntAmpm.textContent = h >= 12 ? 'PM' : 'AM';
  el.ntDate.textContent = now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
  const first = state.profile && state.profile.name ? state.profile.name.trim().split(/\s+/)[0] : '';
  const greet = h < 5 ? 'Still up' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
  el.ntGreeting.textContent = first ? `${greet}, ${first}` : greet;
}
let focusRemaining = 1500;
let focusTimer = null;
function focusDisplay() {
  const m = Math.floor(focusRemaining / 60); const s = focusRemaining % 60;
  el.focusTime.textContent = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}
function weatherIconFor(desc) {
  const d = String(desc || '').toLowerCase();
  if (/thunder/.test(d)) return '⛈';
  if (/snow|sleet|ice/.test(d)) return '❄';
  if (/rain|drizzle|shower/.test(d)) return '☂';
  if (/cloud|overcast/.test(d)) return '☁';
  if (/sun|clear/.test(d)) return '☀';
  if (/mist|fog|haze/.test(d)) return '≋';
  return '☾';
}
function renderWeather(w) {
  el.wxTemp.textContent = `${w.temp}°`;
  el.wxDesc.textContent = w.desc || '—';
  if (el.wxIcon) el.wxIcon.textContent = w.icon || weatherIconFor(w.desc);
}
function loadWeatherCity() {
  try { return (localStorage.getItem('larp.weatherCity') || '').trim(); } catch { return ''; }
}
async function geocodeCity(city) {
  const res = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=en&format=json`);
  if (!res.ok) throw new Error(`geocoding ${res.status}`);
  const data = await res.json();
  const hit = data.results && data.results[0];
  if (!hit) throw new Error('city not found');
  return { lat: hit.latitude, lon: hit.longitude };
}
const WMO_WEATHER = {
  0: ['Clear', '☀'], 1: ['Partly cloudy', '☁'], 2: ['Partly cloudy', '☁'], 3: ['Overcast', '☁'],
  45: ['Fog', '≋'], 48: ['Fog', '≋'],
  51: ['Drizzle', '☂'], 53: ['Drizzle', '☂'], 55: ['Drizzle', '☂'],
  56: ['Freezing drizzle', '☂'], 57: ['Freezing drizzle', '☂'],
  61: ['Rain', '☂'], 63: ['Rain', '☂'], 65: ['Rain', '☂'], 66: ['Freezing rain', '☂'], 67: ['Freezing rain', '☂'],
  71: ['Snow', '❄'], 73: ['Snow', '❄'], 75: ['Snow', '❄'], 77: ['Snow grains', '❄'],
  80: ['Rain showers', '☂'], 81: ['Rain showers', '☂'], 82: ['Rain showers', '☂'],
  85: ['Snow showers', '❄'], 86: ['Snow showers', '❄'],
  95: ['Thunderstorm', '⛈'], 96: ['Thunderstorm', '⛈'], 99: ['Thunderstorm', '⛈'],
};
async function loadWeather(force) {
  const city = loadWeatherCity();
  if (!city) { el.wxDesc.textContent = 'Set a city to see weather'; el.wxTemp.textContent = '—°'; return; }
  let cache = null;
  try { cache = JSON.parse(localStorage.getItem('larp.weatherCache') || 'null'); } catch { cache = null; }
  if (!force && cache && cache.city === city && cache.temp != null && Date.now() - cache.at < 30 * 60 * 1000) { renderWeather(cache); return; }
  let lastError = null;
  // Manual city only (Open-Meteo geocoding + forecast). No IP / geolocation lookup.
  try {
    const { lat, lon } = await geocodeCity(city);
    const res = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code&timezone=auto`);
    if (!res.ok) throw new Error(`open-meteo ${res.status}`);
    const data = await res.json();
    const [desc, icon] = WMO_WEATHER[data.current.weather_code] || ['Unknown', '☾'];
    const item = { city, temp: Math.round(data.current.temperature_2m), desc, icon, at: Date.now() };
    try { localStorage.setItem('larp.weatherCache', JSON.stringify(item)); } catch { /* ignore */ }
    renderWeather(item);
    return;
  } catch (err) { lastError = err; }
  // Fallback: wttr.in for the same manually typed city.
  try {
    const res = await fetch(`https://wttr.in/${encodeURIComponent(city)}?format=j3`);
    if (!res.ok) throw new Error(`wttr.in ${res.status}`);
    const data = await res.json();
    const cur = data.current_condition[0];
    const item = { city, temp: cur.temp_C, desc: cur.weatherDesc[0].value, icon: weatherIconFor(cur.weatherDesc[0].value), at: Date.now() };
    try { localStorage.setItem('larp.weatherCache', JSON.stringify(item)); } catch { /* ignore */ }
    renderWeather(item);
    return;
  } catch (err) { lastError = err; }
  if (cache && cache.city === city && cache.temp != null) renderWeather(cache);
  else el.wxDesc.textContent = `Weather unavailable (${lastError && lastError.message ? lastError.message : 'network error'}) — press Refresh`;
}
function initDashboard() {
  tickClock();
  setInterval(tickClock, 15000);
  const startOfYear = new Date(new Date().getFullYear(), 0, 0);
  const dayOfYear = Math.floor((Date.now() - startOfYear.getTime()) / 86400000);
  const quote = QUOTES[dayOfYear % QUOTES.length];
  if (el.ntQuote) el.ntQuote.textContent = quote.t;
  if (el.ntQuoteAuthor) el.ntQuoteAuthor.textContent = `— ${quote.a}`;
  try { el.ntNote.value = localStorage.getItem('larp.note') || ''; } catch { /* ignore */ }
  el.ntNote.addEventListener('input', () => { try { localStorage.setItem('larp.note', el.ntNote.value); } catch { /* ignore */ } });
  renderTodos();
  renderClosedTabs();
  el.todoForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = el.todoInput.value.trim(); if (!text) return;
    todos.unshift({ id: crypto.randomUUID(), text, done: false });
    el.todoInput.value = '';
    saveTodos(); renderTodos();
  });
  el.closedClear.addEventListener('click', () => { closedTabs = []; try { localStorage.removeItem('larp.closedTabs'); } catch { /* ignore */ } renderClosedTabs(); });
  document.querySelectorAll('.qa-tile').forEach((btn) => btn.addEventListener('click', () => go(btn.dataset.url)));
  el.railHome.addEventListener('click', () => go(state.settings.homePage));
  el.railBookmarks.addEventListener('click', () => { const c = document.getElementById('bookmarks-card'); if (c) c.scrollIntoView({ behavior: 'smooth', block: 'center' }); });
  el.railTodo.addEventListener('click', () => el.todoInput.focus());
  el.railVpn.addEventListener('click', openVpn);
  el.railSettings.addEventListener('click', () => toggleSettings(true));
  el.wxCity.value = loadWeatherCity();
  el.wxCityForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const city = el.wxCity.value.trim();
    try { localStorage.setItem('larp.weatherCity', city); } catch { /* ignore */ }
    el.wxDesc.textContent = city ? 'Loading weather…' : 'Set a city to see weather';
    void loadWeather(true);
  });
  el.wxRefresh.addEventListener('click', () => {
    const city = el.wxCity.value.trim();
    try { localStorage.setItem('larp.weatherCity', city); } catch { /* ignore */ }
    el.wxDesc.textContent = city ? 'Loading weather…' : 'Set a city to see weather';
    void loadWeather(true);
  });
  void loadWeather(false);
  focusDisplay();
  el.focusToggle.addEventListener('click', () => {
    if (focusTimer) {
      clearInterval(focusTimer); focusTimer = null; el.focusToggle.textContent = 'Start';
      return;
    }
    if (focusRemaining <= 0) focusRemaining = 1500;
    el.focusToggle.textContent = 'Pause';
    focusTimer = setInterval(() => {
      focusRemaining -= 1; focusDisplay();
      if (focusRemaining <= 0) {
        clearInterval(focusTimer); focusTimer = null; el.focusToggle.textContent = 'Start';
        showToast('Focus session complete — nice work');
      }
    }, 1000);
  });
  el.focusReset.addEventListener('click', () => {
    if (focusTimer) clearInterval(focusTimer);
    focusTimer = null; focusRemaining = 1500; focusDisplay(); el.focusToggle.textContent = 'Start';
  });
}

// ---------- Tor start + load-error events ----------
el.torStartBtn.addEventListener('click', async () => {
  el.torStartBtn.disabled = true;
  wgOutput('Starting Tor… (first run can take a few seconds)');
  const r = await window.larp.torStart();
  wgOutput(r.output || '');
  if (r.ok) {
    updateSetting('proxyRules', 'socks5://127.0.0.1:9050');
    updateSetting('proxyMode', 'manual');
    el.vpnMode.value = 'tor';
    renderVpnStatus();
    showToast('Tor is running — routing via the onion network');
  } else {
    showToast('Tor could not start — see the VPN panel output for the fix', true);
  }
  el.torStartBtn.disabled = false;
});
el.loadErrorRetry.addEventListener('click', () => {
  hideLoadError();
  const t = activeTab();
  if (t && lastFailedUrl) openInTab(t, lastFailedUrl);
  else reloadActive(false);
});
el.loadErrorDirect.addEventListener('click', () => {
  hideLoadError();
  updateSetting('proxyMode', 'direct');
  el.vpnMode.value = 'direct';
  const t = activeTab();
  if (t && lastFailedUrl) setTimeout(() => openInTab(t, lastFailedUrl), 250);
});
el.loadErrorDismiss.addEventListener('click', hideLoadError);

// ---------- boot ----------
applySettings();
renderProfile();
renderNewTabBookmarks();
renderVaultUi();
// Continue where you left off: reopen the last session's tabs (never private
// ones). A first launch or an empty session falls back to one new tab.
let restoredTabs = [];
try { restoredTabs = (JSON.parse(localStorage.getItem('larp.session')) || {}).tabs || []; } catch { restoredTabs = []; }
if (Array.isArray(restoredTabs) && restoredTabs.length && state.settings.restoreSession !== false) {
  restoredTabs.filter((u) => typeof u === 'string' && /^https?:/i.test(u)).slice(0, 25).forEach((u) => createTab(u));
} else {
  createTab();
}
void mergeWgPresets().then(() => { renderWgProfiles(); renderWgPresets(); });
void refreshTunnelStatus();
renderVpnProviders();
void renderExtensions();
refreshProtonPanel();
el.storeInstall.addEventListener('click', async () => {
  const id = storePendingId;
  if (!/^[a-p]{32}$/.test(id)) return;
  el.storeInstall.disabled = true;
  el.storeBarText.textContent = `Downloading ${id} from the Chrome Web Store…`;
  const r = await window.larp.extInstallStore(id);
  el.storeInstall.disabled = false;
  if (r && r.ok) {
    showToast(r.output || 'Extension installed');
    void renderExtensions();
    el.storeBar.classList.add('hidden');
    storePendingId = '';
  } else {
    const msg = (r && r.output) || 'Install failed';
    el.storeBarText.textContent = msg;
    showToast(msg, true);
  }
});
el.storeDismiss.addEventListener('click', () => { el.storeBar.classList.add('hidden'); storePendingId = ''; });
window.larp.onExtInstalled(() => { void renderExtensions(); });

// ---------- extension <-> tab plumbing ----------
function tabByWcId(wcId) {
  for (const t of state.tabs) {
    if (!t.webview) continue;
    try { if (t.webview.getWebContentsId() === wcId) return t; } catch { /* detached */ }
  }
  return null;
}
window.larp.onOpenTabReq(({ reqId, url }) => {
  const tab = createTab(url || 'about:blank');
  const started = Date.now();
  const poll = () => {
    let wcId = 0;
    try { wcId = tab.webview ? tab.webview.getWebContentsId() : 0; } catch { /* not attached */ }
    if (wcId) { window.larp.extTabCreated({ reqId, id: wcId, url: url || '' }); return; }
    if (Date.now() - started < 6000) setTimeout(poll, 120);
    else window.larp.extTabCreated({ reqId, id: 0, url: url || '' });
  };
  setTimeout(poll, 150);
});
window.larp.onExtNotify(({ title, message }) => {
  showToast(message ? `${title}: ${message}` : title, false);
});
window.larp.onExtTabClose((wcId) => {
  const tab = tabByWcId(wcId);
  if (tab) closeTab(tab.id);
});
window.larp.onExtTabUpdate(({ id, url }) => {
  const tab = tabByWcId(id);
  if (tab && url) openInTab(tab, url);
});
checkForUpdates(false);
setInterval(() => { if (updateState !== 'downloading') void checkForUpdates(false); }, 30 * 60 * 1000);
window.addEventListener('focus', () => {
  if (updateState !== 'downloading' && Date.now() - lastUpdateCheckAt > 30 * 60 * 1000) void checkForUpdates(false);
});
window.larp.setOpsec({
  opsecMode: state.settings.opsecMode, uniformUA: state.settings.uniformUA,
  stripReferer: state.settings.stripReferer, opsecClearOnQuit: state.settings.opsecClearOnQuit,
});
window.larp.setBlocker(state.settings.blockTrackers);
window.larp.setWebRtc(state.settings.webrtcGuard);
initDashboard();
void applyRouteWithProbe();
runCustomJs();
