'use strict';

const { app, BrowserWindow, Menu, ipcMain, session, webContents } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

app.setName('LarpBrowser');

// Small built-in tracker list. Extend freely; this is not a full ad blocker.
const BLOCKLIST = new Set([
  'doubleclick.net', 'googlesyndication.com', 'google-analytics.com',
  'googletagmanager.com', 'googleadservices.com', 'adnxs.com',
  'amazon-adsystem.com', 'criteo.com', 'facebook.net', 'hotjar.com',
  'outbrain.com', 'quantserve.com', 'scorecardresearch.com', 'taboola.com',
]);

const SHORTCUTS = {
  'ctrl+t': 'new-tab', 'ctrl+w': 'close-tab', 'ctrl+l': 'focus-address',
  'ctrl+r': 'reload', 'ctrl+shift+r': 'hard-reload', 'alt+left': 'back',
  'alt+right': 'forward', 'ctrl+tab': 'next-tab', 'ctrl+shift+tab': 'prev-tab',
  'ctrl+,': 'settings', f12: 'devtools',
};
const PROXY_MODES = new Set(['system', 'direct', 'manual']);

let win = null;
let splashWin = null;
let blockerEnabled = true;
let webrtcGuard = true;

const configPath = () => path.join(app.getPath('userData'), 'config.json');
function readConfig() {
  try { return JSON.parse(fs.readFileSync(configPath(), 'utf8')); } catch { return {}; }
}
function writeConfig(patch) {
  const next = { ...readConfig(), ...patch };
  fs.mkdirSync(path.dirname(configPath()), { recursive: true });
  fs.writeFileSync(configPath(), JSON.stringify(next, null, 2));
}

function isBlockedHost(host) {
  for (const domain of BLOCKLIST) {
    if (host === domain || host.endsWith(`.${domain}`)) return true;
  }
  return false;
}
function applyBlocker() {
  const ses = session.defaultSession;
  if (!blockerEnabled) { ses.webRequest.onBeforeRequest(null); return; }
  ses.webRequest.onBeforeRequest({ urls: ['*://*/*'] }, (details, callback) => {
    let host = '';
    try { host = new URL(details.url).hostname; } catch { /* let Chromium decide */ }
    callback({ cancel: Boolean(host) && isBlockedHost(host) });
  });
}
function applyWebRtcPolicy(contents) {
  try { contents.setWebRTCIPHandlingPolicy(webrtcGuard ? 'disable_non_proxied_udp' : 'default'); }
  catch { /* older Electron: Chromium defaults stay */ }
}
function applyWebRtcToAll() {
  for (const contents of webContents.getAllWebContents()) {
    const t = contents.getType();
    if (t === 'window' || t === 'webview') applyWebRtcPolicy(contents);
  }
}
async function applyProxy(config) {
  const mode = PROXY_MODES.has(config.proxyMode) ? config.proxyMode : 'system';
  try {
    if (mode === 'manual') {
      const proxyRules = typeof config.proxyRules === 'string' ? config.proxyRules.trim() : '';
      if (!proxyRules) { await session.defaultSession.setProxy({ mode: 'system' }); return; }
      await session.defaultSession.setProxy({ mode: 'fixed_servers', proxyRules, proxyBypassRules: '<local>' });
    } else {
      await session.defaultSession.setProxy({ mode });
    }
  } catch { /* malformed proxy string: keep previous config */ }
}
function shortcutFor(input) {
  const parts = [];
  if (input.control || input.meta) parts.push('ctrl');
  if (input.alt) parts.push('alt');
  if (input.shift) parts.push('shift');
  parts.push(String(input.key || '').toLowerCase());
  return SHORTCUTS[parts.join('+')] || null;
}
function uniquePath(dir, filename) {
  const ext = path.extname(filename);
  const base = path.basename(filename, ext);
  let candidate = path.join(dir, filename);
  let counter = 1;
  while (fs.existsSync(candidate)) { candidate = path.join(dir, `${base} (${counter})${ext}`); counter += 1; }
  return candidate;
}
function setupSession() {
  const ses = session.defaultSession;
  const ua = ses.getUserAgent().replace(/\sElectron\/[\d.]+/, '').replace(/\sLarpBrowser\/[\d.]+/i, '');
  ses.setUserAgent(ua);
  ses.on('will-download', (event, item) => {
    const dir = app.getPath('downloads');
    fs.mkdirSync(dir, { recursive: true });
    const savePath = uniquePath(dir, item.getFilename());
    item.setSavePath(savePath);
    const name = path.basename(savePath);
    if (win && !win.isDestroyed()) win.webContents.send('download', { state: 'start', name });
    item.on('done', (e, state) => {
      if (win && !win.isDestroyed()) win.webContents.send('download', { state, name });
    });
  });
}

function showSplash(config) {
  if (config.splashEnabled === false) return null;
  const duration = Math.min(5000, Math.max(0, Number(config.splashDurationMs) || 2200));
  const defaultImg = pathToFileURL(path.join(__dirname, '..', 'assets', 'logo.gif')).href;
  const img = typeof config.splashUrl === 'string' && config.splashUrl.trim()
    ? config.splashUrl.trim()
    : defaultImg;
  const splash = new BrowserWindow({
    width: 440, height: 440, frame: false, transparent: false, resizable: false,
    alwaysOnTop: true, skipTaskbar: true, center: true, show: false,
    backgroundColor: '#0f1116',
    webPreferences: { contextIsolation: true, nodeIntegration: false },
  });
  const query = `img=${encodeURIComponent(img)}&ms=${duration}`;
  splash.loadFile(path.join(__dirname, 'ui', 'splash.html'), { query });
  splash.once('ready-to-show', () => splash.show());
  splashWin = splash;
  return { splash, duration };
}

function createWindow() {
  const config = readConfig();
  const splashInfo = showSplash(config);

  win = new BrowserWindow({
    width: 1280, height: 820, minWidth: 760, minHeight: 500, frame: false,
    show: false, backgroundColor: '#0f1116', title: 'LarpBrowser',
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, webviewTag: true,
    },
  });
  win.loadFile(path.join(__dirname, 'ui', 'index.html'));

  let revealed = false;
  const reveal = () => {
    if (revealed) return;
    revealed = true;
    if (splashWin && !splashWin.isDestroyed()) splashWin.close();
    splashWin = null;
    if (win && !win.isDestroyed()) win.show();
  };
  win.once('ready-to-show', () => {
    if (splashInfo) setTimeout(reveal, splashInfo.duration);
    else reveal();
  });
  // Safety net: never trap the user behind the splash if something stalls.
  setTimeout(reveal, 6000);

  win.on('maximize', () => win.webContents.send('window-state', true));
  win.on('unmaximize', () => win.webContents.send('window-state', false));
  win.on('closed', () => { win = null; });
}

function registerIpc() {
  ipcMain.on('window-minimize', () => win?.minimize());
  ipcMain.on('window-maximize', () => {
    if (!win) return;
    if (win.isMaximized()) win.unmaximize(); else win.maximize();
  });
  ipcMain.on('window-close', () => win?.close());
  ipcMain.on('set-blocker', (e, enabled) => {
    blockerEnabled = Boolean(enabled); writeConfig({ blockTrackers: blockerEnabled }); applyBlocker();
  });
  ipcMain.on('set-webrtc', (e, enabled) => {
    webrtcGuard = Boolean(enabled); writeConfig({ webrtcGuard }); applyWebRtcToAll();
  });
  ipcMain.on('sync-config', (e, cfg) => {
    if (cfg && typeof cfg === 'object') writeConfig(cfg);
  });
  ipcMain.handle('set-proxy', async (e, settings) => {
    const next = {
      proxyMode: PROXY_MODES.has(settings?.mode) ? settings.mode : 'system',
      proxyRules: typeof settings?.rules === 'string' ? settings.rules.slice(0, 512) : '',
    };
    writeConfig(next); await applyProxy(next); return next;
  });
  ipcMain.handle('clear-data', async () => {
    await session.defaultSession.clearStorageData();
    await session.defaultSession.clearCache();
    return true;
  });
}

app.on('web-contents-created', (event, contents) => {
  const type = contents.getType();
  if (type !== 'window' && type !== 'webview') return;
  applyWebRtcPolicy(contents);
  contents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    const action = shortcutFor(input);
    if (!action) return;
    e.preventDefault();
    if (win && !win.isDestroyed()) win.webContents.send('shortcut', action);
  });
  contents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url) && win && !win.isDestroyed()) win.webContents.send('open-tab', url);
    return { action: 'deny' };
  });
  if (type === 'window') {
    contents.on('will-attach-webview', (e, webPreferences, params) => {
      delete webPreferences.preload;
      webPreferences.nodeIntegration = false;
      webPreferences.contextIsolation = true;
      if (!/^(https?|about):/i.test(params.src)) params.src = 'about:blank';
    });
  }
});

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  setupSession();
  const config = readConfig();
  blockerEnabled = config.blockTrackers !== false;
  webrtcGuard = config.webrtcGuard !== false;
  applyBlocker();
  void applyProxy(config);
  registerIpc();
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
