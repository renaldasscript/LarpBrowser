'use strict';

const { app, BrowserWindow, Menu, ipcMain, session, webContents } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { spawn } = require('node:child_process');
const net = require('node:net');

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
function parseProxyEndpoint(rules) {
  const first = String(rules || '').split(',')[0].trim();
  try {
    const u = new URL(first);
    return { host: u.hostname || '127.0.0.1', port: Number(u.port) || (u.protocol.startsWith('socks') ? 1080 : 8080) };
  } catch { return { host: '127.0.0.1', port: 9050 }; }
}
function probeHost(host, port, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const sock = net.createConnection({ host, port });
    const done = (ok) => { try { sock.destroy(); } catch { /* closed */ } resolve(ok); };
    sock.setTimeout(timeoutMs);
    sock.once('connect', () => done(true));
    sock.once('timeout', () => done(false));
    sock.once('error', () => done(false));
  });
}
async function probeProxy(rules, timeoutMs) {
  const { host, port } = parseProxyEndpoint(rules);
  const ok = await probeHost(host, port, timeoutMs);
  return { ok, host, port };
}
let torChild = null;
function trySpawnTor(candidate, dataDir) {
  return new Promise((resolve) => {
    let child;
    try { child = spawn(candidate, ['SocksPort', '9050', 'DataDirectory', dataDir], { windowsHide: true }); }
    catch { resolve(null); return; }
    const onError = () => resolve(null);
    child.once('error', onError);
    child.once('spawn', () => { child.removeListener('error', onError); resolve(child); });
    child.stdout.on('data', () => {});
    child.stderr.on('data', () => {});
  });
}
async function torStart() {
  const rules = 'socks5://127.0.0.1:9050';
  if ((await probeProxy(rules, 1000)).ok) return { ok: true, output: 'Tor is already reachable on 127.0.0.1:9050.' };
  const binName = process.platform === 'win32' ? 'tor.exe' : 'tor';
  const dataDir = path.join(app.getPath('userData'), 'tor-data');
  fs.mkdirSync(dataDir, { recursive: true });
  const candidates = [];
  if (process.env.TOR_BINARY) candidates.push(process.env.TOR_BINARY);
  if (process.resourcesPath) candidates.push(path.join(process.resourcesPath, 'tor', binName));
  candidates.push(path.join(__dirname, '..', 'tor', binName));
  candidates.push(path.join(path.dirname(process.execPath), 'tor', binName));
  candidates.push(binName); // PATH (apt/brew installed tor, or expert bundle on PATH)
  const tried = [];
  for (const candidate of candidates) {
    tried.push(candidate);
    if (candidate.includes(path.sep) && !fs.existsSync(candidate)) continue;
    const child = await trySpawnTor(candidate, dataDir);
    if (!child) continue;
    torChild = child;
    for (let i = 0; i < 16; i += 1) {
      await new Promise((r) => setTimeout(r, 500));
      if ((await probeProxy(rules, 800)).ok) return { ok: true, output: `Tor started via ${candidate} and is listening on 9050.` };
      if (child.exitCode !== null) break;
    }
    try { child.kill(); } catch { /* gone */ }
    if (torChild === child) torChild = null;
  }
  return { ok: false, output: `No working Tor binary found. Tried: ${tried.join(', ')}. Install Tor first (button above copies the command), then try again.` };
}
function torStop() {
  if (torChild) { try { torChild.kill(); } catch { /* gone */ } torChild = null; return { ok: true, output: 'Tor process stopped.' }; }
  return { ok: false, output: 'No Tor process was started by LarpBrowser (a system Tor service keeps running).' };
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
let stripReferer = false;
let uniformUA = false;
function uniformUserAgent() {
  return process.platform === 'win32'
    ? 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:121.0) Gecko/20100101 Firefox/121.0'
    : 'Mozilla/5.0 (X11; Linux x86_64; rv:121.0) Gecko/20100101 Firefox/121.0';
}
function applyOpsec() {
  const ses = session.defaultSession;
  const ua = ses.getUserAgent().replace(/\sElectron\/[\d.]+/, '').replace(/\sLarpBrowser\/[\d.]+/i, '');
  ses.setUserAgent(uniformUA ? uniformUserAgent() : ua);
  if (!stripReferer) {
    ses.webRequest.onBeforeSendHeaders(null);
    return;
  }
  ses.webRequest.onBeforeSendHeaders({ urls: ['*://*/*'] }, (details, callback) => {
    const headers = { ...details.requestHeaders };
    for (const key of Object.keys(headers)) {
      const lower = key.toLowerCase();
      if (lower === 'referer' || lower === 'x-forwarded-for' || lower === 'x-real-ip' || lower === 'forwarded') {
        delete headers[key];
      }
    }
    callback({ requestHeaders: headers });
  });
}
function runCommand(file, args, timeoutMs = 90000) {
  return new Promise((resolve) => {
    let out = '';
    let settled = false;
    const done = (result) => { if (!settled) { settled = true; resolve(result); } };
    let child;
    try { child = spawn(file, args, { windowsHide: true }); }
    catch (err) { done({ ok: false, output: String(err && err.message ? err.message : err) }); return; }
    const timer = setTimeout(() => { try { child.kill(); } catch { /* already gone */ } done({ ok: false, output: 'Timed out waiting for the system VPN command (UAC/admin prompt cancelled?).' }); }, timeoutMs);
    child.stdout.on('data', (d) => { out += d.toString(); });
    child.stderr.on('data', (d) => { out += d.toString(); });
    child.on('error', (err) => { clearTimeout(timer); done({ ok: false, output: `${out}\n${err.message}`.trim() }); });
    child.on('close', (code) => { clearTimeout(timer); done({ ok: code === 0, output: out.trim() || `exit code ${code}` }); });
  });
}
function vpnDir() {
  const dir = path.join(app.getPath('userData'), 'wireguard');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
async function vpnConnect(name, configText) {
  if (!/^[A-Za-z0-9_-]{1,32}$/.test(name || '')) return { ok: false, output: 'Invalid profile name (letters, numbers, - and _ only).' };
  if (!configText || !/\[Interface\]/.test(configText)) return { ok: false, output: 'That does not look like a WireGuard config (missing [Interface]).' };
  const file = path.join(vpnDir(), `${name}.conf`);
  fs.writeFileSync(file, configText);
  writeConfig({ lastVpnProfile: name, lastVpnConfigPath: file });
  if (process.platform === 'win32') {
    const ps = `Start-Process -Verb RunAs -Wait -FilePath "wg" -ArgumentList '/installtunnelservice','${file.replace(/'/g, "''")}'`;
    const r = await runCommand('powershell', ['-NoProfile', '-Command', ps]);
    return { ok: r.ok, output: r.output || 'WireGuard service install requested. Check the UAC prompt.' };
  }
  if (process.platform === 'linux') {
    const r = await runCommand('pkexec', ['wg-quick', 'up', file]);
    return { ok: r.ok, output: r.output || 'wg-quick finished. (Install wireguard-tools / tig?)' };
  }
  const r = await runCommand('wg-quick', ['up', file]);
  return { ok: r.ok, output: r.output };
}
async function vpnDisconnect(name) {
  const cfg = readConfig();
  const target = /^[A-Za-z0-9_-]{1,32}$/.test(name || '') ? name : cfg.lastVpnProfile;
  if (!target) return { ok: false, output: 'No active WireGuard profile recorded.' };
  if (process.platform === 'win32') {
    const ps = `Start-Process -Verb RunAs -Wait -FilePath "wg" -ArgumentList '/uninstalltunnelservice','${target.replace(/'/g, "''")}'`;
    const r = await runCommand('powershell', ['-NoProfile', '-Command', ps]);
    return { ok: r.ok, output: r.output };
  }
  if (process.platform === 'linux') {
    const file = cfg.lastVpnConfigPath || path.join(vpnDir(), `${target}.conf`);
    const r = await runCommand('pkexec', ['wg-quick', 'down', file]);
    return { ok: r.ok, output: r.output };
  }
  return { ok: false, output: 'Disconnect helper only implemented for Windows/Linux.' };
}
async function vpnStatus() {
  if (process.platform === 'win32') return runCommand('wg', ['show', 'interfaces'], 15000);
  return runCommand('wg', ['show', 'interfaces'], 15000);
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
  ipcMain.on('set-opsec', (e, cfg) => {
    uniformUA = Boolean(cfg && cfg.uniformUA);
    stripReferer = Boolean(cfg && cfg.stripReferer);
    writeConfig({
      uniformUA, stripReferer,
      opsecClearOnQuit: Boolean(cfg && cfg.opsecClearOnQuit),
      opsecMode: Boolean(cfg && cfg.opsecMode),
    });
    applyOpsec();
  });
  ipcMain.handle('vpn-connect', async (e, profile) => vpnConnect(profile && profile.name, profile && profile.config));
  ipcMain.handle('vpn-disconnect', async (e, name) => vpnDisconnect(typeof name === 'string' ? name : ''));
  ipcMain.handle('vpn-status', async () => vpnStatus());
  ipcMain.handle('proxy-probe', async (e, rules) => probeProxy(typeof rules === 'string' ? rules : '', 1500));
  ipcMain.handle('tor-start', async () => torStart());
  ipcMain.handle('tor-stop', async () => torStop());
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
  uniformUA = Boolean(config.uniformUA);
  stripReferer = Boolean(config.stripReferer);
  applyBlocker();
  applyOpsec();
  if (config.proxyMode === 'manual') {
    // Don't brick every page load if Tor/proxy isn't running this session.
    probeProxy(config.proxyRules, 1200).then((r) => {
      if (r.ok) void applyProxy(config);
      else void session.defaultSession.setProxy({ mode: 'direct' });
    }).catch(() => void session.defaultSession.setProxy({ mode: 'direct' }));
  } else {
    void applyProxy(config);
  }
  registerIpc();
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
let opsecCleared = false;
app.on('before-quit', () => { torStop(); });
app.on('before-quit', (event) => {
  const cfg = readConfig();
  if (cfg.opsecClearOnQuit && !opsecCleared) {
    event.preventDefault();
    opsecCleared = true;
    const ses = session.defaultSession;
    Promise.allSettled([ses.clearStorageData(), ses.clearCache()])
      .finally(() => app.quit());
  }
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
